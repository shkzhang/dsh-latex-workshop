/**
 * Overleaf-Inspired 3-Column LaTeX Version History & Diff Viewer:
 * - Left: Modified files list with green `Edited` badge for the active revision
 * - Center: Full-document / context inline diff with character-level highlights,
 *   per-revision (`vs Previous`) or `vs Current` toggle, and floating `↓ N more updates` hunk jumper
 * - Right: Day-grouped timeline with `All history` / `Labels` tabs, author markers,
 *   inline `Label this version` promotion, and one-click safe restore
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookmarkPlus,
  FileDiff,
  FileText,
  HardDrive,
  RotateCcw,
  Tag,
  Trash2,
  X,
} from 'lucide-react'
import type {
  DiffLine,
  HistorySource,
  LatexHistoryDiff,
  LatexHistoryEntry,
  LatexHistoryStorageStats,
} from '../../shared/types.js'
import { latexApi } from '../api.js'
import type { PluginLang } from '../i18n.js'

export interface HistoryDiffModalProps {
  workspace: string
  activeFile: string | null
  lang: PluginLang
  onClose: () => void
  onRestored: (filePath: string) => void
  onOpenInlineDiff?: (entry: LatexHistoryEntry) => void
}

type TimelineTab = 'all' | 'labels'
type DiffCompareMode = 'prev' | 'current'

interface InlineHighlightRange {
  prefix: string
  changed: string
  suffix: string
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
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function HistoryDiffModal({
  workspace,
  activeFile,
  lang,
  onClose,
  onRestored,
  onOpenInlineDiff,
}: HistoryDiffModalProps) {
  const isZh = lang === 'zh'
  const [entries, setEntries] = useState<LatexHistoryEntry[]>([])
  const [stats, setStats] = useState<LatexHistoryStorageStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [timelineTab, setTimelineTab] = useState<TimelineTab>('all')
  const [fileFilter, setFileFilter] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [compareMode, setCompareMode] = useState<DiffCompareMode>('prev')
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

  const loadList = async (keepSelected?: string | null): Promise<void> => {
    setLoading(true)
    try {
      const res = await latexApi.historyList(workspace)
      setEntries(res.entries)
      if (res.stats) setStats(res.stats)
      const preferred = keepSelected && res.entries.some(e => e.id === keepSelected)
        ? keepSelected
        : (activeFile ? res.entries.find(e => e.file === activeFile)?.id : undefined) ?? res.entries[0]?.id ?? null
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

  // Find immediate older revision of the same file for Overleaf-style "what changed in THIS revision" diff
  const previousSameFileEntry = useMemo(() => {
    if (!selectedEntry) return null
    const idx = entries.findIndex(e => e.id === selectedEntry.id)
    if (idx < 0) return null
    for (let i = idx + 1; i < entries.length; i++) {
      if (entries[i]!.file === selectedEntry.file) return entries[i]!
    }
    return null
  }, [entries, selectedEntry])

  useEffect(() => {
    if (!selectedEntry) {
      setDiff(null)
      return
    }
    setDiffLoading(true)
    setActiveHunkIdx(0)
    const req = compareMode === 'prev' && previousSameFileEntry
      ? latexApi.historyDiff(workspace, previousSameFileEntry.id, selectedEntry.id)
      : latexApi.historyDiff(workspace, selectedEntry.id, 'current')

    void req
      .then(res => setDiff(res))
      .catch(err => setMsg(err instanceof Error ? err.message : String(err)))
      .finally(() => setDiffLoading(false))
  }, [workspace, selectedEntry?.id, previousSameFileEntry?.id, compareMode])

  // Files that have history entries (sorted with currently selected entry's file first)
  const historyFiles = useMemo(() => {
    const map = new Map<string, { file: string; relativePath: string; count: number; latestId: string }>()
    for (const e of entries) {
      const existing = map.get(e.file)
      if (!existing) {
        map.set(e.file, { file: e.file, relativePath: e.relativePath, count: 1, latestId: e.id })
      } else {
        existing.count++
      }
    }
    return [...map.values()].sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  }, [entries])

  // Filtered entries for the right timeline rail
  const timelineEntries = useMemo(() => {
    return entries.filter(e => {
      if (fileFilter && e.file !== fileFilter) return false
      if (timelineTab === 'labels') {
        return e.source === 'checkpoint' || Boolean(e.label)
      }
      return true
    })
  }, [entries, fileFilter, timelineTab])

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
    if (!diff) return empty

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
    const targetFile = fileFilter ?? selectedEntry?.file ?? activeFile ?? undefined
    setBusy(true)
    setMsg(null)
    try {
      const res = await latexApi.historyCheckpoint(
        workspace,
        targetFile,
        checkpointLabel.trim() || (isZh ? '手动命名标签' : 'Manual Label'),
      )
      setCheckpointLabel('')
      await loadList(res.entry.id)
      setMsg(isZh ? `已创建命名标签「${res.entry.label}」` : `Created label "${res.entry.label}"`)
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

  const handleRestore = async (): Promise<void> => {
    if (!selectedEntry) return
    setBusy(true)
    setMsg(null)
    try {
      const res = await latexApi.historyRestore(workspace, selectedEntry.id)
      onRestored(res.path)
      setMsg(isZh ? '已恢复此版本（恢复前已自动备份当前文件）' : 'Restored (previous version backed up)')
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
              {isZh ? '论文版本历史与差异审阅' : 'Paper Version History'}
            </strong>
            {stats ? (
              <span
                className="dsh-lw-badge"
                title={isZh
                  ? `总快照 ${stats.totalEntries} 条（自动 ${stats.autoEntries} / 命名标签 ${stats.checkpointEntries}），已 gzip 去重压缩，上限 ${formatBytes(stats.maxDiskBytes)}`
                  : `${stats.totalEntries} snapshots (${stats.autoEntries} auto / ${stats.checkpointEntries} labels), gzip deduplicated`}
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
                className={`dsh-lw-view-pill ${compareMode === 'prev' ? 'active' : ''}`}
                onClick={() => setCompareMode('prev')}
                title={isZh ? '查看该历史版本相对于上一版所做的精确改动（Overleaf 模式）' : 'Show exact changes introduced by this revision'}
              >
                {isZh ? '本次变更' : 'This Revision'}
              </button>
              <button
                type="button"
                className={`dsh-lw-view-pill ${compareMode === 'current' ? 'active' : ''}`}
                onClick={() => setCompareMode('current')}
                title={isZh ? '将该历史版本与当前工作区文件进行对比' : 'Compare selected version against current file'}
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

        {/* 3-Column Overleaf Grid: Files | Full Diff | Timeline */}
        <div className="dsh-lw-ov-history-grid">
          {/* Left Column: Modified Files */}
          <div className="dsh-lw-ov-files-col">
            <div className="dsh-lw-ov-col-head">
              <span>{isZh ? '历史文件' : 'Files'}</span>
              {fileFilter ? (
                <button
                  type="button"
                  className="dsh-lw-btn subtle"
                  style={{ height: 20, padding: '0 6px', fontSize: 10.5 }}
                  onClick={() => setFileFilter(null)}
                  title={isZh ? '显示全部文件的历史记录' : 'Show history for all files'}
                >
                  {isZh ? '全部' : 'All'}
                </button>
              ) : (
                <span style={{ fontSize: 10.5, opacity: 0.7 }}>{historyFiles.length}</span>
              )}
            </div>
            <div className="dsh-lw-ov-files-list">
              {historyFiles.length === 0 ? (
                <div className="dsh-lw-history-empty" style={{ padding: '16px 8px' }}>
                  {isZh ? '暂无记录' : 'No files'}
                </div>
              ) : (
                historyFiles.map(f => {
                  const isCurrentRevFile = selectedEntry?.file === f.file
                  const isFiltered = fileFilter === f.file
                  return (
                    <button
                      key={f.file}
                      type="button"
                      className={`dsh-lw-ov-file-row ${isCurrentRevFile ? 'active' : ''}`}
                      onClick={() => {
                        setFileFilter(prev => (prev === f.file ? null : f.file))
                        setSelectedId(f.latestId)
                      }}
                      title={`${f.relativePath} (${f.count}${isZh ? ' 条历史' : ' revisions'})`}
                    >
                      <FileText size={13} style={{ flexShrink: 0, opacity: 0.75 }} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {f.relativePath}
                      </span>
                      {isCurrentRevFile ? (
                        <span className="dsh-lw-ov-edited-pill">{isZh ? '已修改' : 'Edited'}</span>
                      ) : (
                        <span style={{
                          marginLeft: 'auto',
                          fontSize: 10.5,
                          color: isFiltered ? 'var(--lw-accent)' : 'var(--lw-fg-tertiary)',
                          flexShrink: 0,
                        }}>
                          {f.count}
                        </span>
                      )}
                    </button>
                  )
                })
              )}
            </div>
          </div>

          {/* Center Column: Full Document Inline Diff */}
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
                    <span style={{ fontSize: 12, fontWeight: 600 }}>
                      {isZh ? '查看' : 'Viewing'} {formatDateTime(selectedEntry.timestamp, isZh)}
                    </span>
                    <span style={{ fontSize: 11.5, color: 'var(--lw-fg-secondary)' }}>
                      {compareMode === 'prev' && previousSameFileEntry
                        ? (isZh
                          ? `${hunkRowIndices.length} 处变更 · ${diff.relativePath}`
                          : `${hunkRowIndices.length} change${hunkRowIndices.length === 1 ? '' : 's'} in ${diff.relativePath}`)
                        : (isZh
                          ? `对比当前 · ${diff.relativePath}`
                          : `vs Current · ${diff.relativePath}`)}
                    </span>
                    <span style={{ fontSize: 11.5, fontFamily: 'ui-monospace, monospace' }}>
                      <span style={{ color: '#16a34a', fontWeight: 600 }}>+{diff.added}</span>
                      {' / '}
                      <span style={{ color: '#ef4444', fontWeight: 600 }}>-{diff.removed}</span>
                    </span>
                  </div>

                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <button
                      type="button"
                      className={`dsh-lw-notes-pill ${contextOnly ? 'active' : ''}`}
                      onClick={() => setContextOnly(v => !v)}
                      title={isZh ? '切换仅显示变更上下文或完整文档视图' : 'Toggle context-only vs full document view'}
                    >
                      {contextOnly ? (isZh ? '仅变更区' : 'Changes Only') : (isZh ? '完整文档' : 'Full Doc')}
                    </button>
                    {onOpenInlineDiff ? (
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
                        <span>{isZh ? '源内按块对比' : 'In-Source Diff'}</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="dsh-lw-btn primary"
                      style={{ height: 24, fontSize: 11.5 }}
                      disabled={busy}
                      onClick={() => { void handleRestore() }}
                      title={isZh ? '将文件恢复到此历史版本（会自动备份当前内容）' : 'Restore file to this version (auto-backups current)'}
                    >
                      <RotateCcw size={12} />
                      <span>{isZh ? '恢复此版本' : 'Restore'}</span>
                    </button>
                  </div>
                </div>

                <div ref={diffScrollRef} className="dsh-lw-diff-view">
                  {diffLoading ? (
                    <div className="dsh-lw-history-empty">{isZh ? '正在计算 Diff…' : 'Computing diff…'}</div>
                  ) : diff.added === 0 && diff.removed === 0 ? (
                    <div className="dsh-lw-history-empty">
                      {compareMode === 'prev' && !previousSameFileEntry
                        ? (isZh ? '该条目为最早基线版本，且与当前文件内容一致。' : 'Earliest baseline revision — identical to current file.')
                        : (isZh ? '该版本与对比目标内容完全一致。' : 'No differences detected.')}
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
                {hunkRowIndices.length > 0 && !diffLoading ? (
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
                title={isZh ? '查看所有自动与手动历史版本' : 'View all revisions'}
              >
                {isZh ? '全部历史' : 'All history'}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={timelineTab === 'labels'}
                className={timelineTab === 'labels' ? 'active' : ''}
                onClick={() => setTimelineTab('labels')}
                title={isZh ? '仅查看已命名的里程碑标签（永久保留，不随自动清理删除）' : 'View named milestone labels'}
              >
                {isZh ? '已命名标签' : 'Labels'}
              </button>
            </div>

            <div className="dsh-lw-ov-timeline-list">
              {loading ? (
                <div className="dsh-lw-history-empty">{isZh ? '正在加载历史…' : 'Loading history…'}</div>
              ) : groupedTimeline.length === 0 ? (
                <div className="dsh-lw-history-empty">
                  {timelineTab === 'labels'
                    ? (isZh ? '尚无命名标签。可在下方创建新标签，或点击任意版本旁的标签图标命名。' : 'No labels yet. Create one below or tag any revision.')
                    : (isZh ? '暂无历史快照。编辑达到阈值、新增章节、AI 修改或手动打标签时会自动生成版本。' : 'No snapshots yet.')}
                </div>
              ) : (
                groupedTimeline.map(group => (
                  <div key={group.day}>
                    <div className="dsh-lw-ov-day-hdr">{group.day}</div>
                    {group.items.map(entry => {
                      const isSel = entry.id === selectedId
                      const author = authorInfo(entry.source, isZh)
                      const isEditing = editingLabelId === entry.id
                      return (
                        <div
                          key={entry.id}
                          role="button"
                          tabIndex={0}
                          className={`dsh-lw-ov-rev-card ${isSel ? 'active' : ''}`}
                          onClick={() => setSelectedId(entry.id)}
                          onKeyDown={ev => {
                            if (ev.key === 'Enter' || ev.key === ' ') {
                              ev.preventDefault()
                              setSelectedId(entry.id)
                            }
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                            <strong style={{ fontSize: 12 }}>{formatDateTime(entry.timestamp, isZh)}</strong>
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
                          </div>
                          <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 6,
                            fontSize: 11,
                            color: 'var(--lw-fg-tertiary)',
                          }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {entry.relativePath}
                            </span>
                            <span style={{ flexShrink: 0, fontFamily: 'ui-monospace, monospace' }}>
                              <span style={{ color: '#16a34a' }}>+{entry.added}</span>
                              {' / '}
                              <span style={{ color: '#ef4444' }}>-{entry.removed}</span>
                            </span>
                          </div>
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

            {/* Bottom Quick Named Checkpoint Input */}
            <div className="dsh-lw-ov-label-row">
              <input
                className="dsh-lw-input"
                style={{ height: 26, fontSize: 11.5, flex: 1 }}
                placeholder={isZh ? '为当前文件创建命名标签…' : 'Create named label…'}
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
                title={isZh ? '为当前文件保存一个永久受保护的命名里程碑标签' : 'Save a protected named milestone label'}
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
