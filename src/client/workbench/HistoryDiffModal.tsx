/**
 * Overleaf-Inspired 3-Column Whole-Paper Version History & Diff Viewer:
 * - Left: Collapsible Paper Directory Tree with DSH folder/file icons, vertical indent guides,
 *   and `已修改 / 新增 / 已删除` badges for the active project snapshot
 * - Center: Full-document / context inline diff with character-level highlights for text files,
 *   side-by-side visual Before/After preview for images & PDFs, and floating hunk jumper
 * - Right: Day-grouped whole-paper timeline with `All history` / `Labels` tabs, author markers,
 *   inline `Label this version`, and one-click single-file or whole-paper safe restore
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  FileDiff,
  Filter,
  HardDrive,
  Layers,
  RotateCcw,
  Tag,
  Trash2,
  X,
} from 'lucide-react'
import type {
  DiffLine,
  HistoryChangedFile,
  HistorySource,
  LatexHistoryDiff,
  LatexHistoryEntry,
  LatexHistoryStorageStats,
} from '../../shared/types.js'
import { API_ROUTES, isImagePreviewPath, isPdfPath } from '../../shared/routes.js'
import {
  collectHistoryFilterFiles,
  findPreviousComparableEntry,
  getFileRevisionMatch,
  isInitialProjectBaseline,
  normalizeHistoryRelPath,
  type HistoryFileRevisionMatch,
} from '../../shared/history-filter.js'
import { latexApi } from '../api.js'
import type { PluginLang } from '../i18n.js'
import { DshFileTypeIcon, DshFolderIcon } from './DshFileIcons.js'

export interface HistoryDiffModalProps {
  workspace: string
  activeFile: string | null
  lang: PluginLang
  initialFileFilter?: string | null
  onClose: () => void
  onRestored: (filePath: string) => void
  onOpenInlineDiff?: (entry: LatexHistoryEntry) => void
}

type TimelineTab = 'all' | 'labels'
type DiffCompareMode = 'prev' | 'current'
type FileTreeFilter = 'changed' | 'all'

interface InlineHighlightRange {
  prefix: string
  changed: string
  suffix: string
}

interface HistoryFileItem {
  relativePath: string
  absPath: string
  name: string
  status?: HistoryChangedFile['status']
  binary?: boolean
  count: number
  latestId?: string
}

interface HistoryTreeNode {
  name: string
  path: string
  type: 'dir' | 'file'
  item?: HistoryFileItem
  children: HistoryTreeNode[]
  hasChangedDescendant: boolean
}

const byTreeName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function buildHistoryFileTree(items: HistoryFileItem[]): HistoryTreeNode[] {
  const rootChildren: HistoryTreeNode[] = []
  const dirMap = new Map<string, HistoryTreeNode>()

  const getOrCreateDir = (relDir: string): HistoryTreeNode => {
    const existing = dirMap.get(relDir)
    if (existing) return existing
    const parts = relDir.split('/')
    const name = parts[parts.length - 1]!
    const node: HistoryTreeNode = {
      name,
      path: relDir,
      type: 'dir',
      children: [],
      hasChangedDescendant: false,
    }
    dirMap.set(relDir, node)
    if (parts.length === 1) {
      rootChildren.push(node)
    } else {
      const parent = getOrCreateDir(parts.slice(0, -1).join('/'))
      parent.children.push(node)
    }
    return node
  }

  for (const item of items) {
    const cleanRel = item.relativePath.replace(/^\/+/, '')
    const parts = cleanRel.split('/').filter(Boolean)
    const fileNode: HistoryTreeNode = {
      name: parts[parts.length - 1] ?? item.name,
      path: cleanRel,
      type: 'file',
      item,
      children: [],
      hasChangedDescendant: Boolean(item.status),
    }
    if (parts.length <= 1) {
      rootChildren.push(fileNode)
    } else {
      const parent = getOrCreateDir(parts.slice(0, -1).join('/'))
      parent.children.push(fileNode)
      if (item.status) {
        let cur = parts.slice(0, -1)
        while (cur.length > 0) {
          const d = dirMap.get(cur.join('/'))
          if (d) d.hasChangedDescendant = true
          cur = cur.slice(0, -1)
        }
      }
    }
  }

  const sortNodes = (list: HistoryTreeNode[]): void => {
    list.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
      return byTreeName.compare(a.name, b.name)
    })
    for (const node of list) {
      if (node.children.length > 0) sortNodes(node.children)
    }
  }
  sortNodes(rootChildren)
  return rootChildren
}

function collectAllDirPaths(nodes: HistoryTreeNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.type === 'dir') {
      out.push(node.path)
      collectAllDirPaths(node.children, out)
    }
  }
  return out
}

function computeInlineDiffPair(oldText: string, newText: string): {
  oldParts: InlineHighlightRange
  newParts: InlineHighlightRange
} {
  let prefix = 0
  const minLen = Math.min(oldText.length, newText.length)
  while (prefix < minLen && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) {
    prefix++
  }
  let suffix = 0
  while (
    suffix < minLen - prefix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) === newText.charCodeAt(newText.length - 1 - suffix)
  ) {
    suffix++
  }
  return {
    oldParts: {
      prefix: oldText.slice(0, prefix),
      changed: oldText.slice(prefix, oldText.length - suffix),
      suffix: suffix > 0 ? oldText.slice(oldText.length - suffix) : '',
    },
    newParts: {
      prefix: newText.slice(0, prefix),
      changed: newText.slice(prefix, newText.length - suffix),
      suffix: suffix > 0 ? newText.slice(newText.length - suffix) : '',
    },
  }
}

function actionLabel(source: HistorySource, isZh: boolean): string {
  switch (source) {
    case 'save': return isZh ? '已编辑' : 'Edited'
    case 'ai-change': return isZh ? 'AI / 外部修改' : 'AI / External Edit'
    case 'build': return isZh ? '编译里程碑' : 'Build Milestone'
    case 'checkpoint': return isZh ? '命名标签' : 'Labeled'
    case 'restore-backup': return isZh ? '恢复前备份' : 'Pre-Restore Backup'
  }
}

function authorInfo(source: HistorySource, isZh: boolean): { dot: 'user' | 'ai' | 'build'; name: string } {
  if (source === 'ai-change') return { dot: 'ai', name: isZh ? 'AI / 外部进程' : 'AI / External' }
  if (source === 'build') return { dot: 'build', name: isZh ? '编译器' : 'Compiler' }
  return { dot: 'user', name: isZh ? '你' : 'You' }
}

function formatDayHeading(ts: number, isZh: boolean): string {
  const d = new Date(ts)
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const dayDiff = Math.round((startOfToday - startOfTarget) / (24 * 60 * 60 * 1000))
  if (dayDiff === 0) return isZh ? '今天' : 'Today'
  if (dayDiff === 1) return isZh ? '昨天' : 'Yesterday'
  if (isZh) {
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
  }
  return d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', year: '2-digit' })
}

function formatDateTime(ts: number, isZh: boolean): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  if (isZh) {
    return `${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  return `${d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })}, ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function extOfPath(p: string): string {
  const idx = p.lastIndexOf('.')
  return idx >= 0 ? p.slice(idx).toLowerCase() : ''
}

export function HistoryDiffModal({
  workspace,
  activeFile,
  lang,
  initialFileFilter,
  onClose,
  onRestored,
  onOpenInlineDiff,
}: HistoryDiffModalProps) {
  const isZh = lang === 'zh'
  const [entries, setEntries] = useState<LatexHistoryEntry[]>([])
  const [stats, setStats] = useState<LatexHistoryStorageStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [timelineTab, setTimelineTab] = useState<TimelineTab>('all')
  const [timelineFileFilter, setTimelineFileFilter] = useState<string | null>(() => {
    const norm = initialFileFilter ? normalizeHistoryRelPath(initialFileFilter) : ''
    return norm || null
  })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedFileRel, setSelectedFileRel] = useState<string | null>(() => {
    const norm = initialFileFilter ? normalizeHistoryRelPath(initialFileFilter) : ''
    return norm || null
  })
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({})
  const [compareMode, setCompareMode] = useState<DiffCompareMode>('prev')
  const [fileTreeFilter, setFileTreeFilter] = useState<FileTreeFilter>('changed')
  const [diff, setDiff] = useState<LatexHistoryDiff | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [contextOnly, setContextOnly] = useState(false)
  const [checkpointLabel, setCheckpointLabel] = useState('')
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null)
  const [editingLabelVal, setEditingLabelVal] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [activeHunkIdx, setActiveHunkIdx] = useState(0)
  const [flashedRowIdx, setFlashedRowIdx] = useState<number | null>(null)
  const diffScrollRef = useRef<HTMLDivElement | null>(null)
  const userPickedFileRef = useRef(false)

  const loadList = async (keepSelected?: string | null): Promise<void> => {
    setLoading(true)
    try {
      const res = await latexApi.historyList(workspace)
      setEntries(res.entries)
      if (res.stats) setStats(res.stats)
      const preferred = keepSelected && res.entries.some(e => e.id === keepSelected)
        ? keepSelected
        : res.entries[0]?.id ?? null
      setSelectedId(preferred)
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadList()
  }, [workspace])

  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const selectedEntry = useMemo(
    () => entries.find(e => e.id === selectedId) ?? null,
    [entries, selectedId],
  )

  const filterFileOptions = useMemo(
    () => collectHistoryFilterFiles(entries),
    [entries],
  )

  // Resolve currently active editor file to a relative paper path for one-click "Current file" filtering
  const activeFileRel = useMemo<string | null>(() => {
    if (!activeFile) return null
    const normActive = activeFile.replace(/\\/g, '/')
    const paperBase = (selectedEntry?.paperDir || entries.find(e => e.paperDir)?.paperDir || workspace)
      .replace(/\\/g, '/')
      .replace(/\/+$/, '')
    if (paperBase && normActive.startsWith(`${paperBase}/`)) {
      const rel = normalizeHistoryRelPath(normActive.slice(paperBase.length + 1))
      if (filterFileOptions.some(o => o.relativePath === rel)) return rel
    }
    const wsBase = workspace.replace(/\\/g, '/').replace(/\/+$/, '')
    if (wsBase && normActive.startsWith(`${wsBase}/`)) {
      const rel = normalizeHistoryRelPath(normActive.slice(wsBase.length + 1))
      if (filterFileOptions.some(o => o.relativePath === rel)) return rel
    }
    return null
  }, [activeFile, selectedEntry?.paperDir, entries, workspace, filterFileOptions])

  const timelineFileMatches = useMemo(() => {
    const map = new Map<string, HistoryFileRevisionMatch>()
    if (!timelineFileFilter) return map
    for (const entry of entries) {
      const m = getFileRevisionMatch(entry, entries, timelineFileFilter)
      if (m) map.set(entry.id, m)
    }
    return map
  }, [entries, timelineFileFilter])

  // Filtered entries for the right timeline rail (supports Labels tab + per-file filter)
  const timelineEntries = useMemo(() => {
    return entries.filter(e => {
      if (timelineTab === 'labels' && !(e.source === 'checkpoint' || Boolean(e.label))) {
        return false
      }
      if (timelineFileFilter && !timelineFileMatches.has(e.id)) {
        return false
      }
      return true
    })
  }, [entries, timelineTab, timelineFileFilter, timelineFileMatches])

  // Keep selected revision aligned with the active timeline filter so diff always reflects a visible revision
  useEffect(() => {
    if (timelineEntries.length === 0) return
    if (!selectedId || !timelineEntries.some(e => e.id === selectedId)) {
      setSelectedId(timelineEntries[0]!.id)
    }
  }, [timelineEntries, selectedId])

  const applyTimelineFileFilter = (nextRel: string | null): void => {
    const norm = nextRel ? normalizeHistoryRelPath(nextRel) : ''
    const resolved = norm || null
    setTimelineFileFilter(resolved)
    if (resolved) {
      userPickedFileRef.current = true
      setSelectedFileRel(resolved)
    } else {
      userPickedFileRef.current = false
    }
  }

  // Pick a sensible default file when switching revisions
  useEffect(() => {
    if (!selectedEntry) {
      setSelectedFileRel(null)
      return
    }
    if (timelineFileFilter) {
      userPickedFileRef.current = true
      setSelectedFileRel(timelineFileFilter)
      return
    }
    userPickedFileRef.current = false
    if (selectedEntry.scope === 'project') {
      const baseline = isInitialProjectBaseline(selectedEntry, entries)
      const manifestKeys = Object.keys(selectedEntry.files ?? {})
      const changedKeys = baseline ? [] : (selectedEntry.changedFiles ?? []).map(c => c.relativePath)
      const allKeys = new Set([...manifestKeys, ...changedKeys])
      if (selectedFileRel && allKeys.has(selectedFileRel)) return
      if (changedKeys.length > 0) {
        setSelectedFileRel(changedKeys[0]!)
        return
      }
      if (selectedEntry.relativePath && allKeys.has(selectedEntry.relativePath)) {
        setSelectedFileRel(selectedEntry.relativePath)
        return
      }
      setSelectedFileRel(manifestKeys[0] ?? selectedEntry.relativePath ?? null)
    } else {
      setSelectedFileRel(selectedEntry.relativePath)
    }
  }, [selectedEntry?.id, timelineFileFilter])

  // Find immediate older comparable revision (honors per-file timeline filter when active)
  const previousComparableEntry = useMemo(
    () => findPreviousComparableEntry(selectedEntry, entries, timelineFileFilter),
    [entries, selectedEntry, timelineFileFilter],
  )

  const effectiveCompareMode: DiffCompareMode = compareMode === 'prev' && previousComparableEntry
    ? 'prev'
    : 'current'

  useEffect(() => {
    userPickedFileRef.current = false
  }, [effectiveCompareMode])

  useEffect(() => {
    if (!selectedEntry) {
      setDiff(null)
      return
    }
    let cancelled = false
    const relForDiff = selectedEntry.scope === 'project'
      ? (selectedFileRel ?? selectedEntry.relativePath)
      : undefined
    setDiffLoading(true)
    setActiveHunkIdx(0)
    const req = effectiveCompareMode === 'prev' && previousComparableEntry
      ? latexApi.historyDiff(workspace, previousComparableEntry.id, selectedEntry.id, relForDiff)
      : latexApi.historyDiff(workspace, selectedEntry.id, 'current', relForDiff)

    void req
      .then(res => {
        if (cancelled) return
        setDiff(res)
        // Auto-jump to the first genuinely changed file when entering a comparison
        // so users never have to click through unchanged files one by one.
        if (
          selectedEntry.scope === 'project' &&
          !timelineFileFilter &&
          !userPickedFileRef.current &&
          res.compareChangedFiles &&
          res.compareChangedFiles.length > 0
        ) {
          const curRel = relForDiff ?? ''
          const curIsChanged = res.compareChangedFiles.some(c => c.relativePath === curRel)
          if (!curIsChanged) {
            setSelectedFileRel(res.compareChangedFiles[0]!.relativePath)
          }
        }
      })
      .catch(err => {
        if (!cancelled) setMsg(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false)
      })
    return () => { cancelled = true }
  }, [workspace, selectedEntry?.id, previousComparableEntry?.id, effectiveCompareMode, selectedFileRel])

  const diffMatchesSelection = Boolean(
    diff &&
    selectedEntry &&
    (effectiveCompareMode === 'prev' && previousComparableEntry
      ? diff.baseId === previousComparableEntry.id && diff.targetId === selectedEntry.id
      : diff.baseId === selectedEntry.id && diff.targetId === 'current'),
  )

  // Build file list for the left directory tree:
  // - For whole-paper project snapshots: use LIVE comparison deltas (`diff.compareChangedFiles`)
  //   between base and target/current workspace, so unchanged files NEVER show bogus "新增" badges.
  // - For legacy per-file snapshots: show all files present across history entries.
  const allHistoryFileItems = useMemo<HistoryFileItem[]>(() => {
    if (selectedEntry?.scope === 'project' && selectedEntry.files) {
      const changeMap = new Map<string, HistoryChangedFile>()
      const baseline = isInitialProjectBaseline(selectedEntry, entries)
      const activeChangedList = diffMatchesSelection && diff?.compareChangedFiles !== undefined
        ? diff.compareChangedFiles
        : (effectiveCompareMode === 'prev' && !baseline ? (selectedEntry.changedFiles ?? []) : [])

      for (const ch of activeChangedList) {
        changeMap.set(ch.relativePath, ch)
      }
      const baseDir = selectedEntry.paperDir || workspace
      const allRel = new Set<string>([
        ...(diffMatchesSelection && diff?.compareAllFiles ? diff.compareAllFiles : Object.keys(selectedEntry.files)),
        ...Array.from(changeMap.keys()),
      ])
      const list: HistoryFileItem[] = []
      for (const rel of allRel) {
        const meta = selectedEntry.files[rel]
        const ch = changeMap.get(rel)
        list.push({
          relativePath: rel,
          absPath: `${baseDir.replace(/\/+$/, '')}/${rel.replace(/^\/+/, '')}`,
          name: rel.split('/').pop() ?? rel,
          status: ch?.status,
          binary: Boolean(meta?.binary || ch?.binary),
          count: 1,
        })
      }
      return list
    }

    const map = new Map<string, HistoryFileItem>()
    for (const e of entries) {
      const existing = map.get(e.relativePath)
      if (!existing) {
        map.set(e.relativePath, {
          relativePath: e.relativePath,
          absPath: e.file,
          name: e.relativePath.split('/').pop() ?? e.relativePath,
          status: selectedEntry?.file === e.file ? 'modified' : undefined,
          count: 1,
          latestId: e.id,
        })
      } else {
        existing.count++
      }
    }
    return [...map.values()]
  }, [entries, selectedEntry, workspace, diffMatchesSelection, diff?.compareChangedFiles, diff?.compareAllFiles, effectiveCompareMode])

  const changedFileItems = useMemo(
    () => allHistoryFileItems.filter(item => Boolean(item.status)),
    [allHistoryFileItems],
  )

  const effectiveFileTreeFilter: FileTreeFilter =
    selectedEntry?.scope === 'project' && fileTreeFilter === 'changed' && changedFileItems.length > 0
      ? 'changed'
      : 'all'

  const historyFileItems = useMemo(
    () => (effectiveFileTreeFilter === 'changed' ? changedFileItems : allHistoryFileItems),
    [effectiveFileTreeFilter, changedFileItems, allHistoryFileItems],
  )

  const historyTree = useMemo(
    () => buildHistoryFileTree(historyFileItems),
    [historyFileItems],
  )

  // Auto-expand directories on tree load so user immediately sees structured hierarchy
  useEffect(() => {
    const dirs = collectAllDirPaths(historyTree)
    if (dirs.length === 0) return
    setExpandedDirs(prev => {
      let changed = false
      const next = { ...prev }
      for (const d of dirs) {
        if (next[d] === undefined) {
          next[d] = true
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [historyTree])

  const groupedTimeline = useMemo(() => {
    const groups: Array<{ day: string; items: LatexHistoryEntry[] }> = []
    for (const item of timelineEntries) {
      const day = formatDayHeading(item.timestamp, isZh)
      const last = groups[groups.length - 1]
      if (!last || last.day !== day) {
        groups.push({ day, items: [item] })
      } else {
        last.items.push(item)
      }
    }
    return groups
  }, [timelineEntries, isZh])

  // Build visible diff rows + inline word/char highlight lookup + hunk start indices
  const { visibleRows, inlineMap, hunkRowIndices } = useMemo(() => {
    const empty = {
      visibleRows: [] as Array<DiffLine | { type: 'ellipsis'; skipped: number }>,
      inlineMap: new Map<number, InlineHighlightRange>(),
      hunkRowIndices: [] as number[],
    }
    if (!diff || diff.isBinary) return empty

    const srcLines = diff.lines
    let rows: Array<DiffLine | { type: 'ellipsis'; skipped: number }>
    if (!contextOnly) {
      rows = srcLines
    } else {
      const keep = new Set<number>()
      const radius = 3
      for (let i = 0; i < srcLines.length; i++) {
        if (srcLines[i]!.type !== 'equal') {
          for (let k = Math.max(0, i - radius); k <= Math.min(srcLines.length - 1, i + radius); k++) {
            keep.add(k)
          }
        }
      }
      rows = []
      let skipped = 0
      for (let i = 0; i < srcLines.length; i++) {
        if (keep.has(i)) {
          if (skipped > 0) {
            rows.push({ type: 'ellipsis', skipped })
            skipped = 0
          }
          rows.push(srcLines[i]!)
        } else {
          skipped++
        }
      }
      if (skipped > 0) rows.push({ type: 'ellipsis', skipped })
    }

    const iMap = new Map<number, InlineHighlightRange>()
    const hunks: number[] = []
    let inChange = false
    for (let i = 0; i < rows.length; i++) {
      const cur = rows[i]!
      const isChange = cur.type === 'add' || cur.type === 'del'
      if (isChange && !inChange) {
        hunks.push(i)
      }
      inChange = isChange
      if (cur.type === 'del' && i + 1 < rows.length && rows[i + 1]!.type === 'add') {
        const nextRow = rows[i + 1] as DiffLine
        const { oldParts, newParts } = computeInlineDiffPair(cur.text, nextRow.text)
        if (oldParts.changed || newParts.changed) {
          iMap.set(i, oldParts)
          iMap.set(i + 1, newParts)
        }
      }
    }

    return { visibleRows: rows, inlineMap: iMap, hunkRowIndices: hunks }
  }, [diff, contextOnly])

  const jumpToHunk = (nextIdx: number): void => {
    if (hunkRowIndices.length === 0 || !diffScrollRef.current) return
    const wrapped = ((nextIdx % hunkRowIndices.length) + hunkRowIndices.length) % hunkRowIndices.length
    setActiveHunkIdx(wrapped)
    const rowIdx = hunkRowIndices[wrapped]!
    const rowEl = diffScrollRef.current.querySelector<HTMLElement>(`[data-diff-row="${rowIdx}"]`)
    if (rowEl) {
      rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setFlashedRowIdx(rowIdx)
      setTimeout(() => setFlashedRowIdx(prev => (prev === rowIdx ? null : prev)), 1200)
    }
  }

  const handleCreateCheckpoint = async (): Promise<void> => {
    const targetFile = selectedEntry?.file ?? activeFile ?? undefined
    setBusy(true)
    setMsg(null)
    try {
      const res = await latexApi.historyCheckpoint(
        workspace,
        targetFile,
        checkpointLabel.trim() || (isZh ? '论文里程碑标签' : 'Paper Milestone'),
      )
      setCheckpointLabel('')
      await loadList(res.entry.id)
      const totalFiles = res.entry.files ? Object.keys(res.entry.files).length : 1
      setMsg(
        isZh
          ? `已为整篇论文创建命名标签「${res.entry.label}」（包含 ${totalFiles} 个源码与图片文件）`
          : `Created whole-paper label "${res.entry.label}" (${totalFiles} files)`,
      )
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleSaveEntryLabel = async (entryId: string): Promise<void> => {
    setBusy(true)
    setMsg(null)
    try {
      const res = await latexApi.historyLabel(workspace, entryId, editingLabelVal.trim())
      setEditingLabelId(null)
      setEditingLabelVal('')
      await loadList(res.entry.id)
      setMsg(
        res.entry.label
          ? (isZh ? `已标记版本为「${res.entry.label}」` : `Labeled version "${res.entry.label}"`)
          : (isZh ? '已清除版本标签' : 'Label cleared'),
      )
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleRestore = async (restoreAll: boolean): Promise<void> => {
    if (!selectedEntry) return
    setBusy(true)
    setMsg(null)
    try {
      const res = await latexApi.historyRestore(workspace, selectedEntry.id, {
        relativePath: restoreAll ? undefined : (selectedFileRel ?? undefined),
        restoreAll,
      })
      onRestored(res.path)
      setMsg(
        restoreAll
          ? (isZh
            ? `已恢复整篇论文到此版本（共 ${res.restoredFiles?.length ?? 1} 个文件，恢复前已自动备份）`
            : `Restored entire paper (${res.restoredFiles?.length ?? 1} files; previous state backed up)`)
          : (isZh
            ? `已恢复文件「${selectedFileRel ?? selectedEntry.relativePath}」（恢复前已自动备份）`
            : `Restored "${selectedFileRel ?? selectedEntry.relativePath}" (previous state backed up)`),
      )
      await loadList()
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handlePruneAuto = async (): Promise<void> => {
    setBusy(true)
    setMsg(null)
    try {
      const res = await latexApi.historyPrune(workspace, { keepLatestAuto: 30 })
      setStats(res.stats)
      await loadList(selectedId)
      setMsg(
        isZh
          ? `已清理 ${res.removedEntries} 条自动快照，释放 ${formatBytes(res.freedBytes)}（已命名标签全部保留）`
          : `Cleaned ${res.removedEntries} auto snapshots, freed ${formatBytes(res.freedBytes)} (labels preserved)`,
      )
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const remainingHunks = hunkRowIndices.length > 0
    ? Math.max(0, hunkRowIndices.length - 1 - activeHunkIdx)
    : 0

  const renderBinaryDiff = (d: LatexHistoryDiff) => {
    const ext = extOfPath(d.relativePath)
    const isImg = isImagePreviewPath(d.relativePath)
    const isPdf = isPdfPath(d.relativePath)
    const baseUrl = d.baseHash
      ? `${API_ROUTES.historyBlob}?workspace=${encodeURIComponent(workspace)}&hash=${encodeURIComponent(d.baseHash)}&ext=${encodeURIComponent(ext)}`
      : null
    const targetUrl = d.targetIsCurrent
      ? (d.targetHash
        ? `${API_ROUTES.fileAsset}?workspace=${encodeURIComponent(workspace)}&file=${encodeURIComponent(d.file)}&t=${d.targetTimestamp}`
        : null)
      : (d.targetHash
        ? `${API_ROUTES.historyBlob}?workspace=${encodeURIComponent(workspace)}&hash=${encodeURIComponent(d.targetHash)}&ext=${encodeURIComponent(ext)}`
        : null)
    const unchanged = Boolean(d.baseHash && d.targetHash && d.baseHash === d.targetHash)

    const renderPreviewPane = (url: string | null, title: string, bytes?: number) => (
      <div className="dsh-lw-bin-diff-card">
        <div className="dsh-lw-bin-diff-head">
          <span>{title}</span>
          <span style={{ opacity: 0.7 }}>{bytes !== undefined ? formatBytes(bytes) : (isZh ? '不存在' : 'Missing')}</span>
        </div>
        <div className="dsh-lw-bin-diff-body">
          {!url ? (
            <div className="dsh-lw-history-empty" style={{ padding: 24 }}>
              {isZh ? '此版本中未包含该文件' : 'File not present in this snapshot'}
            </div>
          ) : isImg ? (
            <img src={url} alt={d.relativePath} className="dsh-lw-bin-diff-img" />
          ) : isPdf ? (
            <iframe
              src={`${API_ROUTES.viewerHtml}?file=${encodeURIComponent(url)}&fit=page-fit&hideToolbar=1&modal=1`}
              title={title}
              style={{ width: '100%', height: '360px', border: 'none' }}
            />
          ) : (
            <div className="dsh-lw-history-empty" style={{ padding: 24 }}>
              <DshFileTypeIcon path={d.relativePath} size={32} />
              <div style={{ marginTop: 8 }}>{d.relativePath}</div>
            </div>
          )}
        </div>
      </div>
    )

    return (
      <div className="dsh-lw-bin-diff-wrap">
        <div className="dsh-lw-bin-diff-status">
          <DshFileTypeIcon path={d.relativePath} size={16} />
          <strong>{d.relativePath}</strong>
          <span className={`dsh-lw-ov-status-pill ${unchanged ? 'same' : 'modified'}`}>
            {unchanged
              ? (isZh ? '内容一致' : 'Identical')
              : (!d.baseHash
                ? (isZh ? '新增资源' : 'Added')
                : !d.targetHash
                  ? (isZh ? '已删除' : 'Deleted')
                  : (isZh ? '资源已更新' : 'Updated'))}
          </span>
        </div>
        <div className="dsh-lw-bin-diff-grid">
          {renderPreviewPane(baseUrl, `${isZh ? '旧版本' : 'Before'} · ${d.baseLabel}`, d.baseBytes)}
          {renderPreviewPane(targetUrl, `${isZh ? '目标版本' : 'After'} · ${d.targetLabel}`, d.targetBytes)}
        </div>
      </div>
    )
  }

  return (
    <div className="dsh-lw-modal-backdrop" onClick={onClose}>
      <div className="dsh-lw-ov-history-modal" onClick={ev => ev.stopPropagation()}>
        {/* Top Overleaf-style Navigation Bar */}
        <div className="dsh-lw-ov-history-topbar">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <button
              type="button"
              className="dsh-lw-ov-back-btn"
              onClick={onClose}
              title={isZh ? '关闭历史视图并返回编辑器 (Esc)' : 'Back to editor (Esc)'}
            >
              <ArrowLeft size={13} />
              <span>{isZh ? '返回编辑器' : 'Back to editor'}</span>
            </button>
            <strong style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {isZh ? '整篇论文版本历史与差异审阅' : 'Paper Version History'}
            </strong>
            {stats ? (
              <span
                className="dsh-lw-badge"
                title={isZh
                  ? `整篇论文版本库（含源码与图片）：总快照 ${stats.totalEntries} 条（自动 ${stats.autoEntries} / 命名标签 ${stats.checkpointEntries}），SHA-256 去重，上限 ${formatBytes(stats.maxDiskBytes)}`
                  : `${stats.totalEntries} snapshots (${stats.autoEntries} auto / ${stats.checkpointEntries} labels), content-addressed deduplicated`}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}
              >
                <HardDrive size={11} />
                <span>{formatBytes(stats.diskBytes)} / {formatBytes(stats.maxDiskBytes)}</span>
              </span>
            ) : null}
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <div className="dsh-lw-view-seg" role="group" aria-label={isZh ? '对比基准' : 'Diff basis'}>
              <button
                type="button"
                className={`dsh-lw-view-pill ${effectiveCompareMode === 'prev' ? 'active' : ''}`}
                disabled={!previousComparableEntry}
                onClick={() => setCompareMode('prev')}
                title={!previousComparableEntry
                  ? (isZh ? '当前选中版本为最早基线，无更早版本可对比，已自动切换为对比当前工作区' : 'Earliest baseline revision — automatically comparing against current workspace')
                  : (isZh ? '查看该历史版本相对于上一版所做的精确改动' : 'Show exact changes introduced by this revision')}
              >
                {isZh ? '本次变更' : 'This Revision'}
              </button>
              <button
                type="button"
                className={`dsh-lw-view-pill ${effectiveCompareMode === 'current' ? 'active' : ''}`}
                onClick={() => setCompareMode('current')}
                title={isZh ? '将该历史版本与当前工作区进行对比' : 'Compare selected version against current workspace'}
              >
                {isZh ? '对比当前' : 'vs Current'}
              </button>
            </div>
            <button
              type="button"
              className="dsh-lw-btn subtle"
              disabled={busy}
              onClick={() => { void handlePruneAuto() }}
              title={isZh ? '仅保留最近 30 条自动快照，永久保留所有已命名标签' : 'Keep latest 30 auto snapshots; preserve all named labels'}
            >
              <Trash2 size={12} />
              <span>{isZh ? '清理' : 'Prune'}</span>
            </button>
            <button
              type="button"
              className="dsh-lw-btn icon-only"
              onClick={onClose}
              title={isZh ? '关闭 (Esc)' : 'Close (Esc)'}
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {msg ? (
          <div style={{
            padding: '5px 14px',
            fontSize: 11.5,
            background: 'var(--lw-accent-soft)',
            color: 'var(--lw-accent)',
            borderBottom: '0.5px solid var(--lw-border)',
            flexShrink: 0,
          }}>
            {msg}
          </div>
        ) : null}

        {/* 3-Column Overleaf Grid: Icon Directory Tree | Full Diff / Image Diff | Timeline */}
        <div className="dsh-lw-ov-history-grid">
          {/* Left Column: Collapsible Icon Directory Tree */}
          <div className="dsh-lw-ov-files-col">
            <div className="dsh-lw-ov-col-head">
              <span>{selectedEntry?.scope === 'project' ? (isZh ? '论文文件树' : 'Paper Files') : (isZh ? '历史文件' : 'Files')}</span>
              <span style={{ fontSize: 10.5, opacity: 0.7 }}>
                {selectedEntry?.scope === 'project' && changedFileItems.length > 0
                  ? (isZh ? `${changedFileItems.length} 变更 / ${allHistoryFileItems.length}` : `${changedFileItems.length} / ${allHistoryFileItems.length}`)
                  : allHistoryFileItems.length}
              </span>
            </div>
            {selectedEntry?.scope === 'project' ? (
              <div className="dsh-lw-ov-files-filter" role="group" aria-label={isZh ? '筛选变更文件' : 'Filter changed files'}>
                <button
                  type="button"
                  className={`dsh-lw-ov-filter-btn ${effectiveFileTreeFilter === 'changed' ? 'active' : ''}`}
                  disabled={changedFileItems.length === 0}
                  onClick={() => setFileTreeFilter('changed')}
                  title={changedFileItems.length === 0
                    ? (isZh ? '当前对比范围内没有发生修改的文件' : 'No changed files in this comparison')
                    : (isZh ? `仅显示发生变更的 ${changedFileItems.length} 个文件` : `Show only ${changedFileItems.length} changed file(s)`)}
                >
                  {isZh ? `仅变更 (${changedFileItems.length})` : `Changed (${changedFileItems.length})`}
                </button>
                <button
                  type="button"
                  className={`dsh-lw-ov-filter-btn ${effectiveFileTreeFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setFileTreeFilter('all')}
                  title={isZh ? `显示论文中的全部 ${allHistoryFileItems.length} 个文件` : `Show all ${allHistoryFileItems.length} files`}
                >
                  {isZh ? `全部 (${allHistoryFileItems.length})` : `All (${allHistoryFileItems.length})`}
                </button>
              </div>
            ) : null}
            <div className="dsh-lw-ov-files-list">
              {historyTree.length === 0 ? (
                <div className="dsh-lw-history-empty" style={{ padding: '16px 8px' }}>
                  {isZh ? '暂无记录' : 'No files'}
                </div>
              ) : (
                <HistoryDirectoryTree
                  nodes={historyTree}
                  selectedRel={selectedFileRel}
                  timelineFileFilter={timelineFileFilter}
                  expandedDirs={expandedDirs}
                  isZh={isZh}
                  onToggleDir={dirPath => setExpandedDirs(prev => ({ ...prev, [dirPath]: !(prev[dirPath] ?? true) }))}
                  onSelectFile={item => {
                    userPickedFileRef.current = true
                    if (selectedEntry?.scope === 'project') {
                      setSelectedFileRel(item.relativePath)
                    } else if (item.latestId) {
                      setSelectedId(item.latestId)
                      setSelectedFileRel(item.relativePath)
                    }
                  }}
                  onToggleFileFilter={rel => {
                    applyTimelineFileFilter(timelineFileFilter === rel ? null : rel)
                  }}
                />
              )}
            </div>
          </div>

          {/* Center Column: Full Document Inline Diff or Binary Media Diff */}
          <div className="dsh-lw-ov-diff-col">
            {!selectedEntry || !diff ? (
              <div className="dsh-lw-history-empty">
                {diffLoading
                  ? (isZh ? '正在计算版本差异…' : 'Computing diff…')
                  : (isZh ? '在右侧时间线选择一个版本以审阅具体变更。' : 'Select a revision on the right timeline to inspect changes.')}
              </div>
            ) : (
              <>
                <div className="dsh-lw-ov-diff-bar">
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
                    <DshFileTypeIcon path={diff.relativePath} size={14} />
                    <span style={{ fontSize: 12, fontWeight: 600 }}>
                      {isZh ? '查看' : 'Viewing'} {formatDateTime(selectedEntry.timestamp, isZh)}
                    </span>
                    <span style={{ fontSize: 11.5, color: 'var(--lw-fg-secondary)' }}>
                      {compareMode === 'prev' && previousComparableEntry
                        ? (diff.isBinary
                          ? diff.relativePath
                          : (isZh
                            ? `${hunkRowIndices.length} 处变更 · ${diff.relativePath}`
                            : `${hunkRowIndices.length} change${hunkRowIndices.length === 1 ? '' : 's'} in ${diff.relativePath}`))
                        : (isZh
                          ? `对比当前 · ${diff.relativePath}`
                          : `vs Current · ${diff.relativePath}`)}
                    </span>
                    {!diff.isBinary ? (
                      <span style={{ fontSize: 11.5, fontFamily: 'ui-monospace, monospace' }}>
                        <span style={{ color: '#16a34a', fontWeight: 600 }}>+{diff.added}</span>
                        {' / '}
                        <span style={{ color: '#ef4444', fontWeight: 600 }}>-{diff.removed}</span>
                      </span>
                    ) : null}
                  </div>

                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                    {!diff.isBinary ? (
                      <button
                        type="button"
                        className={`dsh-lw-notes-pill ${contextOnly ? 'active' : ''}`}
                        onClick={() => setContextOnly(v => !v)}
                        title={isZh ? '切换仅显示变更上下文或完整文档视图' : 'Toggle context-only vs full document view'}
                      >
                        {contextOnly ? (isZh ? '仅变更区' : 'Changes Only') : (isZh ? '完整文档' : 'Full Doc')}
                      </button>
                    ) : null}
                    {onOpenInlineDiff && !diff.isBinary ? (
                      <button
                        type="button"
                        className="dsh-lw-btn subtle"
                        style={{ height: 24, fontSize: 11.5 }}
                        disabled={busy}
                        onClick={() => {
                          onOpenInlineDiff(selectedEntry)
                          onClose()
                        }}
                        title={isZh ? '在 LaTeX 源码视图中逐块保留或还原' : 'Open in-source per-hunk diff'}
                      >
                        <FileDiff size={12} />
                        <span>{isZh ? '源内对比' : 'In-Source'}</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="dsh-lw-btn subtle"
                      style={{ height: 24, fontSize: 11.5 }}
                      disabled={busy}
                      onClick={() => { void handleRestore(false) }}
                      title={isZh ? '仅将当前选中的文件恢复到此版本（自动备份）' : 'Restore only this file to this revision'}
                    >
                      <RotateCcw size={12} />
                      <span>{isZh ? '恢复此文件' : 'Restore File'}</span>
                    </button>
                    {selectedEntry.scope === 'project' ? (
                      <button
                        type="button"
                        className="dsh-lw-btn primary"
                        style={{ height: 24, fontSize: 11.5 }}
                        disabled={busy}
                        onClick={() => { void handleRestore(true) }}
                        title={isZh ? '将整篇论文（所有源码与图片）恢复到此版本（恢复前自动备份当前整篇论文）' : 'Restore entire paper (all sources & figures) to this snapshot'}
                      >
                        <Layers size={12} />
                        <span>{isZh ? '恢复整篇论文' : 'Restore Paper'}</span>
                      </button>
                    ) : null}
                  </div>
                </div>

                <div ref={diffScrollRef} className="dsh-lw-diff-view">
                  {diffLoading ? (
                    <div className="dsh-lw-history-empty">{isZh ? '正在计算 Diff…' : 'Computing diff…'}</div>
                  ) : diff.isBinary ? (
                    renderBinaryDiff(diff)
                  ) : diff.added === 0 && diff.removed === 0 ? (
                    <div className="dsh-lw-history-empty">
                      {compareMode === 'prev' && !previousComparableEntry
                        ? (isZh ? '该条目为最早基线版本，且与当前文件内容一致。' : 'Earliest baseline revision — identical to current file.')
                        : (isZh ? '此文件在该版本与对比目标内容完全一致。' : 'No differences detected for this file.')}
                    </div>
                  ) : (
                    visibleRows.map((row, idx) => {
                      if (row.type === 'ellipsis') {
                        return (
                          <div key={`el-${idx}`} className="dsh-lw-diff-row ellipsis">
                            <span className="ln" /><span className="ln" /><span className="sig">⋯</span>
                            <span className="code">
                              {isZh ? `省略 ${row.skipped} 行未修改内容` : `${row.skipped} unchanged lines`}
                            </span>
                          </div>
                        )
                      }
                      const inline = inlineMap.get(idx)
                      return (
                        <div
                          key={idx}
                          data-diff-row={idx}
                          className={`dsh-lw-diff-row ${row.type} ${flashedRowIdx === idx ? 'dsh-lw-ov-diff-row-flash' : ''}`}
                        >
                          <span className="ln">{row.oldLine ?? ''}</span>
                          <span className="ln">{row.newLine ?? ''}</span>
                          <span className="sig">{row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' '}</span>
                          <span className="code">
                            {inline ? (
                              <>
                                {inline.prefix}
                                <span className={row.type === 'add' ? 'dsh-lw-diff-inline-add' : 'dsh-lw-diff-inline-del'}>
                                  {inline.changed}
                                </span>
                                {inline.suffix}
                              </>
                            ) : row.text}
                          </span>
                        </div>
                      )
                    })
                  )}
                </div>

                {/* Floating Overleaf-style Hunk Jumper Pill */}
                {hunkRowIndices.length > 0 && !diffLoading && !diff.isBinary ? (
                  <button
                    type="button"
                    className="dsh-lw-ov-hunk-fab"
                    onClick={() => jumpToHunk(activeHunkIdx + 1)}
                    title={isZh ? '跳转到下一处修改位置' : 'Jump to next change'}
                  >
                    {remainingHunks > 0 ? <ArrowDown size={13} /> : <ArrowUp size={13} />}
                    <span>
                      {remainingHunks > 0
                        ? (isZh ? `下方还有 ${remainingHunks} 处变更` : `${remainingHunks} more update${remainingHunks === 1 ? '' : 's'} below`)
                        : (isZh ? `共 ${hunkRowIndices.length} 处变更 · 回到首处` : `${hunkRowIndices.length} change${hunkRowIndices.length === 1 ? '' : 's'} · Back to top`)}
                    </span>
                  </button>
                ) : null}
              </>
            )}
          </div>

          {/* Right Column: Overleaf Timeline Rail (All history | Labels) */}
          <div className="dsh-lw-ov-timeline-col">
            <div className="dsh-lw-ov-seg" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={timelineTab === 'all'}
                className={timelineTab === 'all' ? 'active' : ''}
                onClick={() => setTimelineTab('all')}
                title={isZh ? '查看整篇论文的所有自动与手动历史版本' : 'View all paper revisions'}
              >
                {isZh ? '全部历史' : 'All history'}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={timelineTab === 'labels'}
                className={timelineTab === 'labels' ? 'active' : ''}
                onClick={() => setTimelineTab('labels')}
                title={isZh ? '仅查看已命名的论文里程碑标签（永久保留，不随自动清理删除）' : 'View named paper milestone labels'}
              >
                {isZh ? '已命名标签' : 'Labels'}
              </button>
            </div>

            {/* Per-file timeline filter bar */}
            {filterFileOptions.length > 0 ? (
              <div className="dsh-lw-ov-file-filter-row">
                <Filter size={12} style={{ color: timelineFileFilter ? 'var(--lw-accent)' : 'var(--lw-fg-tertiary)', flexShrink: 0 }} />
                <select
                  className="dsh-lw-ov-file-select"
                  aria-label={isZh ? '按文件筛选历史版本' : 'Filter revisions by file'}
                  value={timelineFileFilter ?? ''}
                  onChange={ev => applyTimelineFileFilter(ev.target.value || null)}
                  title={isZh ? '按单个文件筛选右侧历史版本时间线' : 'Filter timeline revisions to a single file'}
                >
                  <option value="">
                    {isZh ? `全部文件（整篇论文 · ${entries.length}）` : `All files (whole paper · ${entries.length})`}
                  </option>
                  {filterFileOptions.map(opt => (
                    <option key={opt.relativePath} value={opt.relativePath}>
                      {opt.relativePath} ({opt.revisionCount}){opt.relativePath === activeFileRel ? (isZh ? ' · 当前' : ' · current') : ''}
                    </option>
                  ))}
                </select>
                {timelineFileFilter ? (
                  <button
                    type="button"
                    className="dsh-lw-ov-file-filter-clear"
                    onClick={() => applyTimelineFileFilter(null)}
                    title={isZh ? '清除文件筛选，恢复查看整篇论文历史' : 'Clear file filter'}
                  >
                    <X size={11} />
                  </button>
                ) : activeFileRel ? (
                  <button
                    type="button"
                    className="dsh-lw-ov-file-filter-quick"
                    onClick={() => applyTimelineFileFilter(activeFileRel)}
                    title={isZh ? `仅查看当前编辑文件「${activeFileRel}」的历史版本` : `Filter timeline to active file "${activeFileRel}"`}
                  >
                    {isZh ? '当前文件' : 'Current'}
                  </button>
                ) : null}
              </div>
            ) : null}

            {timelineFileFilter ? (
              <div className="dsh-lw-ov-file-filter-banner">
                <DshFileTypeIcon path={timelineFileFilter} size={13} />
                <span className="dsh-lw-ov-file-filter-name" title={timelineFileFilter}>
                  {timelineFileFilter}
                </span>
                <span className="dsh-lw-ov-file-filter-count">
                  {isZh ? `${timelineEntries.length} 版` : `${timelineEntries.length} rev`}
                </span>
                <button
                  type="button"
                  className="dsh-lw-ov-file-filter-reset"
                  onClick={() => applyTimelineFileFilter(null)}
                >
                  {isZh ? '显示全部' : 'Show all'}
                </button>
              </div>
            ) : null}

            <div className="dsh-lw-ov-timeline-list">
              {loading ? (
                <div className="dsh-lw-history-empty">{isZh ? '正在加载历史…' : 'Loading history…'}</div>
              ) : groupedTimeline.length === 0 ? (
                <div className="dsh-lw-history-empty">
                  {timelineFileFilter
                    ? (timelineTab === 'labels'
                      ? (isZh ? `文件「${timelineFileFilter}」暂无已命名标签版本。` : `No labeled revisions for "${timelineFileFilter}".`)
                      : (isZh ? `文件「${timelineFileFilter}」暂无历史变更记录。` : `No recorded revisions for "${timelineFileFilter}".`))
                    : timelineTab === 'labels'
                      ? (isZh ? '尚无命名标签。可在下方为整篇论文打标签，或点击任意版本旁的标签图标命名。' : 'No labels yet. Create one below or tag any revision.')
                      : (isZh ? '暂无历史快照。编辑达到阈值、新增章节、上传图片、AI 修改或手动打标签时会自动生成整篇论文快照。' : 'No snapshots yet.')}
                </div>
              ) : (
                groupedTimeline.map(group => (
                  <div key={group.day}>
                    <div className="dsh-lw-ov-day-hdr">{group.day}</div>
                    {group.items.map(entry => {
                      const isSel = entry.id === selectedId
                      const author = authorInfo(entry.source, isZh)
                      const isEditing = editingLabelId === entry.id
                      const isProject = entry.scope === 'project'
                      const isBaseline = isInitialProjectBaseline(entry, entries)
                      const changedCount = isBaseline ? 0 : (entry.changedFiles?.length ?? 0)
                      const totalFilesCount = entry.files ? Object.keys(entry.files).length : 0
                      const fileMatch = timelineFileFilter ? timelineFileMatches.get(entry.id) : undefined
                      const fileChange = fileMatch?.change
                      return (
                        <div
                          key={entry.id}
                          role="button"
                          tabIndex={0}
                          className={`dsh-lw-ov-rev-card ${isSel ? 'active' : ''}`}
                          onClick={() => {
                            setSelectedId(entry.id)
                            if (timelineFileFilter) {
                              userPickedFileRef.current = true
                              setSelectedFileRel(timelineFileFilter)
                            }
                          }}
                          onKeyDown={ev => {
                            if (ev.key === 'Enter' || ev.key === ' ') {
                              ev.preventDefault()
                              setSelectedId(entry.id)
                              if (timelineFileFilter) {
                                userPickedFileRef.current = true
                                setSelectedFileRel(timelineFileFilter)
                              }
                            }
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                              <strong style={{ fontSize: 12 }}>{formatDateTime(entry.timestamp, isZh)}</strong>
                              {timelineFileFilter && fileChange ? (
                                <span className={`dsh-lw-ov-status-pill ${fileChange.status}`}>
                                  {fileChange.status === 'added'
                                    ? (isZh ? '新增' : 'Added')
                                    : fileChange.status === 'deleted'
                                      ? (isZh ? '删除' : 'Del')
                                      : (isZh ? '已修改' : 'Edited')}
                                </span>
                              ) : isProject ? (
                                <span
                                  className="dsh-lw-ov-scope-pill"
                                  title={isZh ? `整篇论文快照（共收录 ${totalFilesCount} 个源码与图片文件）` : `Whole-paper snapshot (${totalFilesCount} files)`}
                                >
                                  {isZh ? '整篇' : 'Paper'}
                                </span>
                              ) : null}
                              {isBaseline ? (
                                <span
                                  className="dsh-lw-ov-baseline-pill"
                                  title={isZh ? '整篇论文的初始基线快照' : 'Initial whole-paper baseline'}
                                >
                                  {isZh ? '基线' : 'Baseline'}
                                </span>
                              ) : null}
                            </span>
                            <button
                              type="button"
                              className="dsh-lw-btn icon-only"
                              style={{ width: 22, height: 22 }}
                              onClick={ev => {
                                ev.stopPropagation()
                                setEditingLabelId(isEditing ? null : entry.id)
                                setEditingLabelVal(entry.label ?? '')
                              }}
                              title={isZh ? '为此版本命名/编辑标签' : 'Label this version'}
                            >
                              <Tag size={11} />
                            </button>
                          </div>

                          {entry.label ? (
                            <span
                              className="dsh-lw-history-tag checkpoint"
                              style={{ alignSelf: 'flex-start', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                            >
                              {entry.label}
                            </span>
                          ) : null}

                          <div style={{ fontSize: 11.5, color: 'var(--lw-fg-secondary)' }}>
                            {actionLabel(entry.source, isZh)}
                            {timelineFileFilter
                              ? (fileMatch?.reason === 'baseline'
                                ? ` · ${isZh ? '初始基线' : 'Initial baseline'}`
                                : fileMatch?.reason === 'checkpoint'
                                  ? ` · ${isZh ? '里程碑快照' : 'Milestone snapshot'}`
                                  : fileChange?.binary
                                    ? ` · ${isZh ? '资源文件变更' : 'Asset updated'}`
                                    : '')
                              : isBaseline
                                ? ` · ${isZh ? `整篇基线（共 ${totalFilesCount} 个文件）` : `Baseline (${totalFilesCount} files)`}`
                                : isProject && changedCount > 0
                                  ? ` · ${isZh ? `${changedCount} 个文件变更` : `${changedCount} file${changedCount === 1 ? '' : 's'} changed`}`
                                  : ''}
                          </div>
                          {!isBaseline && (!timelineFileFilter || Boolean(fileChange)) ? (
                            <div style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 6,
                              fontSize: 11,
                              color: 'var(--lw-fg-tertiary)',
                            }}>
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {timelineFileFilter
                                  ? timelineFileFilter
                                  : isProject && entry.changedFiles && entry.changedFiles.length > 0
                                    ? entry.changedFiles.map(c => c.relativePath.split('/').pop()).slice(0, 2).join(', ')
                                      + (entry.changedFiles.length > 2 ? ` +${entry.changedFiles.length - 2}` : '')
                                    : entry.relativePath}
                              </span>
                              {timelineFileFilter && fileChange ? (
                                fileChange.binary ? (
                                  <span style={{ flexShrink: 0 }}>{isZh ? '二进制资源' : 'Binary'}</span>
                                ) : (fileChange.added !== undefined || fileChange.removed !== undefined) ? (
                                  <span style={{ flexShrink: 0, fontFamily: 'ui-monospace, monospace' }}>
                                    <span style={{ color: '#16a34a' }}>+{fileChange.added ?? 0}</span>
                                    {' / '}
                                    <span style={{ color: '#ef4444' }}>-{fileChange.removed ?? 0}</span>
                                  </span>
                                ) : null
                              ) : (
                                <span style={{ flexShrink: 0, fontFamily: 'ui-monospace, monospace' }}>
                                  <span style={{ color: '#16a34a' }}>+{entry.added}</span>
                                  {' / '}
                                  <span style={{ color: '#ef4444' }}>-{entry.removed}</span>
                                </span>
                              )}
                            </div>
                          ) : null}
                          <div className="dsh-lw-ov-rev-author">
                            <span className={`dsh-lw-ov-author-dot ${author.dot}`} />
                            <span>{author.name}</span>
                          </div>

                          {isEditing ? (
                            <div
                              style={{ display: 'flex', gap: 4, marginTop: 4 }}
                              onClick={ev => ev.stopPropagation()}
                            >
                              <input
                                className="dsh-lw-input"
                                style={{ height: 24, fontSize: 11.5, flex: 1 }}
                                placeholder={isZh ? '输入标签名（留空可清除）' : 'Label name…'}
                                value={editingLabelVal}
                                autoFocus
                                onChange={ev => setEditingLabelVal(ev.target.value)}
                                onKeyDown={ev => {
                                  if (ev.key === 'Enter') void handleSaveEntryLabel(entry.id)
                                  if (ev.key === 'Escape') setEditingLabelId(null)
                                }}
                              />
                              <button
                                type="button"
                                className="dsh-lw-btn primary"
                                style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                                disabled={busy}
                                onClick={() => { void handleSaveEntryLabel(entry.id) }}
                              >
                                {isZh ? '保存' : 'Save'}
                              </button>
                            </div>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                ))
              )}
            </div>

            {/* Bottom Quick Whole-Paper Named Checkpoint Input */}
            <div className="dsh-lw-ov-label-row">
              <input
                className="dsh-lw-input"
                style={{ height: 26, fontSize: 11.5, flex: 1 }}
                placeholder={isZh ? '为整篇论文创建命名标签…' : 'Label entire paper snapshot…'}
                value={checkpointLabel}
                onChange={ev => setCheckpointLabel(ev.target.value)}
                onKeyDown={ev => {
                  if (ev.key === 'Enter') void handleCreateCheckpoint()
                }}
              />
              <button
                type="button"
                className="dsh-lw-btn primary"
                style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
                disabled={busy}
                onClick={() => { void handleCreateCheckpoint() }}
                title={isZh ? '为整篇论文（含全部源码与图片）保存一个永久受保护的命名里程碑标签' : 'Save a protected whole-paper named milestone label'}
              >
                <BookmarkPlus size={12} />
                <span>{isZh ? '打标签' : 'Label'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function HistoryDirectoryTree({
  nodes,
  selectedRel,
  timelineFileFilter,
  expandedDirs,
  isZh,
  onToggleDir,
  onSelectFile,
  onToggleFileFilter,
}: {
  nodes: HistoryTreeNode[]
  selectedRel: string | null
  timelineFileFilter: string | null
  expandedDirs: Record<string, boolean>
  isZh: boolean
  onToggleDir: (dirPath: string) => void
  onSelectFile: (item: HistoryFileItem) => void
  onToggleFileFilter: (rel: string) => void
}) {
  return (
    <div className="dsh-lw-tree">
      {nodes.map(node => {
        if (node.type === 'dir') {
          const isOpen = expandedDirs[node.path] ?? true
          return (
            <div key={`hdir:${node.path}`} className="dsh-lw-tree-branch">
              <button
                type="button"
                className={`dsh-lw-tree-row dir ${isOpen ? 'open' : ''}`}
                onClick={() => onToggleDir(node.path)}
                title={node.path}
              >
                <span className="dsh-lw-tree-caret">
                  {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </span>
                <DshFolderIcon open={isOpen} size={15} />
                <span className="dsh-lw-tree-name">{node.name}</span>
                {node.hasChangedDescendant ? <span className="dsh-lw-ov-dir-dot" /> : null}
              </button>
              {isOpen ? (
                <div className="dsh-lw-tree-children">
                  <HistoryDirectoryTree
                    nodes={node.children}
                    selectedRel={selectedRel}
                    timelineFileFilter={timelineFileFilter}
                    expandedDirs={expandedDirs}
                    isZh={isZh}
                    onToggleDir={onToggleDir}
                    onSelectFile={onSelectFile}
                    onToggleFileFilter={onToggleFileFilter}
                  />
                </div>
              ) : null}
            </div>
          )
        }

        const item = node.item!
        const isActive = selectedRel === item.relativePath
        const isFiltered = timelineFileFilter === item.relativePath
        return (
          <div key={`hfile:${item.relativePath}`} className={`dsh-lw-ov-tree-file-wrap ${isActive ? 'active' : ''} ${isFiltered ? 'filtered' : ''}`}>
            <button
              type="button"
              className={`dsh-lw-tree-row file ${isActive ? 'active' : ''}`}
              onClick={() => onSelectFile(item)}
              title={item.relativePath}
            >
              <DshFileTypeIcon path={item.absPath} size={15} />
              <span className="dsh-lw-tree-name">{node.name}</span>
              {item.status ? (
                <span className={`dsh-lw-ov-status-pill ${item.status}`}>
                  {item.status === 'added'
                    ? (isZh ? '新增' : 'Added')
                    : item.status === 'deleted'
                      ? (isZh ? '删除' : 'Del')
                      : (isZh ? '已修改' : 'Edited')}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              className={`dsh-lw-ov-tree-filter-btn ${isFiltered ? 'active' : ''}`}
              onClick={ev => {
                ev.stopPropagation()
                onToggleFileFilter(item.relativePath)
              }}
              title={isFiltered
                ? (isZh ? '取消按此文件筛选历史版本' : 'Clear timeline filter for this file')
                : (isZh ? `仅在右侧时间线显示「${item.relativePath}」的历史版本` : `Filter timeline to "${item.relativePath}"`)}
              aria-label={isFiltered
                ? (isZh ? '取消按此文件筛选' : 'Clear file filter')
                : (isZh ? '按此文件筛选历史' : 'Filter history by file')}
            >
              <Filter size={11} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
