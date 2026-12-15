/**
 * Ultra-Compact DSH-Native Dual-Surface LaTeX Workbench:
 * - Single unified 36px header bar merging file tabs, root selector, animated split Compile button,
 *   3-pane view toggles [LaTeX | HTML | PDF], History & Diff, Translate, and Theme
 * - Full multi-pane drag resize between every adjacent visible viewport
 * - Zero-arrow minimalist ScopedDirectoryTree strictly inside paperDir
 * - Floating AI Dock Orb showing live DSH Agent progress & toggling overlay composer (zero double scrollbars)
 * - Selection-to-DSH-Composer quoting from LaTeX, HTML, and PDF views
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  AlertCircle,
  BookOpen,
  Bot,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  Copy,
  Crosshair,
  ExternalLink,
  Eye,
  FileCode2,
  FilePlus,
  FileText,
  FolderOpen,
  FolderPlus,
  GitCompareArrows,
  GripHorizontal,
  History,
  ImagePlus,
  Languages,
  ListTodo,
  Loader2,
  Lock,
  Maximize2,
  MessageSquare,
  MessageSquarePlus,
  MessageSquareQuote,
  MessagesSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  Play,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Square,
  StickyNote,
  Sun,
  SunMoon,
  Trash2,
  Unlock,
  Upload,
  User,
  Wand2,
  X,
} from 'lucide-react'
import type {
  HostThemeSnapshot,
  HtmlSyncAnchor,
  HtmlSyncTarget,
  LatexAnnotation,
  OutlineNode,
  PreviewTheme,
  ProjectFileEntry,
  SideChatProviderId,
  SyncTexBox,
  TodoCommentItem,
} from '../../shared/types.js'
import { extractSourceSyncTarget, locateHtmlAnchorInFiles } from '../../shared/html-sync.js'
import { protectLatexForTranslation, restoreLatexAfterTranslation } from '../../shared/latex-rich-text.js'
import { API_ROUTES, isImagePreviewPath, isMediaVisiblePath, isPdfPath } from '../../shared/routes.js'
import {
  detectHostDarkTheme,
  getWorkspaceStore,
  latexApi,
  resolvePreviewTheme,
  subscribeHostDarkTheme,
  type ActivityTabKey,
  type BottomToolTabKey,
  type DrawerTabKey,
  type PaneKey,
} from '../api.js'
import { attachHeaderDeadSpaceReclaim } from '../header-reclaim.js'
import { attachTooltipDelegation } from '../tooltip-manager.js'
import { LatexCodeEditor, type TranslatedSourceHighlight } from '../editor/LatexCodeEditor.js'
import { tText, type PluginLang } from '../i18n.js'
import { HtmlPreviewPane, type HtmlAnnotateRequest } from '../preview/HtmlPreviewPane.js'
import { PdfPreviewPane, type PdfAnnotateRequest, type PdfTranslateRequest } from '../preview/PdfPreviewPane.js'
import type { LatexQuotePayload } from '../quote-bridge.js'
import { ContextMenu, type ContextMenuEntry } from './ContextMenu.js'
import { DshFileTypeIcon, DshFolderIcon } from './DshFileIcons.js'
import { HistoryDiffModal } from './HistoryDiffModal.js'
import { InlineSourceDiffView } from './InlineSourceDiffView.js'
import { LatexTranslationContent } from './LatexTranslationRenderer.js'
import {
  ProjectSearchPanel,
  applyReplaceAllToContent,
  applyReplaceSingleToContent,
  type ReplaceRequestOptions,
  type SingleMatchTarget,
} from './ProjectSearchPanel.js'
import { SymbolTikzPanel } from './SymbolTikzPanel.js'
import { TodoPanel, fetchWorkspaceTodos } from './TodoPanel.js'

export interface AiWorkStatus {
  running: boolean
  pendingCount: number
  elapsedSec: number
  justFinished: boolean
  lastError: string | null
}

export interface LatexWorkbenchProps {
  workspace: string | undefined
  sessionId?: string
  surface: 'sidebar' | 'tab' | 'standalone'
  visible?: boolean
  lang: PluginLang
  initialFile?: string
  aiStatus?: AiWorkStatus
  availableSideChats?: SideChatProviderId[]
  onFocusComposer?: () => void
  onQuoteToComposer?: (quote: LatexQuotePayload) => boolean
  onQuoteToSideChat?: (quote: LatexQuotePayload, provider?: SideChatProviderId) => boolean
  onOpenExternalFile?: (filePath: string, line?: number) => void
  onOpenFullTab?: () => void
}

type ActivityTab = ActivityTabKey
type BottomToolTab = BottomToolTabKey
type DrawerTab = DrawerTabKey

interface DirTreeNode {
  name: string
  path: string
  type: 'dir' | 'file'
  file?: ProjectFileEntry
  children: DirTreeNode[]
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

const INTERNAL_TREE_DRAG_MIME = 'application/x-dsh-lw-tree-path'

function buildScopedFileTree(files: ProjectFileEntry[], dirs: string[] = []): DirTreeNode[] {
  const rootChildren: DirTreeNode[] = []
  const dirMap = new Map<string, DirTreeNode>()

  const getOrCreateDir = (relDir: string): DirTreeNode => {
    const existing = dirMap.get(relDir)
    if (existing) return existing
    const parts = relDir.split('/')
    const name = parts[parts.length - 1]!
    const node: DirTreeNode = { name, path: relDir, type: 'dir', children: [] }
    dirMap.set(relDir, node)
    if (parts.length === 1) {
      rootChildren.push(node)
    } else {
      const parent = getOrCreateDir(parts.slice(0, -1).join('/'))
      parent.children.push(node)
    }
    return node
  }

  for (const d of dirs) {
    const clean = d.replace(/^\/+|\/+$/g, '')
    if (clean) getOrCreateDir(clean)
  }

  for (const f of files) {
    const parts = f.relativePath.split('/').filter(Boolean)
    const fileNode: DirTreeNode = {
      name: f.name,
      path: f.path,
      type: 'file',
      file: f,
      children: [],
    }
    if (parts.length <= 1) {
      rootChildren.push(fileNode)
    } else {
      const parent = getOrCreateDir(parts.slice(0, -1).join('/'))
      parent.children.push(fileNode)
    }
  }

  const sortNodes = (list: DirTreeNode[]): void => {
    list.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
      return byName.compare(a.name, b.name)
    })
    for (const item of list) {
      if (item.children.length > 0) sortNodes(item.children)
    }
  }
  sortNodes(rootChildren)
  return rootChildren
}

function formatElapsed(sec: number): string {
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function LatexWorkbench({
  workspace,
  sessionId,
  surface,
  visible = true,
  lang,
  initialFile,
  aiStatus,
  availableSideChats = [],
  onFocusComposer,
  onQuoteToComposer,
  onQuoteToSideChat,
  onOpenExternalFile,
  onOpenFullTab,
}: LatexWorkbenchProps) {
  const isZh = lang === 'zh'
  const [hostDark, setHostDark] = useState<boolean>(() => detectHostDarkTheme())
  const [pendingSideChatQuote, setPendingSideChatQuote] = useState<LatexQuotePayload | null>(null)
  const [rememberSideChatChoice, setRememberSideChatChoice] = useState(false)
  const [resizingRailSplit, setResizingRailSplit] = useState(false)
  const [todoItems, setTodoItems] = useState<TodoCommentItem[]>([])
  const [todoLoading, setTodoLoading] = useState(false)
  const [buildMenuOpen, setBuildMenuOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyInitialFile, setHistoryInitialFile] = useState<string | null>(null)
  const [noteFilter, setNoteFilter] = useState<'open' | 'resolved' | 'all'>('open')
  const [noteDraft, setNoteDraft] = useState<{
    file: string
    startLine: number
    endLine: number
    anchorText: string
    sourceView: 'latex' | 'pdf' | 'html'
    page?: number
    body: string
  } | null>(null)
const TRANSLATE_CARD_POS_STORAGE_KEY = 'dsh-latex-workshop:translate-card-pos:v1'

interface TranslateCardPos {
  left: number
  top: number
}

function clampTranslateCardPos(pos: TranslateCardPos, cardWidth = 520, cardHeight = 200): TranslateCardPos {
  if (typeof window === 'undefined') return pos
  const maxLeft = Math.max(8, window.innerWidth - Math.min(cardWidth, window.innerWidth - 16) - 8)
  const maxTop = Math.max(8, window.innerHeight - Math.min(cardHeight, 120) - 8)
  return {
    left: Math.round(Math.max(8, Math.min(maxLeft, pos.left))),
    top: Math.round(Math.max(8, Math.min(maxTop, pos.top))),
  }
}

function loadTranslateCardPos(): TranslateCardPos | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(TRANSLATE_CARD_POS_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<TranslateCardPos>
    if (typeof parsed.left === 'number' && Number.isFinite(parsed.left) && typeof parsed.top === 'number' && Number.isFinite(parsed.top)) {
      return clampTranslateCardPos({ left: parsed.left, top: parsed.top })
    }
  } catch { /* ignore storage errors */ }
  return null
}

function saveTranslateCardPos(pos: TranslateCardPos | null): void {
  if (typeof localStorage === 'undefined') return
  try {
    if (!pos) localStorage.removeItem(TRANSLATE_CARD_POS_STORAGE_KEY)
    else localStorage.setItem(TRANSLATE_CARD_POS_STORAGE_KEY, JSON.stringify(pos))
  } catch { /* ignore storage errors */ }
}

  const [translateCard, setTranslateCard] = useState<{
    loading: boolean
    streaming?: boolean
    sourceLabel: string
    sourceView?: 'latex' | 'pdf' | 'html'
    sourceFile?: string
    startLine?: number
    endLine?: number
    engine?: string
    fallback?: boolean
    text?: string
    showRaw?: boolean
    error?: string
  } | null>(null)
  const [translateCardPinned, setTranslateCardPinned] = useState(false)
  const [translateCardPos, setTranslateCardPos] = useState<TranslateCardPos | null>(() => loadTranslateCardPos())
  const [translateCardDragging, setTranslateCardDragging] = useState(false)
  const translateCardRef = useRef<HTMLDivElement | null>(null)
  const translateAbortRef = useRef<AbortController | null>(null)
  const translateSeqRef = useRef(0)
  const [latexTranslateHighlight, setLatexTranslateHighlight] = useState<(TranslatedSourceHighlight & { file: string }) | null>(null)
  const [pdfTranslateHighlight, setPdfTranslateHighlight] = useState<{ page: number; boxes?: SyncTexBox[]; seq: number } | null>(null)
  const [clearPdfHighlightSeq, setClearPdfHighlightSeq] = useState(0)
  const [clearHtmlHighlightSeq, setClearHtmlHighlightSeq] = useState(0)
  const [insertSnippet, setInsertSnippet] = useState<{ text: string; seq: number } | null>(null)
  const [mediaPreview, setMediaPreview] = useState<ProjectFileEntry | null>(null)
  const [scrollHeading, setScrollHeading] = useState<{ title: string; seq: number } | null>(null)
  const [htmlSyncTarget, setHtmlSyncTarget] = useState<(HtmlSyncTarget & { seq: number }) | null>(null)
  const [focusedNoteId, setFocusedNoteId] = useState<string | null>(null)
  const [focusedNoteSeq, setFocusedNoteSeq] = useState(0)
  const [resizingIdx, setResizingIdx] = useState<number | null>(null)
  const [resizingRail, setResizingRail] = useState(false)
  const [treeCtxMenu, setTreeCtxMenu] = useState<{ x: number; y: number; node: DirTreeNode | null } | null>(null)
  const [dropTargetDir, setDropTargetDir] = useState<string | null>(null)
  const [createDraft, setCreateDraft] = useState<{ kind: 'file' | 'dir'; dir: string; name: string } | null>(null)
  const [renameDraft, setRenameDraft] = useState<{ absPath: string; relPath: string; kind: 'file' | 'dir'; name: string } | null>(null)
  const [selectedTreeNode, setSelectedTreeNode] = useState<{ absPath: string; relPath: string; name: string; kind: 'file' | 'dir' } | null>(null)
  const [treeClipboard, setTreeClipboard] = useState<{ absPath: string; relPath: string; name: string; kind: 'file' | 'dir' } | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ absPath: string; relPath: string; name: string; kind: 'file' | 'dir' } | null>(null)
  const [internalDragTargetDir, setInternalDragTargetDir] = useState<string | null>(null)
  const internalDragRef = useRef<{ absPath: string; relPath: string; kind: 'file' | 'dir' } | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const railRef = useRef<HTMLElement | null>(null)
  const treeDropRef = useRef<HTMLDivElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const uploadTargetDirRef = useRef<string>('')
  const panesRef = useRef<HTMLDivElement | null>(null)
  const buildMenuRef = useRef<HTMLDivElement | null>(null)
  const noteCardRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const htmlSyncSeqRef = useRef(0)

  const store = workspace ? getWorkspaceStore(workspace) : null
  const state = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : getNullState,
  )

  const railOpen = state?.railOpen ?? (surface !== 'sidebar')
  const activityTab: ActivityTab = state?.activityTab ?? 'files'
  const bottomToolTab: BottomToolTab = state?.bottomToolTab ?? 'outline'
  const railWidth = state?.railWidth ?? 236
  const railSplitRatio = state?.railSplitRatio ?? 0.54
  const expandedDirs = state?.expandedDirs ?? {}
  const selectedRecipe = state?.selectedRecipe ?? ''
  const drawerOpen = state?.drawerOpen ?? false
  const drawerTab: DrawerTab = state?.drawerTab ?? 'diagnostics'

  const setActivityTab = useCallback((tab: ActivityTab) => { store?.setActivityTab(tab) }, [store])
  const setBottomToolTab = useCallback((tab: BottomToolTab) => { store?.setBottomToolTab(tab) }, [store])
  const setRailWidth = useCallback((w: number) => { store?.setRailWidth(w) }, [store])
  const setRailSplitRatio = useCallback((r: number) => { store?.setRailSplitRatio(r) }, [store])
  const setExpandedDirs = useCallback(
    (updater: Record<string, boolean> | ((prev: Record<string, boolean>) => Record<string, boolean>)) => {
      store?.setExpandedDirs(updater)
    },
    [store],
  )
  const setSelectedRecipe = useCallback((recipe: string) => { store?.setSelectedRecipe(recipe) }, [store])
  const setDrawerOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    if (!store) return
    const val = typeof next === 'function' ? next(store.getSnapshot().drawerOpen) : next
    store.setDrawerState({ open: val })
  }, [store])
  const setDrawerTab = useCallback((tab: DrawerTab) => { store?.setDrawerState({ tab }) }, [store])

  const hasWorkbenchRoot = Boolean(workspace && state)
  useEffect(() => {
    if (surface !== 'tab' || !hasWorkbenchRoot || !rootRef.current) return
    return attachHeaderDeadSpaceReclaim(rootRef.current)
  }, [surface, hasWorkbenchRoot])

  useEffect(() => {
    if (!hasWorkbenchRoot || !rootRef.current) return
    return attachTooltipDelegation(rootRef.current)
  }, [hasWorkbenchRoot])

  // Upload FileList (from <input type="file"> or drag-and-drop) into target directory inside paperDir
  const uploadFileListToDir = useCallback(async (fileList: FileList | File[], targetRelDir: string) => {
    if (!workspace || !store) return
    const filesArr = Array.from(fileList)
    if (filesArr.length === 0) return
    try {
      const encoded = await Promise.all(filesArr.map(async f => {
        const buf = await f.arrayBuffer()
        const bytes = new Uint8Array(buf)
        let bin = ''
        const chunk = 0x8000
        for (let i = 0; i < bytes.length; i += chunk) {
          bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
        }
        return {
          name: f.name,
          contentBase64: btoa(bin),
          overwrite: false,
        }
      }))
      const res = await latexApi.uploadFiles(workspace, targetRelDir || undefined, encoded)
      if (res.snapshot) {
        store.applySnapshot(res.snapshot)
      }
      if (targetRelDir) {
        store.setExpandedDirs(prev => ({ ...prev, [targetRelDir]: true }))
      }
      const destLabel = targetRelDir || (isZh ? '论文根目录' : 'paper root')
      store.showToast(
        isZh
          ? `已添加 ${res.uploaded.length} 个文件到 ${destLabel}`
          : `Added ${res.uploaded.length} file(s) to ${destLabel}`,
        2400,
      )
    } catch (err) {
      store.showToast(err instanceof Error ? err.message : String(err), 3500)
    }
  }, [workspace, store, isZh])

  const openFilePickerForDir = useCallback((targetRelDir = '') => {
    uploadTargetDirRef.current = targetRelDir
    const input = fileInputRef.current
    if (!input) return
    input.value = ''
    input.click()
  }, [])

  const submitCreateDraft = useCallback(async () => {
    if (!workspace || !store || !createDraft || !createDraft.name.trim()) {
      setCreateDraft(null)
      return
    }
    try {
      const res = await latexApi.createProjectEntry(
        workspace,
        createDraft.dir || undefined,
        createDraft.name.trim(),
        createDraft.kind,
        '',
      )
      if (res.snapshot) store.applySnapshot(res.snapshot)
      if (createDraft.dir) {
        store.setExpandedDirs(prev => ({ ...prev, [createDraft.dir]: true }))
      }
      if (res.created.kind === 'dir') {
        store.setExpandedDirs(prev => ({ ...prev, [res.created.relativePath]: true }))
        store.showToast(isZh ? `已创建文件夹 ${res.created.relativePath}` : `Created folder ${res.created.relativePath}`, 2000)
      } else {
        void store.openFile(res.created.path)
        store.showToast(isZh ? `已新建文件 ${res.created.relativePath}` : `Created file ${res.created.relativePath}`, 2000)
      }
      setCreateDraft(null)
    } catch (err) {
      store.showToast(err instanceof Error ? err.message : String(err), 3200)
    }
  }, [workspace, store, createDraft, isZh])

  const resolveAbsForNode = useCallback((node: DirTreeNode): string => {
    if (node.type === 'file' && node.file) return node.file.path
    const paperDir = state?.snapshot?.paperDir || workspace || ''
    return `${paperDir.replace(/\/+$/, '')}/${node.path.replace(/^\/+/, '')}`
  }, [state?.snapshot?.paperDir, workspace])

  const commitRenameDraft = useCallback(async () => {
    if (!workspace || !store || !renameDraft) return
    const nextName = renameDraft.name.trim()
    const origName = renameDraft.relPath.split('/').pop() ?? ''
    if (!nextName || nextName === origName) {
      setRenameDraft(null)
      return
    }
    try {
      const res = await latexApi.renameProjectEntry(workspace, renameDraft.absPath, nextName)
      store.remapOpenPath(res.renamed.oldPath, res.renamed.newPath)
      if (res.snapshot) store.applySnapshot(res.snapshot)
      store.showToast(isZh ? `已重命名为 ${nextName}` : `Renamed to ${nextName}`, 2000)
      setRenameDraft(null)
    } catch (err) {
      store.showToast(err instanceof Error ? err.message : String(err), 3200)
    }
  }, [workspace, store, renameDraft, isZh])

  const performTreeMove = useCallback(async (sourceAbsPath: string, targetRelDir: string) => {
    if (!workspace || !store) return
    try {
      const res = await latexApi.moveProjectEntry(workspace, sourceAbsPath, targetRelDir || undefined)
      if (res.moved.oldPath !== res.moved.newPath) {
        store.remapOpenPath(res.moved.oldPath, res.moved.newPath)
        if (targetRelDir) {
          store.setExpandedDirs(prev => ({ ...prev, [targetRelDir]: true }))
        }
        store.showToast(isZh ? `已移动到 ${res.moved.relativePath}` : `Moved to ${res.moved.relativePath}`, 2000)
      }
      if (res.snapshot) store.applySnapshot(res.snapshot)
    } catch (err) {
      store.showToast(err instanceof Error ? err.message : String(err), 3200)
    }
  }, [workspace, store, isZh])

  const performTreePaste = useCallback(async (targetRelDir: string) => {
    if (!workspace || !store || !treeClipboard) return
    try {
      const res = await latexApi.copyProjectEntry(workspace, treeClipboard.absPath, targetRelDir || undefined)
      if (res.snapshot) store.applySnapshot(res.snapshot)
      if (targetRelDir) {
        store.setExpandedDirs(prev => ({ ...prev, [targetRelDir]: true }))
      }
      store.showToast(isZh ? `已粘贴为 ${res.copied.relativePath}` : `Pasted as ${res.copied.relativePath}`, 2000)
    } catch (err) {
      store.showToast(err instanceof Error ? err.message : String(err), 3200)
    }
  }, [workspace, store, treeClipboard, isZh])

  const confirmDeleteEntry = useCallback(async () => {
    if (!workspace || !store || !deleteConfirm) return
    try {
      const res = await latexApi.deleteProjectEntry(workspace, deleteConfirm.absPath)
      store.removeOpenPath(res.deleted.deletedPath)
      if (res.snapshot) store.applySnapshot(res.snapshot)
      if (selectedTreeNode?.absPath === deleteConfirm.absPath) setSelectedTreeNode(null)
      if (treeClipboard?.absPath === deleteConfirm.absPath) setTreeClipboard(null)
      store.showToast(isZh ? `已删除 ${deleteConfirm.relPath}` : `Deleted ${deleteConfirm.relPath}`, 2000)
      setDeleteConfirm(null)
    } catch (err) {
      store.showToast(err instanceof Error ? err.message : String(err), 3200)
    }
  }, [workspace, store, deleteConfirm, selectedTreeNode, treeClipboard, isZh])

  const closeTranslateCard = useCallback((): void => {
    translateAbortRef.current?.abort()
    translateAbortRef.current = null
    setTranslateCard(null)
    setLatexTranslateHighlight(null)
    setPdfTranslateHighlight(null)
    setClearPdfHighlightSeq(n => n + 1)
    setClearHtmlHighlightSeq(n => n + 1)
  }, [])

  // Keep persisted floating translation card inside viewport on window resize
  useEffect(() => {
    if (!translateCardPos) return
    const onResize = (): void => {
      const rect = translateCardRef.current?.getBoundingClientRect()
      setTranslateCardPos(prev => (prev ? clampTranslateCardPos(prev, rect?.width ?? 520, rect?.height ?? 200) : null))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [Boolean(translateCardPos)])

  // Abort any in-flight translation stream on unmount
  useEffect(() => () => {
    translateAbortRef.current?.abort()
    translateAbortRef.current = null
  }, [])

  // Auto-close unpinned floating translation card when clicking anywhere outside
  useEffect(() => {
    if (!translateCard || translateCardPinned || translateCardDragging) return
    const onDocDown = (ev: MouseEvent): void => {
      const target = ev.target
      if (target instanceof Node && translateCardRef.current?.contains(target)) return
      if (target instanceof Element && (target.closest('.dsh-lw-quote-bar') || target.closest('.dsh-lw-ctx-menu'))) return
      // In click-to-translate mode, clicking inside the LaTeX editor triggers a new block translation on mouseup
      if (state?.translationEnabled && target instanceof Element && target.closest('.cm-content')) return
      closeTranslateCard()
    }
    window.addEventListener('mousedown', onDocDown, true)
    return () => window.removeEventListener('mousedown', onDocDown, true)
  }, [translateCard, translateCardPinned, translateCardDragging, state?.translationEnabled, closeTranslateCard])

  const startTranslateCardDrag = (ev: React.MouseEvent<HTMLDivElement>): void => {
    if (ev.button !== 0) return
    if (ev.target instanceof Element && ev.target.closest('button')) return
    const cardEl = translateCardRef.current
    if (!cardEl) return
    ev.preventDefault()
    const rect = cardEl.getBoundingClientRect()
    const startX = ev.clientX
    const startY = ev.clientY
    const originLeft = rect.left
    const originTop = rect.top
    const cardW = rect.width
    const cardH = rect.height
    let latest = clampTranslateCardPos({ left: originLeft, top: originTop }, cardW, cardH)
    setTranslateCardPos(latest)
    setTranslateCardDragging(true)

    const onMove = (moveEv: MouseEvent): void => {
      latest = clampTranslateCardPos({
        left: originLeft + (moveEv.clientX - startX),
        top: originTop + (moveEv.clientY - startY),
      }, cardW, cardH)
      setTranslateCardPos(latest)
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      setTranslateCardDragging(false)
      saveTranslateCardPos(latest)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  // Capture-phase drag-and-drop interception for the Paper File Tree:
  // Bypasses DSH's document bubble-phase DropOverlay cleanly whenever files are dragged over our directory tree!
  useEffect(() => {
    if (!hasWorkbenchRoot || !railOpen || activityTab !== 'files') {
      setDropTargetDir(null)
      return
    }
    let suppressedDshOverlay = false

    const isFileDrag = (ev: DragEvent): boolean => {
      if (internalDragRef.current) return false
      const types = ev.dataTransfer ? Array.from(ev.dataTransfer.types) : []
      if (types.includes(INTERNAL_TREE_DRAG_MIME)) return false
      return types.includes('Files')
    }

    const resolveDropDirAtPoint = (ev: DragEvent): string | null => {
      const zone = treeDropRef.current
      if (!zone) return null
      const rect = zone.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return null
      const inside = ev.clientX >= rect.left && ev.clientX <= rect.right && ev.clientY >= rect.top && ev.clientY <= rect.bottom
      if (!inside) return null
      const hitEl = document.elementFromPoint(ev.clientX, ev.clientY)
      const dirEl = hitEl instanceof Element ? hitEl.closest<HTMLElement>('[data-lw-drop-dir]') : null
      if (dirEl && zone.contains(dirEl)) {
        return dirEl.dataset.lwDropDir ?? ''
      }
      return ''
    }

    const onCaptureDragEnterOrOver = (ev: DragEvent): void => {
      if (!isFileDrag(ev)) return
      const targetDir = resolveDropDirAtPoint(ev)
      if (targetDir === null) {
        if (suppressedDshOverlay) {
          suppressedDshOverlay = false
          setDropTargetDir(null)
        }
        return
      }
      ev.preventDefault()
      ev.stopImmediatePropagation()
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy'
      if (!suppressedDshOverlay) {
        suppressedDshOverlay = true
        // Dismiss DSH's fullscreen chat DropOverlay if the drag crossed the chat area first
        window.dispatchEvent(new Event('dragend'))
      }
      setDropTargetDir(prev => (prev === targetDir ? prev : targetDir))
    }

    const onCaptureDrop = (ev: DragEvent): void => {
      if (!isFileDrag(ev)) return
      const targetDir = resolveDropDirAtPoint(ev)
      if (targetDir === null) {
        setDropTargetDir(null)
        suppressedDshOverlay = false
        return
      }
      ev.preventDefault()
      ev.stopImmediatePropagation()
      suppressedDshOverlay = false
      setDropTargetDir(null)
      window.dispatchEvent(new Event('dragend'))
      const files = ev.dataTransfer?.files
      if (files && files.length > 0) {
        void uploadFileListToDir(files, targetDir)
      }
    }

    const onDragLeaveOrEnd = (ev: Event): void => {
      if (ev instanceof DragEvent) {
        const leftViewport = ev.clientX <= 0 || ev.clientY <= 0
          || ev.clientX >= window.innerWidth || ev.clientY >= window.innerHeight
        if (!leftViewport && resolveDropDirAtPoint(ev) !== null) return
      }
      suppressedDshOverlay = false
      setDropTargetDir(null)
    }

    window.addEventListener('dragenter', onCaptureDragEnterOrOver, true)
    window.addEventListener('dragover', onCaptureDragEnterOrOver, true)
    window.addEventListener('drop', onCaptureDrop, true)
    window.addEventListener('dragleave', onDragLeaveOrEnd, true)
    window.addEventListener('dragend', onDragLeaveOrEnd, false)
    return () => {
      window.removeEventListener('dragenter', onCaptureDragEnterOrOver, true)
      window.removeEventListener('dragover', onCaptureDragEnterOrOver, true)
      window.removeEventListener('drop', onCaptureDrop, true)
      window.removeEventListener('dragleave', onDragLeaveOrEnd, true)
      window.removeEventListener('dragend', onDragLeaveOrEnd, false)
    }
  }, [hasWorkbenchRoot, railOpen, activityTab, uploadFileListToDir])

  useEffect(() => {
    if (store && initialFile) {
      void store.openFile(initialFile)
    }
  }, [store, initialFile])

  useEffect(() => {
    if (!buildMenuOpen) return
    const onDocDown = (ev: MouseEvent): void => {
      if (buildMenuRef.current && !buildMenuRef.current.contains(ev.target as Node)) {
        setBuildMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onDocDown)
    return () => window.removeEventListener('mousedown', onDocDown)
  }, [buildMenuOpen])

  const fileTree = useMemo(
    () => buildScopedFileTree(state?.snapshot?.files ?? [], state?.snapshot?.dirs ?? []),
    [state?.snapshot?.files, state?.snapshot?.dirs],
  )

  const syncHtmlFromSource = useCallback(async (file: string, line: number) => {
    if (!store || !workspace) return
    const cur = store.getSnapshot()
    if (!cur.visiblePanes.html) return
    let content = cur.buffers[file]?.content
    if (content === undefined) {
      try {
        const res = await latexApi.readFile(workspace, file)
        content = res.content
      } catch {
        content = ''
      }
    }
    const target = extractSourceSyncTarget(content, line, file, cur.snapshot?.outline ?? [])
    setHtmlSyncTarget({ ...target, seq: ++htmlSyncSeqRef.current })
  }, [store, workspace])

  const handleLatexSync = useCallback((file: string, line: number, column: number) => {
    if (!store) return
    const cur = store.getSnapshot()
    if (cur.visiblePanes.html) {
      void syncHtmlFromSource(file, line)
    }
    if (cur.visiblePanes.pdf) {
      void store.synctexForward(file, line, column)
    }
  }, [store, syncHtmlFromSource])

  const handleReverseSync = useCallback((file: string, line: number, column: number) => {
    if (!store) return
    const cur = store.getSnapshot()
    if (cur.visiblePanes.latex || (surface === 'sidebar' && cur.config['dsh.sidebar.openMode'] === 'native-tabs')) {
      void store.openFile(file, line, column)
    }
    if (surface === 'sidebar' && onOpenExternalFile && cur.config['dsh.sidebar.openMode'] === 'native-tabs') {
      onOpenExternalFile(file, line)
    }
    if (cur.visiblePanes.html) {
      void syncHtmlFromSource(file, line)
    }
  }, [store, surface, onOpenExternalFile, syncHtmlFromSource])

  const handleHtmlSync = useCallback(async (anchor: HtmlSyncAnchor) => {
    if (!store || !workspace) return
    const cur = store.getSnapshot()
    const bufferOverrides: Record<string, string> = {}
    for (const [fp, buf] of Object.entries(cur.buffers)) {
      if (buf && typeof buf.content === 'string') {
        bufferOverrides[fp] = buf.content
      }
    }

    let resolved: { file: string; line: number; column: number } | null = null
    try {
      const res = await latexApi.syncHtmlToSource(workspace, anchor, bufferOverrides)
      resolved = { file: res.file, line: res.line, column: res.column ?? 0 }
    } catch {
      // Fallback to client-side loaded buffers + outline matching
      const localFiles = Object.entries(bufferOverrides).map(([file, content]) => ({ file, content }))
      const localHit = locateHtmlAnchorInFiles(anchor, localFiles, cur.snapshot?.outline ?? [])
      if (localHit) {
        resolved = { file: localHit.file, line: localHit.line, column: localHit.column }
      }
    }

    if (!resolved) return
    if (cur.visiblePanes.latex) {
      void store.openFile(resolved.file, resolved.line, resolved.column)
    }
    if (surface === 'sidebar' && onOpenExternalFile && cur.config['dsh.sidebar.openMode'] === 'native-tabs') {
      onOpenExternalFile(resolved.file, resolved.line)
    }
    if (cur.visiblePanes.pdf) {
      void store.synctexForward(resolved.file, resolved.line, resolved.column)
    }
  }, [store, workspace, surface, onOpenExternalFile])

  const getBufferOverrides = useCallback((): Record<string, string> => {
    if (!store) return {}
    const cur = store.getSnapshot()
    const overrides: Record<string, string> = {}
    for (const [fp, buf] of Object.entries(cur.buffers)) {
      if (buf && typeof buf.content === 'string') {
        overrides[fp] = buf.content
      }
    }
    return overrides
  }, [store])

  const refreshTodos = useCallback(async () => {
    if (!workspace) return
    setTodoLoading(true)
    try {
      const items = await fetchWorkspaceTodos(workspace, getBufferOverrides())
      setTodoItems(items)
    } catch {
      // Ignore transient TODO scan failures.
    } finally {
      setTodoLoading(false)
    }
  }, [workspace, getBufferOverrides])

  useEffect(() => {
    if (!workspace) return
    void refreshTodos()
  }, [workspace, state?.snapshot?.files.length, refreshTodos])

  const setRailOpenPersisted = useCallback((next: boolean) => {
    store?.setRailOpen(next)
  }, [store])

  const selectActivityTab = useCallback((tab: ActivityTab) => {
    if (railOpen && activityTab === tab) {
      setRailOpenPersisted(false)
      return
    }
    setActivityTab(tab)
    setRailOpenPersisted(true)
    if (tab === 'todos') {
      void refreshTodos()
    }
  }, [railOpen, activityTab, setRailOpenPersisted, refreshTodos])

  useEffect(() => {
    if (!focusedNoteId || !railOpen || activityTab !== 'notes') return
    const raf = requestAnimationFrame(() => {
      const card = noteCardRefs.current.get(focusedNoteId)
      card?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
    return () => cancelAnimationFrame(raf)
  }, [focusedNoteId, focusedNoteSeq, railOpen, activityTab, noteFilter])

  const handleQuote = useCallback((quote: LatexQuotePayload) => {
    if (!store) return
    if (surface === 'tab') {
      store.setComposerVisible(true)
    }
    if (onQuoteToComposer) {
      onQuoteToComposer(quote)
      store.showToast(isZh ? '已引用到主对话输入框' : 'Inserted quote into main composer', 1800)
    } else {
      void navigator.clipboard?.writeText(quote.text).catch(() => {})
      store.showToast(isZh ? '已复制引用内容' : 'Copied quote', 1800)
    }
  }, [store, surface, onQuoteToComposer, isZh])

  const dispatchSideChatQuote = useCallback((quote: LatexQuotePayload, provider?: SideChatProviderId) => {
    if (!store) return
    if (onQuoteToSideChat) {
      onQuoteToSideChat(quote, provider)
      const label = provider === 'side-chat'
        ? (isZh ? '已引用到侧边对话 (Side Chat)' : 'Inserted quote into Side Chat')
        : provider === 'better-sidebar'
          ? (isZh ? '已引用到增强侧边栏聊天' : 'Inserted quote into Better Sidebar Chat')
          : (isZh ? '已引用到侧边聊天' : 'Inserted quote into side chat')
      store.showToast(label, 1900)
    } else {
      void navigator.clipboard?.writeText(quote.text).catch(() => {})
      store.showToast(isZh ? '已复制引用内容' : 'Copied quote', 1800)
    }
  }, [store, onQuoteToSideChat, isZh])

  const handleQuoteSideChat = useCallback((quote: LatexQuotePayload, explicitProvider?: SideChatProviderId) => {
    if (!store) return
    if (explicitProvider) {
      dispatchSideChatQuote(quote, explicitProvider)
      return
    }
    const hasSideChat = availableSideChats.includes('side-chat')
    const hasBetterSidebar = availableSideChats.includes('better-sidebar')
    if (hasSideChat && hasBetterSidebar) {
      const pref = store.getSnapshot().config['dsh.quote.sideChatTarget'] ?? 'ask'
      if (pref === 'side-chat' || pref === 'better-sidebar') {
        dispatchSideChatQuote(quote, pref)
        return
      }
      setRememberSideChatChoice(false)
      setPendingSideChatQuote(quote)
      return
    }
    if (hasSideChat) {
      dispatchSideChatQuote(quote, 'side-chat')
      return
    }
    if (hasBetterSidebar) {
      dispatchSideChatQuote(quote, 'better-sidebar')
      return
    }
    dispatchSideChatQuote(quote, undefined)
  }, [store, availableSideChats, dispatchSideChatQuote])

  const handlePickSideChatTarget = useCallback((provider: SideChatProviderId) => {
    const q = pendingSideChatQuote
    setPendingSideChatQuote(null)
    if (rememberSideChatChoice && store) {
      const curCfg = store.getSnapshot().config
      const nextCfg = { ...curCfg, 'dsh.quote.sideChatTarget': provider }
      store.applyConfigSnapshot(nextCfg)
      void latexApi.saveConfig({ 'dsh.quote.sideChatTarget': provider }, 'global').catch(() => {})
    }
    if (q) {
      dispatchSideChatQuote(q, provider)
    }
  }, [pendingSideChatQuote, rememberSideChatChoice, store, dispatchSideChatQuote])

  const startRailResize = (ev: React.MouseEvent): void => {
    ev.preventDefault()
    const startX = ev.clientX
    const startW = railWidth
    setResizingRail(true)
    let latestW = startW
    const onMove = (moveEv: MouseEvent): void => {
      latestW = Math.max(180, Math.min(500, Math.round(startW + (moveEv.clientX - startX))))
      setRailWidth(latestW)
    }
    const onUp = (): void => {
      setResizingRail(false)
      setRailWidth(latestW)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const startRailSplitResize = (ev: React.MouseEvent): void => {
    if (!railRef.current) return
    ev.preventDefault()
    const railRect = railRef.current.getBoundingClientRect()
    const totalH = Math.max(120, railRect.height)
    const startY = ev.clientY
    const startRatio = railSplitRatio
    setResizingRailSplit(true)
    let latestRatio = startRatio
    const prevCursor = document.body.style.cursor
    const prevSelect = document.body.style.userSelect
    document.body.style.cursor = 'row-resize'
    document.body.style.userSelect = 'none'
    const onMove = (moveEv: MouseEvent): void => {
      const deltaRatio = (moveEv.clientY - startY) / totalH
      latestRatio = Math.max(0.2, Math.min(0.8, startRatio + deltaRatio))
      setRailSplitRatio(latestRatio)
    }
    const onUp = (): void => {
      setResizingRailSplit(false)
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevSelect
      setRailSplitRatio(latestRatio)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const startPaneResize = (
    ev: React.MouseEvent,
    leftKey: PaneKey,
    rightKey: PaneKey,
    dividerIdx: number,
    activePanes: PaneKey[],
  ): void => {
    if (!store || !panesRef.current) return
    ev.preventDefault()
    const containerRect = panesRef.current.getBoundingClientRect()
    const totalPx = Math.max(1, containerRect.width)
    const startX = ev.clientX
    const startWeights = { ...store.getSnapshot().paneWeights }
    const totalVisibleWeight = activePanes.reduce((sum, key) => sum + startWeights[key], 0)
    const pairSum = startWeights[leftKey] + startWeights[rightKey]
    const minWeight = Math.min(pairSum * 0.4, totalVisibleWeight * 0.14)

    setResizingIdx(dividerIdx)
    const prevCursor = document.body.style.cursor
    const prevSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const onMove = (moveEv: MouseEvent): void => {
      const deltaPx = moveEv.clientX - startX
      const deltaWeight = (deltaPx / totalPx) * totalVisibleWeight
      const nextLeft = Math.max(minWeight, Math.min(pairSum - minWeight, startWeights[leftKey] + deltaWeight))
      const nextRight = pairSum - nextLeft
      store.setPaneWeights({
        ...startWeights,
        [leftKey]: nextLeft,
        [rightKey]: nextRight,
      })
    }

    const onUp = (): void => {
      setResizingIdx(null)
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevSelect
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  if (!workspace || !store || !state) {
    return (
      <div
        ref={rootRef}
        className="dsh-lw-root"
        data-conversation-composer-overlay={surface === 'tab' ? '' : undefined}
        data-dsh-latex-full={surface === 'tab' ? 'true' : undefined}
        data-dsh-latex-composer="hidden"
      >
        <div className="dsh-lw-empty">{tText(lang, 'noWorkspace')}</div>
      </div>
    )
  }

  const snap = state.snapshot
  const activeFile = state.activeFile
  const activeBuf = activeFile ? state.buffers[activeFile] : undefined
  const isBuilding = Boolean(snap?.build.pdfBuilding || snap?.build.htmlBuilding)
  const allDiags = snap?.diagnostics ?? []
  const errorCount = allDiags.filter(d => d.severity === 'error').length
  const warnCount = allDiags.filter(d => d.severity === 'warning').length
  const activeDiags = activeFile ? allDiags.filter(d => d.file === activeFile) : []
  const recipes = state.config['latex.recipes'] ?? []
  const rootProjects = snap?.rootProjects ?? []
  const buildFlash = state.buildFlash

  const { latex: showLatex, html: showHtml, pdf: showPdf } = state.visiblePanes
  const activePanes: PaneKey[] = []
  if (showLatex) activePanes.push('latex')
  if (showHtml) activePanes.push('html')
  if (showPdf) activePanes.push('pdf')

  const triggerBuild = async (explicitTarget?: 'pdf' | 'html' | 'both', recipeOverride?: string): Promise<void> => {
    const chosenRecipe = recipeOverride ?? (selectedRecipe || undefined)
    let target = explicitTarget
    if (!target) {
      if (chosenRecipe) {
        target = state.config['htmlPdf.build.parallel.enabled'] ? 'both' : 'pdf'
      } else if (showHtml && showPdf) {
        target = 'both'
      } else if (showHtml && !showPdf) {
        target = 'html'
      } else {
        target = 'pdf'
      }
    }
    const res = await store.build(target, chosenRecipe)
    if (!res.success) {
      setDrawerOpen(true)
      setDrawerTab('log')
    }
  }

  useEffect(() => subscribeHostDarkTheme(setHostDark), [])

  const cycleTheme = (): void => {
    const order: PreviewTheme[] = ['auto', 'normal', 'dark', 'sepia']
    const next = order[(order.indexOf(state.previewTheme) + 1) % order.length]!
    store.setPreviewTheme(next)
    if (surface === 'standalone' && typeof document !== 'undefined') {
      const dark = next === 'dark'
      if (next === 'dark' || next === 'normal' || next === 'sepia') {
        if (dark) {
          document.documentElement.setAttribute('data-ds-dark-theme', 'true')
          document.body.setAttribute('data-ds-dark-theme', 'true')
        } else {
          document.documentElement.removeAttribute('data-ds-dark-theme')
          document.body.removeAttribute('data-ds-dark-theme')
        }
      }
    }
  }

  const captureHostThemeSnapshot = useCallback((): HostThemeSnapshot => {
    const dark = detectHostDarkTheme()
    const tokens: Record<string, string> = {}
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const el = rootRef.current ?? document.body ?? document.documentElement
      const cs = window.getComputedStyle(el)
      const bodyCs = document.body ? window.getComputedStyle(document.body) : cs
      const rootCs = window.getComputedStyle(document.documentElement)
      const tokenNames = [
        '--dsw-alias-bg-base',
        '--dsw-alias-bg-layer-1',
        '--dsw-alias-bg-layer-2',
        '--dsw-alias-interactive-bg-hover',
        '--dsw-alias-label-primary',
        '--dsw-alias-label-secondary',
        '--dsw-alias-label-tertiary',
        '--dsw-alias-border-l3',
        '--dsw-alias-border-l2',
        '--dsw-alias-button-primary-fill',
        '--dsw-alias-brand-primary',
        '--dsw-alias-label-primary-foreground',
        '--dsw-font-family',
        '--dsh-content-font-size-secondary',
      ]
      for (const name of tokenNames) {
        const val =
          cs.getPropertyValue(name).trim() ||
          bodyCs.getPropertyValue(name).trim() ||
          rootCs.getPropertyValue(name).trim()
        if (val) tokens[name] = val
      }
      const lwFallbackMap: Array<[string, string]> = [
        ['--dsw-alias-bg-base', '--lw-bg'],
        ['--dsw-alias-bg-layer-1', '--lw-bg-layer1'],
        ['--dsw-alias-bg-layer-2', '--lw-bg-layer2'],
        ['--dsw-alias-interactive-bg-hover', '--lw-hover'],
        ['--dsw-alias-label-primary', '--lw-fg'],
        ['--dsw-alias-label-secondary', '--lw-fg-secondary'],
        ['--dsw-alias-label-tertiary', '--lw-fg-tertiary'],
        ['--dsw-alias-border-l3', '--lw-border'],
        ['--dsw-alias-border-l2', '--lw-border-strong'],
        ['--dsw-alias-button-primary-fill', '--lw-accent'],
        ['--dsw-alias-brand-primary', '--lw-accent'],
        ['--dsw-alias-label-primary-foreground', '--lw-accent-text'],
      ]
      for (const [dswName, lwName] of lwFallbackMap) {
        if (!tokens[dswName]) {
          const val = cs.getPropertyValue(lwName).trim()
          if (val) tokens[dswName] = val
        }
      }
    }
    return { dark, tokens }
  }, [])

  // Keep popped-out standalone windows dynamically synced whenever DSH host theme changes
  useEffect(() => {
    if (surface === 'standalone' || !workspace) return
    const timer = setTimeout(() => {
      void latexApi.syncHostTheme(captureHostThemeSnapshot(), workspace)
    }, 60)
    return () => clearTimeout(timer)
  }, [hostDark, surface, workspace, captureHostThemeSnapshot])

  const handlePopoutWindow = async (): Promise<void> => {
    const themeSnapshot = captureHostThemeSnapshot()
    const themeStr: 'dark' | 'light' = themeSnapshot.dark ? 'dark' : 'light'
    const transport = (globalThis as { __DSH_TRANSPORT__?: { streamBaseUrl?: string } }).__DSH_TRANSPORT__
    const rawOrigin = (transport?.streamBaseUrl && /^https?:\/\//i.test(transport.streamBaseUrl))
      ? transport.streamBaseUrl.replace(/\/+$/, '')
      : (typeof window !== 'undefined' && /^https?:$/i.test(window.location.protocol) ? window.location.origin : '')
    const isRemoteBrowser =
      typeof window !== 'undefined' &&
      /^https?:$/i.test(window.location.protocol) &&
      window.location.hostname !== '127.0.0.1' &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '::1'

    if (isRemoteBrowser) {
      void latexApi.syncHostTheme(themeSnapshot, workspace)
      const savedBounds = (await latexApi.getPopoutBounds(workspace)).bounds
      const qs = new URLSearchParams({ workspace, lang, theme: themeStr })
      if (sessionId) qs.set('sessionId', sessionId)
      const url = `${window.location.origin}${API_ROUTES.standaloneHtml}?${qs.toString()}`
      const winName = `dsh_latex_${workspace.replace(/[^a-zA-Z0-9]/g, '_').slice(-48)}`
      const features = savedBounds
        ? `popup=yes,width=${savedBounds.width},height=${savedBounds.height},left=${savedBounds.x},top=${savedBounds.y}`
        : 'popup=yes,width=1380,height=880'
      const win = window.open(url, winName, features)
      try { win?.focus() } catch { /* ignore */ }
      store.showToast(isZh ? '已在独立窗口打开并聚焦 LaTeX 工作区' : 'Opened & focused LaTeX workbench window', 2200)
      return
    }

    try {
      const res = await latexApi.popoutWindow({
        workspace,
        sessionId,
        lang,
        theme: themeStr,
        themeSnapshot,
        sideChatProviders: availableSideChats,
        origin: rawOrigin || undefined,
      })
      if (res.alreadyOpen) {
        store.showToast(
          isZh ? '该项目已在独立窗口打开，已为您切换聚焦' : 'Already open in standalone window — brought to front',
          2400,
        )
      } else {
        store.showToast(
          res.mode === 'app-window'
            ? (isZh ? `已弹出独立窗口（${res.browserName} 应用模式）` : `Popped out standalone window (${res.browserName})`)
            : (isZh ? '已在系统浏览器独立打开 LaTeX 工作区' : 'Opened LaTeX workbench in browser'),
          2400,
        )
      }
    } catch (err) {
      store.showToast(err instanceof Error ? err.message : String(err), 3200)
    }
  }

  const effectivePreviewTheme = resolvePreviewTheme(state.previewTheme, hostDark)
  const previewThemeLabel = state.previewTheme === 'auto'
    ? (isZh
      ? `自动（当前${hostDark ? '深色' : '浅色'}）`
      : `Auto (${hostDark ? 'Dark' : 'Light'})`)
    : state.previewTheme === 'dark'
      ? tText(lang, 'themeDark')
      : state.previewTheme === 'sepia'
        ? tText(lang, 'themeSepia')
        : tText(lang, 'themeNormal')

  const handleReplaceAllInFiles = async (
    targetFiles: string[],
    opts: ReplaceRequestOptions,
  ): Promise<{ replacedCount: number; fileCount: number }> => {
    if (!workspace) return { replacedCount: 0, fileCount: 0 }
    let replacedCount = 0
    let fileCount = 0
    const curBuffers = store.getSnapshot().buffers
    for (const fp of targetFiles) {
      const existingBuf = curBuffers[fp]
      let original: string
      if (existingBuf) {
        original = existingBuf.content
      } else {
        const readRes = await latexApi.readFile(workspace, fp)
        original = readRes.content
      }
      const { nextContent, count } = applyReplaceAllToContent(original, opts)
      if (count <= 0 || nextContent === original) continue
      replacedCount += count
      fileCount++
      if (existingBuf) {
        store.updateBufferContent(fp, nextContent)
        if (fp !== activeFile) {
          await store.saveFile(fp, false)
        }
      } else {
        await latexApi.writeFile(workspace, fp, nextContent, false, false)
      }
    }
    return { replacedCount, fileCount }
  }

  const handleReplaceSingleMatch = async (
    target: SingleMatchTarget,
    opts: ReplaceRequestOptions,
  ): Promise<boolean> => {
    if (!workspace) return false
    const curBuffers = store.getSnapshot().buffers
    const existingBuf = curBuffers[target.file]
    let original: string
    if (existingBuf) {
      original = existingBuf.content
    } else {
      const readRes = await latexApi.readFile(workspace, target.file)
      original = readRes.content
    }
    const { nextContent, replaced } = applyReplaceSingleToContent(original, target, opts)
    if (!replaced || nextContent === original) return false
    if (existingBuf) {
      store.updateBufferContent(target.file, nextContent)
      if (target.file !== activeFile) {
        await store.saveFile(target.file, false)
      }
    } else {
      await latexApi.writeFile(workspace, target.file, nextContent, false, false)
    }
    return true
  }

  const toggleDir = (dirPath: string): void => {
    setExpandedDirs(prev => ({ ...prev, [dirPath]: !prev[dirPath] }))
  }

  const buildEditorQuotePayload = (payload: { text: string; startLine: number; endLine: number }): LatexQuotePayload => {
    const fileName = activeFile?.split('/').pop() ?? 'main.tex'
    return {
      sourceView: 'latex',
      workspace,
      file: activeFile ?? undefined,
      displayName: fileName,
      startLine: payload.startLine,
      endLine: payload.endLine,
      text: payload.text,
    }
  }

  const openNoteFromEditor = (payload: { startLine: number; endLine: number; anchorText: string }): void => {
    const targetFile = activeFile ?? snap?.rootFile
    if (!targetFile) return
    setNoteDraft({
      file: targetFile,
      startLine: payload.startLine,
      endLine: payload.endLine,
      anchorText: payload.anchorText,
      sourceView: 'latex',
      body: '',
    })
  }

  const startStreamingTextTranslation = useCallback((opts: {
    text: string
    sourceLabel: string
    sourceView: 'latex' | 'html'
    file?: string
    startLine?: number
    endLine?: number
    from?: number
    to?: number
  }): void => {
    const cleaned = opts.text.trim()
    if (!cleaned) return
    translateAbortRef.current?.abort()
    const ac = new AbortController()
    translateAbortRef.current = ac
    const seq = ++translateSeqRef.current

    if (opts.sourceView === 'latex') {
      setClearPdfHighlightSeq(n => n + 1)
      setClearHtmlHighlightSeq(n => n + 1)
      setPdfTranslateHighlight(null)
      if (opts.file) {
        setLatexTranslateHighlight({
          file: opts.file,
          from: opts.from,
          to: opts.to,
          startLine: opts.startLine,
          endLine: opts.endLine,
        })
      }
    } else {
      setLatexTranslateHighlight(null)
      setPdfTranslateHighlight(null)
      setClearPdfHighlightSeq(n => n + 1)
    }

    setTranslateCard({
      loading: true,
      streaming: true,
      sourceLabel: opts.sourceLabel,
      sourceView: opts.sourceView,
      sourceFile: opts.file,
      startLine: opts.startLine,
      endLine: opts.endLine,
      text: '',
      showRaw: false,
    })

    const { protectedText, placeholders } = protectLatexForTranslation(cleaned)
    const restoreSafe = (rawOut: string, partial: boolean): string => {
      const safeRaw = partial ? rawOut.replace(/\[(?:\[(?:[MR]\d*\]?)?)?$/u, '') : rawOut
      return restoreLatexAfterTranslation(safeRaw, placeholders)
    }

    void latexApi.translateTextStream(
      workspace,
      protectedText,
      chunk => {
        if (seq !== translateSeqRef.current) return
        if (chunk.type === 'delta' && typeof chunk.text === 'string') {
          const restored = restoreSafe(chunk.text, true)
          setTranslateCard(prev => (prev ? {
            ...prev,
            loading: false,
            streaming: true,
            engine: chunk.engine ?? prev.engine,
            fallback: chunk.fallback ?? prev.fallback,
            text: restored,
          } : null))
        } else if (chunk.type === 'done') {
          const restored = restoreSafe(chunk.text ?? '', false)
          setTranslateCard(prev => (prev ? {
            ...prev,
            loading: false,
            streaming: false,
            engine: chunk.engine ?? prev.engine,
            fallback: chunk.fallback ?? prev.fallback,
            text: restored || prev.text,
          } : null))
        } else if (chunk.type === 'error') {
          setTranslateCard(prev => (prev ? {
            ...prev,
            loading: false,
            streaming: false,
            error: chunk.error || (isZh ? '翻译失败' : 'Translation failed'),
          } : null))
        }
      },
      ac.signal,
    ).catch(err => {
      if (seq !== translateSeqRef.current || ac.signal.aborted) return
      setTranslateCard(prev => (prev ? {
        ...prev,
        loading: false,
        streaming: false,
        error: err instanceof Error ? err.message : String(err),
      } : null))
    })
  }, [workspace, isZh])

  const handleTranslateEditorSelection = (payload: {
    text: string
    startLine: number
    endLine: number
    from?: number
    to?: number
  }): void => {
    const base = activeFile?.split('/').pop() ?? 'main.tex'
    const lineTag = payload.endLine > payload.startLine ? `L${payload.startLine}-L${payload.endLine}` : `L${payload.startLine}`
    startStreamingTextTranslation({
      text: payload.text,
      sourceLabel: `${base}:${lineTag}`,
      sourceView: 'latex',
      file: activeFile ?? undefined,
      startLine: payload.startLine,
      endLine: payload.endLine,
      from: payload.from,
      to: payload.to,
    })
  }

  const handleTranslateHtmlRequest = useCallback((req: { text: string; sourceLabel: string }): void => {
    startStreamingTextTranslation({
      text: req.text,
      sourceLabel: req.sourceLabel || 'HTML',
      sourceView: 'html',
    })
  }, [startStreamingTextTranslation])

  const handleTranslatePdfRequest = useCallback((req: PdfTranslateRequest): void => {
    const pdfFile = snap?.build.pdfPath
    if (!pdfFile) return
    translateAbortRef.current?.abort()
    const ac = new AbortController()
    translateAbortRef.current = ac
    const seq = ++translateSeqRef.current

    setLatexTranslateHighlight(null)
    setClearHtmlHighlightSeq(n => n + 1)

    const initialLabel = req.selectedText?.trim()
      ? `PDF · P${req.page} ${isZh ? '选区' : 'Sel'}`
      : `PDF · P${req.page}`
    setTranslateCard({
      loading: true,
      streaming: true,
      sourceLabel: initialLabel,
      sourceView: 'pdf',
      text: '',
      showRaw: false,
    })

    void latexApi.translatePdfStream(
      {
        workspace,
        pdfFile,
        page: req.page,
        x: req.x,
        y: req.y,
        endPage: req.endPage,
        endX: req.endX,
        endY: req.endY,
        selectedText: req.selectedText,
      },
      chunk => {
        if (seq !== translateSeqRef.current) return
        if (chunk.type === 'meta') {
          if (chunk.boxes && chunk.boxes.length > 0) {
            setPdfTranslateHighlight({
              page: chunk.highlightPage ?? req.page,
              boxes: chunk.boxes,
              seq: Date.now() + seq,
            })
          }
          const lineLabel = chunk.startLine
            ? (chunk.endLine && chunk.endLine > chunk.startLine ? `L${chunk.startLine}-L${chunk.endLine}` : `L${chunk.startLine}`)
            : ''
          const fileBase = chunk.sourceFile ? chunk.sourceFile.split('/').pop() : ''
          const nextLabel = lineLabel
            ? `PDF · ${fileBase ? `${fileBase}:` : ''}${lineLabel}`
            : initialLabel
          setTranslateCard(prev => (prev ? {
            ...prev,
            sourceLabel: nextLabel,
            sourceFile: chunk.sourceFile ?? prev.sourceFile,
            startLine: chunk.startLine ?? prev.startLine,
            endLine: chunk.endLine ?? prev.endLine,
          } : null))
        } else if (chunk.type === 'delta' && typeof chunk.text === 'string') {
          setTranslateCard(prev => (prev ? {
            ...prev,
            loading: false,
            streaming: true,
            engine: chunk.engine ?? prev.engine,
            fallback: chunk.fallback ?? prev.fallback,
            text: chunk.text,
          } : null))
        } else if (chunk.type === 'done') {
          setTranslateCard(prev => (prev ? {
            ...prev,
            loading: false,
            streaming: false,
            engine: chunk.engine ?? prev.engine,
            fallback: chunk.fallback ?? prev.fallback,
            text: chunk.text || prev.text,
          } : null))
        } else if (chunk.type === 'error') {
          setTranslateCard(prev => (prev ? {
            ...prev,
            loading: false,
            streaming: false,
            error: chunk.error || (isZh ? 'PDF 翻译失败' : 'PDF translation failed'),
          } : null))
        }
      },
      ac.signal,
    ).catch(err => {
      if (seq !== translateSeqRef.current || ac.signal.aborted) return
      setTranslateCard(prev => (prev ? {
        ...prev,
        loading: false,
        streaming: false,
        error: err instanceof Error ? err.message : String(err),
      } : null))
    })
  }, [workspace, snap?.build.pdfPath, isZh])

  const openNoteFromPdf = (req: PdfAnnotateRequest): void => {
    const fallbackFile = activeFile ?? snap?.rootFile ?? ''
    if (req.page && req.x !== undefined && req.y !== undefined && snap?.build.pdfPath) {
      void latexApi.synctexBackward(workspace, req.page, req.x, req.y, snap.build.pdfPath)
        .then(res => {
          setNoteDraft({
            file: res.file || fallbackFile,
            startLine: res.line || 1,
            endLine: res.line || 1,
            anchorText: req.text,
            sourceView: 'pdf',
            page: req.page,
            body: '',
          })
        })
        .catch(() => {
          if (!fallbackFile) return
          setNoteDraft({
            file: fallbackFile,
            startLine: 1,
            endLine: 1,
            anchorText: req.text,
            sourceView: 'pdf',
            page: req.page,
            body: '',
          })
        })
      return
    }
    if (!fallbackFile) return
    setNoteDraft({
      file: fallbackFile,
      startLine: 1,
      endLine: 1,
      anchorText: req.text,
      sourceView: 'pdf',
      page: req.page,
      body: '',
    })
  }

  const openNoteFromHtml = (req: HtmlAnnotateRequest): void => {
    const targetFile = req.matchedFile ?? activeFile ?? snap?.rootFile
    if (!targetFile) return
    setNoteDraft({
      file: targetFile,
      startLine: req.matchedLine ?? 1,
      endLine: req.matchedLine ?? 1,
      anchorText: req.text,
      sourceView: 'html',
      body: '',
    })
  }

  const submitNoteDraft = async (): Promise<void> => {
    if (!noteDraft || !noteDraft.body.trim()) return
    const created = await store.addAnnotation({
      file: noteDraft.file,
      line: noteDraft.startLine,
      endLine: noteDraft.endLine,
      anchorText: noteDraft.anchorText,
      content: noteDraft.body.trim(),
      author: 'user',
      category: 'comment',
      targetView: noteDraft.sourceView,
      pdfPage: noteDraft.page,
    })
    if (created) {
      setNoteDraft(null)
      setActivityTab('notes')
      setRailOpenPersisted(true)
      store.showToast(isZh ? '已添加备注（仅存插件，不影响 PDF）' : 'Annotation added (plugin-only)', 2200)
    }
  }

  const openAnnotationsCount = state.annotations.filter(a => a.status === 'open').length
  const filteredAnnotations = state.annotations.filter(a => noteFilter === 'all' ? true : a.status === noteFilter)
  const activeFileAnnotations = activeFile ? state.annotations.filter(a => a.file === activeFile) : []
  const pdfHtmlSyncKeybinding = state.config['view.pdf.synctex.keybinding'] ?? 'ctrl-click'
  const editorSyncPref = state.config['dsh.editor.synctex.keybinding'] ?? 'follow'
  const editorSyncKeybinding: 'ctrl-click' | 'double-click' =
    editorSyncPref === 'follow' ? pdfHtmlSyncKeybinding : editorSyncPref

  const handleFocusAnnotationFromEditor = (ids: string[]): void => {
    if (!railOpen || activityTab !== 'notes' || ids.length === 0) return
    const visibleHit = ids.find(id => filteredAnnotations.some(a => a.id === id))
    const targetId = visibleHit ?? ids[0]!
    if (!visibleHit && noteFilter === 'resolved') {
      setNoteFilter('open')
    }
    setFocusedNoteId(targetId)
    setFocusedNoteSeq(s => s + 1)
  }

  const collectAllDirPaths = (nodes: DirTreeNode[]): string[] => {
    const out: string[] = []
    for (const n of nodes) {
      if (n.type === 'dir') {
        out.push(n.path)
        out.push(...collectAllDirPaths(n.children))
      }
    }
    return out
  }

  const allDirPaths = collectAllDirPaths(fileTree)
  const anyDirExpanded = allDirPaths.some(p => expandedDirs[p])
  const toggleAllDirs = (): void => {
    if (anyDirExpanded) {
      setExpandedDirs({})
    } else {
      const next: Record<string, boolean> = {}
      for (const p of allDirPaths) next[p] = true
      setExpandedDirs(next)
    }
  }

  const jumpToAnnotation = (ann: LatexAnnotation): void => {
    setFocusedNoteId(ann.id)
    setFocusedNoteSeq(s => s + 1)
    if (ann.status !== 'open') {
      void store.openFile(ann.file, ann.line, 0)
      return
    }
    store.triggerAttentionHighlight({
      id: `note-${ann.id}`,
      workspace,
      file: ann.file,
      line: ann.line,
      endLine: ann.endLine,
      message: `${ann.author === 'ai' ? 'AI' : (isZh ? '我的备注' : 'Note')}: ${ann.content}`,
      view: 'latex',
      openTab: true,
    })
  }

  const renderLatexPane = () => {
    return (
      <div className="dsh-lw-latex-pane">
        {state.inlineDiff && activeFile && state.inlineDiff.file === activeFile ? (
          <InlineSourceDiffView
            entry={state.inlineDiff.entry}
            diff={state.inlineDiff.diff}
            lang={lang}
            mode={state.inlineDiff.mode ?? 'history'}
            onApplyContent={async nextContent => {
              store.updateBufferContent(activeFile, nextContent)
              if (state.inlineDiff?.mode !== 'external-conflict') {
                await store.saveFile(activeFile, false)
              }
              await store.refreshInlineDiff()
            }}
            onAcceptAllBase={
              state.inlineDiff.mode === 'external-conflict'
                ? async () => {
                    await store.reloadFileFromDisk(activeFile)
                    store.closeInlineDiff()
                  }
                : undefined
            }
            onKeepAllCurrent={
              state.inlineDiff.mode === 'external-conflict'
                ? () => {
                    store.dismissExternalChange(activeFile)
                    store.closeInlineDiff()
                  }
                : undefined
            }
            onClose={() => store.closeInlineDiff()}
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0 }}>
            {activeFile && activeBuf?.externalChanged ? (
              <div className="dsh-lw-conflict-banner">
                <span>{tText(lang, 'externalChangedBanner')}</span>
                <div className="dsh-lw-toolbar-group">
                  <button
                    type="button"
                    className="dsh-lw-btn subtle"
                    onClick={() => { void store.openExternalConflictDiff(activeFile, lang) }}
                    title={isZh ? '逐行对比磁盘最新版本与当前未保存编辑，支持按块采用' : 'Compare disk version against unsaved edits with per-hunk merge'}
                  >
                    <GitCompareArrows size={13} />
                    <span>{tText(lang, 'compareDiff')}</span>
                  </button>
                  <button type="button" className="dsh-lw-btn primary" onClick={() => { void store.reloadFileFromDisk(activeFile) }}>
                    {tText(lang, 'reloadFromDisk')}
                  </button>
                  <button type="button" className="dsh-lw-btn subtle" onClick={() => store.dismissExternalChange(activeFile)}>
                    {tText(lang, 'keepMine')}
                  </button>
                </div>
              </div>
            ) : null}

            {activeFile && activeBuf ? (
              <LatexCodeEditor
                workspace={workspace}
                filePath={activeFile}
                content={activeBuf.content}
                lang={lang}
                fontSize={state.config['dsh.editor.fontSize']}
                fontFamily={state.config['dsh.editor.fontFamily']}
                wordWrap={state.config['dsh.editor.wordWrap']}
                showToolbar={true}
                syncKeybinding={editorSyncKeybinding}
                translationMode={state.translationEnabled}
                translatedHighlight={latexTranslateHighlight && latexTranslateHighlight.file === activeFile ? latexTranslateHighlight : null}
                wordCompletionEnabled={state.config['dsh.completion.dictionary.enabled'] !== false}
                wordCompletionSource={state.config['dsh.completion.dictionary.source'] ?? 'dictionary'}
                wordCompletionAiModelKey={`${state.config['dsh.completion.dictionary.ai.provider'] || state.config['dsh.completion.ai.provider'] || ''}::${state.config['dsh.completion.dictionary.ai.model'] || state.config['dsh.completion.ai.model'] || ''}`}
                aiCompletionEnabled={Boolean(state.config['dsh.completion.ai.enabled'])}
                aiCompletionModelKey={`${state.config['dsh.completion.ai.provider'] || ''}::${state.config['dsh.completion.ai.model'] || ''}`}
                aiCompletionDebounceMs={state.config['dsh.completion.ai.debounceMs'] ?? 250}
                diagnostics={activeDiags}
                completions={state.completions}
                jumpTo={state.jumpTarget?.file === activeFile ? state.jumpTarget : null}
                initialViewState={state.editorViewStates[activeFile] ?? null}
                onViewStateChange={vs => store.setEditorViewState(activeFile, vs)}
                insertSnippet={insertSnippet}
                attentionHighlight={state.attentionHighlight?.file === activeFile ? state.attentionHighlight : null}
                annotations={activeFileAnnotations}
                onDismissAttention={() => store.dismissAttentionHighlight()}
                onFocusAnnotation={handleFocusAnnotationFromEditor}
                onChange={next => store.updateBufferContent(activeFile, next)}
                onSave={() => { void store.saveFile(activeFile, true) }}
                onBlur={() => { void store.handleEditorBlur(activeFile) }}
                onFormat={() => { void store.formatFile(activeFile) }}
                onSyncForward={(line, col) => handleLatexSync(activeFile, line, col)}
                onQuoteSelection={payload => handleQuote(buildEditorQuotePayload(payload))}
                availableSideChats={availableSideChats}
                onQuoteSideChat={(payload, provider) => handleQuoteSideChat(buildEditorQuotePayload(payload), provider)}
                onAddAnnotation={openNoteFromEditor}
                onTranslateSelection={handleTranslateEditorSelection}
              />
            ) : (
              <div className="dsh-lw-empty" style={{ flexDirection: 'column', gap: 10 }}>
                <span>
                  {isZh
                    ? '当前目录未检测到可编辑的 .tex / .bib 文件'
                    : 'No editable .tex / .bib files found in this folder'}
                </span>
                <button
                  type="button"
                  className="dsh-lw-btn primary"
                  onClick={() => {
                    if (!workspace) return
                    setCreateDraft({ kind: 'file', dir: '', name: 'main.tex' })
                  }}
                >
                  <FilePlus size={13} />
                  <span>{isZh ? '新建 main.tex' : 'Create main.tex'}</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  const compileBtnClass = isBuilding
    ? 'dsh-lw-compile-main building'
    : buildFlash?.kind === 'success'
      ? 'dsh-lw-compile-main success'
      : buildFlash?.kind === 'error'
        ? 'dsh-lw-compile-main error'
        : 'dsh-lw-compile-main'

  const effectiveRecipeLabel = selectedRecipe
    || (state.config['latex.recipe.default'] === 'first' ? recipes[0]?.name : state.config['latex.recipe.default'])
    || 'latexmk'

  return (
    <div
      ref={rootRef}
      className="dsh-lw-root"
      data-conversation-composer-overlay={surface === 'tab' ? '' : undefined}
      data-dsh-latex-full={surface === 'tab' ? 'true' : undefined}
      data-dsh-latex-composer={surface === 'tab' ? (state.composerVisible ? 'visible' : 'hidden') : undefined}
    >
      {/* Hidden multi-file picker for uploading/importing files into paperDir */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={ev => {
          const fl = ev.target.files
          if (fl && fl.length > 0) {
            void uploadFileListToDir(fl, uploadTargetDirRef.current)
          }
          ev.target.value = ''
        }}
      />

      {/* Ultra-Compact Single-Row Topbar: Connected File Tabs on Left + Compile/Views on Right */}
      <div className="dsh-lw-topbar">
        <div className="dsh-lw-topbar-tabs" role="tablist" aria-label={isZh ? '已打开文件标签' : 'Open file tabs'}>
          {state.openFiles.map(fp => {
            const buf = state.buffers[fp]
            const name = fp.split('/').pop() ?? fp
            const isRoot = snap?.rootFile === fp
            const isActive = fp === activeFile
            return (
              <div
                key={fp}
                role="tab"
                aria-selected={isActive}
                className={`dsh-lw-filetab ${isActive ? 'active' : ''}`}
                onClick={() => {
                  if (!state.visiblePanes.latex) store.togglePane('latex')
                  void store.openFile(fp)
                }}
                title={`${fp}${buf?.dirty ? (isZh ? '（未保存）' : ' (unsaved)') : ''}`}
              >
                <DshFileTypeIcon path={fp} size={13} />
                <span className="dsh-lw-filetab-name">{name}{buf?.dirty ? ' •' : ''}</span>
                {isRoot ? <span className="dsh-lw-root-dot" title={isZh ? '当前主文件 (Root .tex)' : 'Root .tex'} /> : null}
                {state.openFiles.length > 1 ? (
                  <button
                    type="button"
                    className="dsh-lw-filetab-close"
                    title={isZh ? `关闭 ${name}` : `Close ${name}`}
                    onClick={ev => { ev.stopPropagation(); store.closeFile(fp) }}
                  >×</button>
                ) : null}
              </div>
            )
          })}
          {activeFile && activeBuf?.dirty ? (
            <button
              type="button"
              className="dsh-lw-btn icon-only"
              style={{ width: 24, height: 24, flexShrink: 0, alignSelf: 'center', marginLeft: 2 }}
              onClick={() => { void store.saveFile(activeFile, true) }}
              title={isZh ? '保存当前文件 (⌘S)' : 'Save current file (⌘S)'}
            >
              <Save size={12} />
            </button>
          ) : null}
        </div>

        {/* Animated Split Compile Button (morphs into spinner -> green ✓ 64ms -> idle) */}
        <div className="dsh-lw-compile-split" ref={buildMenuRef}>
          <button
            type="button"
            className={compileBtnClass}
            disabled={isBuilding || !snap?.rootFile}
            onClick={() => { void triggerBuild() }}
            title={`${isZh ? '编译' : 'Build'} (${effectiveRecipeLabel})`}
          >
            {isBuilding ? (
              <>
                <Loader2 size={12} className="dsh-lw-spin" />
                <span>{tText(lang, 'building')}</span>
              </>
            ) : buildFlash?.kind === 'success' ? (
              <>
                <Check size={12} className="dsh-lw-pop" />
                <span>{buildFlash.durationMs !== undefined ? `${buildFlash.durationMs}ms` : 'OK'}</span>
              </>
            ) : buildFlash?.kind === 'error' ? (
              <>
                <X size={12} className="dsh-lw-pop" />
                <span>{isZh ? '失败' : 'Fail'}</span>
              </>
            ) : (
              <>
                <Play size={11} fill="currentColor" />
                <span>{tText(lang, 'build')}</span>
              </>
            )}
          </button>

          {isBuilding ? (
            <button
              type="button"
              className="dsh-lw-compile-caret danger"
              onClick={() => { void store.stopBuild() }}
              title={tText(lang, 'stop')}
            >
              <Square size={10} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              className="dsh-lw-compile-caret"
              onClick={() => setBuildMenuOpen(v => !v)}
              title={isZh ? '选择指令与更多编译工具' : 'Build Commands & Tools'}
            >
              <ChevronDown size={12} />
            </button>
          )}

          {buildMenuOpen ? (
            <div className="dsh-lw-popover-menu">
              <div className="dsh-lw-popover-section">{isZh ? '编译目标' : 'Build Target'}</div>
              <button type="button" className="dsh-lw-popover-item" onClick={() => { setBuildMenuOpen(false); void triggerBuild('both') }}>
                <Play size={12} /> <span>{tText(lang, 'buildBoth')}</span>
              </button>
              <button type="button" className="dsh-lw-popover-item" onClick={() => { setBuildMenuOpen(false); void triggerBuild('html') }}>
                <Play size={12} /> <span>{tText(lang, 'buildHtml')} ({state.config['html.recipe']})</span>
              </button>
              <div className="dsh-lw-popover-divider" />
              <div className="dsh-lw-popover-section">{isZh ? 'PDF 指令' : 'PDF Commands'}</div>
              {recipes.map(r => (
                <button
                  key={r.name}
                  type="button"
                  className={`dsh-lw-popover-item ${selectedRecipe === r.name ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedRecipe(r.name)
                    setBuildMenuOpen(false)
                    void triggerBuild('pdf', r.name)
                  }}
                >
                  <Check size={12} style={{ opacity: selectedRecipe === r.name ? 1 : 0 }} />
                  <span>{r.name}</span>
                </button>
              ))}
              <div className="dsh-lw-popover-divider" />
              <div className="dsh-lw-popover-section">{isZh ? '快捷工具' : 'Quick Actions'}</div>
              {activeFile ? (
                <>
                  <button type="button" className="dsh-lw-popover-item" onClick={() => { setBuildMenuOpen(false); void store.formatFile(activeFile) }}>
                    <Wand2 size={12} /> <span>{tText(lang, 'format')}</span>
                  </button>
                  <button
                    type="button"
                    className="dsh-lw-popover-item"
                    onClick={() => {
                      setBuildMenuOpen(false)
                      const line = state.jumpTarget?.file === activeFile ? state.jumpTarget.line : 1
                      handleLatexSync(activeFile, line, 0)
                    }}
                  >
                    <Crosshair size={12} /> <span>{tText(lang, 'synctex')}</span>
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className="dsh-lw-popover-item"
                onClick={() => {
                  setBuildMenuOpen(false)
                  if (snap?.rootLocked) void store.setRootFile(null, false)
                  else if (snap?.rootFile) void store.setRootFile(snap.rootFile, true)
                }}
              >
                {snap?.rootLocked ? <Unlock size={12} /> : <Lock size={12} />}
                <span>{snap?.rootLocked ? (isZh ? '取消锁定主文件' : 'Unlock Root') : (isZh ? '锁定当前主文件' : 'Lock Root')}</span>
              </button>
              <button type="button" className="dsh-lw-popover-item" onClick={() => { setBuildMenuOpen(false); void store.runClean() }}>
                <Trash2 size={12} /> <span>{tText(lang, 'clean')}</span>
              </button>
            </div>
          ) : null}
        </div>

        <span className="dsh-lw-divider-v" />

        {/* Three Independent View Toggles: [LaTeX] [HTML] [PDF] */}
        <div className="dsh-lw-pane-toggles" role="group" aria-label="Visible views">
          <button
            type="button"
            className={`dsh-lw-pane-toggle ${showLatex ? 'on' : ''}`}
            onClick={() => store.togglePane('latex')}
            title={isZh ? '启用/隐藏 LaTeX 源码视图' : 'Toggle LaTeX Editor'}
          >
            <span className="dsh-lw-pane-dot" />
            <span>LaTeX</span>
          </button>
          <button
            type="button"
            className={`dsh-lw-pane-toggle ${showHtml ? 'on' : ''}`}
            onClick={() => store.togglePane('html')}
            title={isZh ? '启用/隐藏 HTML 预览视图' : 'Toggle HTML Preview'}
          >
            <span className="dsh-lw-pane-dot" />
            <span>HTML</span>
          </button>
          <button
            type="button"
            className={`dsh-lw-pane-toggle ${showPdf ? 'on' : ''}`}
            onClick={() => store.togglePane('pdf')}
            title={isZh ? '启用/隐藏 PDF 预览视图' : 'Toggle PDF Preview'}
          >
            <span className="dsh-lw-pane-dot" />
            <span>PDF</span>
          </button>
        </div>

        {/* Right Icon Utilities */}
        <div className="dsh-lw-toolbar-group">
          <button
            type="button"
            className={`dsh-lw-btn icon-only ${state.translationEnabled ? 'active' : ''}`}
            onClick={() => {
              const next = !state.translationEnabled
              store.setTranslationEnabled(next)
              if (!next) closeTranslateCard()
            }}
            title={state.translationEnabled
              ? (isZh ? '点按翻译模式已开启（点击或选中 PDF / HTML / LaTeX 段落即可块翻译，再次点击关闭）' : 'Click-to-Translate active (click/select in PDF, HTML, or LaTeX)')
              : (isZh ? '开启点按翻译模式（点击或选中 PDF / HTML / LaTeX 段落触发流式块翻译）' : 'Enable Click-to-Translate Mode')}
          >
            <Languages size={14} />
          </button>

          <button
            type="button"
            className={`dsh-lw-btn icon-only ${state.previewTheme === 'auto' ? 'active' : ''}`}
            onClick={cycleTheme}
            title={`${isZh ? '预览主题' : 'Preview Theme'}: ${previewThemeLabel}（${isZh ? '点击切换 自动/浅色/深色/护眼' : 'Click to cycle Auto/Light/Dark/Sepia'}）`}
          >
            {state.previewTheme === 'auto'
              ? <SunMoon size={14} />
              : state.previewTheme === 'dark'
                ? <Moon size={14} />
                : state.previewTheme === 'sepia'
                  ? <BookOpen size={14} />
                  : <Sun size={14} />}
          </button>

          {surface !== 'standalone' ? (
            <button
              type="button"
              className="dsh-lw-btn icon-only"
              onClick={() => { void handlePopoutWindow() }}
              title={isZh ? '弹出独立窗口（不受切换对话影响，实时同步修改与编译）' : 'Pop out standalone window (independent of conversation switching)'}
              aria-label={isZh ? '弹出独立窗口' : 'Pop out standalone window'}
            >
              <ExternalLink size={14} />
            </button>
          ) : null}

          {surface === 'sidebar' && onOpenFullTab ? (
            <button type="button" className="dsh-lw-btn icon-only" onClick={onOpenFullTab} title={tText(lang, 'openFullWorkbench')}>
              <Maximize2 size={13} />
            </button>
          ) : null}
        </div>
      </div>

      {/* Main Content Area: Overleaf Left Activity Bar + Fixed Split Sidebar + Multi-Pane Viewports */}
      <div className="dsh-lw-main">
        {/* Left Vertical Icon Activity Bar (Overleaf / VS Code Style) */}
        <nav className="dsh-lw-activity-bar" aria-label={isZh ? '工作台侧栏导航' : 'Workbench Sidebar Navigation'}>
          <button
            type="button"
            className={`dsh-lw-act-btn ${railOpen && activityTab === 'files' ? 'active' : ''}`}
            onClick={() => selectActivityTab('files')}
            title={isZh ? '文件树与工具（大纲 / 指令 / 符号 / 问题）' : 'Files & Outline'}
          >
            <FileText size={16} />
          </button>
          <button
            type="button"
            className={`dsh-lw-act-btn ${railOpen && activityTab === 'search' ? 'active' : ''}`}
            onClick={() => selectActivityTab('search')}
            title={isZh ? '搜索与替换（支持当前文件 / 全部文件）' : 'Search & Replace (Current / All Files)'}
          >
            <Search size={16} />
          </button>
          <button
            type="button"
            className={`dsh-lw-act-btn ${railOpen && activityTab === 'todos' ? 'active' : ''}`}
            onClick={() => selectActivityTab('todos')}
            title={isZh ? `TODO 待办注释 (${todoItems.length})` : `TODOs (${todoItems.length})`}
          >
            <ListTodo size={16} />
            {todoItems.length > 0 ? (
              <span className="dsh-lw-act-badge subtle">{todoItems.length > 99 ? '99' : todoItems.length}</span>
            ) : null}
          </button>
          <button
            type="button"
            className={`dsh-lw-act-btn ${railOpen && activityTab === 'notes' ? 'active' : ''}`}
            onClick={() => selectActivityTab('notes')}
            title={isZh ? `论文双向备注（待处理 ${openAnnotationsCount} 条）` : `Review Annotations (${openAnnotationsCount} open)`}
          >
            <StickyNote size={16} />
            {openAnnotationsCount > 0 ? (
              <span className="dsh-lw-act-badge">{openAnnotationsCount > 9 ? '9+' : openAnnotationsCount}</span>
            ) : null}
          </button>

          <span className="dsh-lw-act-sep" />

          <button
            type="button"
            className={`dsh-lw-act-btn ${historyOpen || Boolean(state.inlineDiff) ? 'active' : ''}`}
            onClick={() => {
              setHistoryInitialFile(null)
              setHistoryOpen(true)
            }}
            title={isZh ? 'LaTeX 独立版本历史与 Diff 对比' : 'LaTeX History & Diff'}
          >
            <History size={16} />
          </button>

          <div className="dsh-lw-act-spacer" />

          <button
            type="button"
            className={`dsh-lw-act-btn ${drawerOpen ? 'active' : ''}`}
            onClick={() => setDrawerOpen(v => !v)}
            title={isZh ? '展开/收起编译诊断与日志抽屉' : 'Toggle Diagnostics & Log Drawer'}
          >
            <AlertCircle size={15} />
            {errorCount > 0 ? (
              <span className="dsh-lw-act-badge danger">{errorCount > 9 ? '9+' : errorCount}</span>
            ) : null}
          </button>
          <button
            type="button"
            className="dsh-lw-act-btn"
            onClick={() => setRailOpenPersisted(!railOpen)}
            title={railOpen ? (isZh ? '收起侧边栏' : 'Collapse Sidebar') : (isZh ? '展开侧边栏' : 'Expand Sidebar')}
          >
            {railOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
          </button>
        </nav>

        {railOpen ? (
          <>
          <aside ref={railRef} className="dsh-lw-rail" style={{ width: railWidth }}>
            {activityTab === 'files' ? (
              <div className="dsh-lw-rail-split">
                {/* TOP SECTION: Fixed File Tree */}
                <div className="dsh-lw-rail-section top" style={{ flex: `${railSplitRatio} 1 0%` }}>
                  <div className="dsh-lw-sidepanel-head" title={snap?.paperDir}>
                    <span className="dsh-lw-sidepanel-title">
                      {isZh ? '文件树' : 'File tree'}
                      {snap?.paperDirRelative && snap.paperDirRelative !== '.' ? (
                        <span className="dsh-lw-rail-path-sub">{snap.paperDirRelative}</span>
                      ) : null}
                    </span>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                      <button
                        type="button"
                        className="dsh-lw-btn icon-only"
                        style={{ width: 20, height: 20 }}
                        onClick={() => openFilePickerForDir('')}
                        title={isZh ? '导入 / 上传文件到论文目录（也支持直接拖拽文件到此）' : 'Import / Upload files (or drag & drop here)'}
                      >
                        <Upload size={11} />
                      </button>
                      <button
                        type="button"
                        className="dsh-lw-btn icon-only"
                        style={{ width: 20, height: 20 }}
                        onClick={() => setCreateDraft({ kind: 'file', dir: '', name: '' })}
                        title={isZh ? '新建文件（如 sections/06_appendix.tex）' : 'New File'}
                      >
                        <FilePlus size={11} />
                      </button>
                      <button
                        type="button"
                        className="dsh-lw-btn icon-only"
                        style={{ width: 20, height: 20 }}
                        onClick={() => setCreateDraft({ kind: 'dir', dir: '', name: '' })}
                        title={isZh ? '新建子文件夹' : 'New Folder'}
                      >
                        <FolderPlus size={11} />
                      </button>
                      {allDirPaths.length > 0 ? (
                        <button
                          type="button"
                          className="dsh-lw-btn icon-only"
                          style={{ width: 20, height: 20 }}
                          onClick={toggleAllDirs}
                          title={anyDirExpanded ? (isZh ? '折叠全部文件夹' : 'Collapse All Folders') : (isZh ? '展开全部文件夹' : 'Expand All Folders')}
                        >
                          {anyDirExpanded ? <ChevronsDownUp size={12} /> : <ChevronsUpDown size={12} />}
                        </button>
                      ) : null}
                      <span className="dsh-lw-rail-count" title={isZh ? `共 ${snap?.files.length ?? 0} 个可见文件` : `${snap?.files.length ?? 0} visible files`}>
                        {snap?.files.length ?? 0}
                      </span>
                    </div>
                  </div>
                  <div
                    ref={treeDropRef}
                    tabIndex={0}
                    className={`dsh-lw-rail-body dsh-lw-tree-dropzone ${(dropTargetDir === '' || internalDragTargetDir === '') ? 'drag-over-root' : ''}`}
                    data-lw-drop-dir=""
                    onContextMenu={ev => {
                      if ((ev.target as Element)?.closest('.dsh-lw-tree-row')) return
                      ev.preventDefault()
                      setTreeCtxMenu({ x: ev.clientX, y: ev.clientY, node: null })
                    }}
                    onDragOver={ev => {
                      if (!internalDragRef.current) return
                      ev.preventDefault()
                      ev.stopPropagation()
                      ev.dataTransfer.dropEffect = 'move'
                      const hitDir = (ev.target as Element)?.closest<HTMLElement>('[data-lw-drop-dir]')?.dataset.lwDropDir ?? ''
                      setInternalDragTargetDir(prev => (prev === hitDir ? prev : hitDir))
                    }}
                    onDrop={ev => {
                      const dragInfo = internalDragRef.current
                      if (!dragInfo) return
                      ev.preventDefault()
                      ev.stopPropagation()
                      const hitDir = (ev.target as Element)?.closest<HTMLElement>('[data-lw-drop-dir]')?.dataset.lwDropDir ?? ''
                      internalDragRef.current = null
                      setInternalDragTargetDir(null)
                      if (dragInfo.kind === 'dir' && (hitDir === dragInfo.relPath || hitDir.startsWith(`${dragInfo.relPath}/`))) {
                        return
                      }
                      const curParent = dragInfo.relPath.includes('/') ? dragInfo.relPath.slice(0, dragInfo.relPath.lastIndexOf('/')) : ''
                      if (curParent === hitDir) return
                      void performTreeMove(dragInfo.absPath, hitDir)
                    }}
                    onKeyDown={ev => {
                      if (renameDraft || createDraft) return
                      if (!selectedTreeNode) return
                      if (ev.key === 'F2') {
                        ev.preventDefault()
                        setRenameDraft({
                          absPath: selectedTreeNode.absPath,
                          relPath: selectedTreeNode.relPath,
                          kind: selectedTreeNode.kind,
                          name: selectedTreeNode.name,
                        })
                      } else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'c') {
                        ev.preventDefault()
                        setTreeClipboard(selectedTreeNode)
                        store.showToast(isZh ? `已复制 ${selectedTreeNode.name}` : `Copied ${selectedTreeNode.name}`, 1500)
                      } else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'v' && treeClipboard) {
                        ev.preventDefault()
                        const destDir = selectedTreeNode.kind === 'dir'
                          ? selectedTreeNode.relPath
                          : (selectedTreeNode.relPath.includes('/') ? selectedTreeNode.relPath.slice(0, selectedTreeNode.relPath.lastIndexOf('/')) : '')
                        void performTreePaste(destDir)
                      } else if (ev.key === 'Delete' || ev.key === 'Backspace') {
                        ev.preventDefault()
                        setDeleteConfirm(selectedTreeNode)
                      }
                    }}
                  >
                    {createDraft ? (
                      <div className="dsh-lw-tree-create-row">
                        {createDraft.kind === 'dir' ? <FolderPlus size={12} style={{ color: 'var(--lw-accent)', flexShrink: 0 }} /> : <FilePlus size={12} style={{ color: 'var(--lw-accent)', flexShrink: 0 }} />}
                        <input
                          autoFocus
                          placeholder={
                            createDraft.kind === 'dir'
                              ? (isZh ? `新建文件夹${createDraft.dir ? ` (${createDraft.dir}/)` : ''}…` : 'Folder name…')
                              : (isZh ? `新建文件${createDraft.dir ? ` (${createDraft.dir}/)` : ''}…` : 'File name (e.g. sec.tex)…')
                          }
                          value={createDraft.name}
                          onChange={ev => setCreateDraft(prev => (prev ? { ...prev, name: ev.target.value } : null))}
                          onKeyDown={ev => {
                            if (ev.key === 'Enter') void submitCreateDraft()
                            if (ev.key === 'Escape') setCreateDraft(null)
                          }}
                          onBlur={() => {
                            if (!createDraft.name.trim()) setCreateDraft(null)
                          }}
                        />
                        <button
                          type="button"
                          className="dsh-lw-btn icon-only"
                          style={{ width: 20, height: 20 }}
                          onMouseDown={ev => { ev.preventDefault(); void submitCreateDraft() }}
                          title={isZh ? '确认创建 (Enter)' : 'Create (Enter)'}
                        >
                          <Check size={11} />
                        </button>
                        <button
                          type="button"
                          className="dsh-lw-btn icon-only"
                          style={{ width: 20, height: 20 }}
                          onMouseDown={ev => { ev.preventDefault(); setCreateDraft(null) }}
                          title={isZh ? '取消 (Esc)' : 'Cancel (Esc)'}
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ) : null}
                    {fileTree.length === 0 ? (
                      <div className="dsh-lw-sidepanel-empty">{tText(lang, 'noRootFile')}</div>
                    ) : (
                      <ScopedDirectoryTree
                        nodes={fileTree}
                        activeFile={activeFile}
                        selectedPath={selectedTreeNode?.absPath ?? null}
                        expandedDirs={expandedDirs}
                        dropTargetDir={dropTargetDir ?? internalDragTargetDir}
                        renameDraft={renameDraft}
                        resolveAbsForNode={resolveAbsForNode}
                        onToggleDir={dirPath => {
                          setSelectedTreeNode({
                            absPath: `${(snap?.paperDir || workspace).replace(/\/+$/, '')}/${dirPath.replace(/^\/+/, '')}`,
                            relPath: dirPath,
                            name: dirPath.split('/').pop() ?? dirPath,
                            kind: 'dir',
                          })
                          toggleDir(dirPath)
                        }}
                        onOpenFile={fp => {
                          const entry = snap?.files.find(f => f.path === fp)
                          if (entry) {
                            setSelectedTreeNode({
                              absPath: entry.path,
                              relPath: entry.relativePath,
                              name: entry.name,
                              kind: 'file',
                            })
                          }
                          if (isMediaVisiblePath(fp)) {
                            if (entry) setMediaPreview(entry)
                            return
                          }
                          void store.openFile(fp)
                        }}
                        onContextMenu={(ev, node) => {
                          ev.preventDefault()
                          ev.stopPropagation()
                          const abs = resolveAbsForNode(node)
                          setSelectedTreeNode({
                            absPath: abs,
                            relPath: node.type === 'dir' ? node.path : (node.file?.relativePath ?? node.name),
                            name: node.name,
                            kind: node.type,
                          })
                          setTreeCtxMenu({ x: ev.clientX, y: ev.clientY, node })
                        }}
                        onDragStartNode={(ev, node) => {
                          const abs = resolveAbsForNode(node)
                          const rel = node.type === 'dir' ? node.path : (node.file?.relativePath ?? node.name)
                          internalDragRef.current = { absPath: abs, relPath: rel, kind: node.type }
                          ev.dataTransfer.effectAllowed = 'move'
                          ev.dataTransfer.setData(INTERNAL_TREE_DRAG_MIME, abs)
                          ev.dataTransfer.setData('text/plain', rel)
                        }}
                        onDragEndNode={() => {
                          internalDragRef.current = null
                          setInternalDragTargetDir(null)
                        }}
                        onRenameChange={name => setRenameDraft(prev => (prev ? { ...prev, name } : null))}
                        onRenameCommit={() => { void commitRenameDraft() }}
                        onRenameCancel={() => setRenameDraft(null)}
                      />
                    )}
                    {dropTargetDir !== null ? (
                      <div className="dsh-lw-drop-banner">
                        {isZh
                          ? `释放文件以添加到 ${dropTargetDir ? `${dropTargetDir}/` : '论文根目录'}`
                          : `Drop files to add into ${dropTargetDir ? `${dropTargetDir}/` : 'paper root'}`}
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* OVERLEAF-STYLE HORIZONTAL GRIP RESIZER */}
                <div
                  className={`dsh-lw-rail-vsplitter ${resizingRailSplit ? 'dragging' : ''}`}
                  onMouseDown={startRailSplitResize}
                  onDoubleClick={() => setRailSplitRatio(0.5)}
                  title={isZh ? '拖拽调整目录树与下方功能区比例（双击恢复 1:1）' : 'Drag to resize file tree / outline split (double-click to reset)'}
                >
                  <span className="dsh-lw-rail-vsplitter-grip" />
                </div>

                {/* BOTTOM SECTION: Functional Panel (Outline / Commands / Symbols / Problems) */}
                <div className="dsh-lw-rail-section bottom" style={{ flex: `${1 - railSplitRatio} 1 0%` }}>
                  <div className="dsh-lw-rail-tabs">
                    {(['outline', 'recipes', 'snippets', 'problems'] as const).map(tab => (
                      <button
                        key={tab}
                        type="button"
                        className={bottomToolTab === tab ? 'active' : ''}
                        onClick={() => setBottomToolTab(tab)}
                        title={
                          tab === 'outline' ? (isZh ? '查看带层级编号的论文大纲目录' : 'Document outline')
                            : tab === 'recipes' ? (isZh ? '执行编译指令与清理/字数工具' : 'Build commands & tools')
                            : tab === 'snippets' ? (isZh ? '插入数学符号、公式与 TikZ 模板' : 'Math symbols & TikZ snippets')
                            : (isZh ? `查看编译与语法诊断问题 (${errorCount + warnCount})` : `Problems (${errorCount + warnCount})`)
                        }
                      >
                        <span>
                          {tab === 'outline' ? tText(lang, 'railOutline')
                            : tab === 'recipes' ? tText(lang, 'railRecipes')
                            : tab === 'snippets' ? tText(lang, 'railSnippets')
                            : tText(lang, 'railProblems')}
                        </span>
                        {tab === 'problems' && errorCount + warnCount > 0 ? (
                          <span className="dsh-lw-rail-dot" />
                        ) : null}
                      </button>
                    ))}
                  </div>
                  <div className="dsh-lw-rail-body">
                    {bottomToolTab === 'outline' ? (
                      (snap?.outline ?? []).length === 0 ? (
                        <div className="dsh-lw-sidepanel-empty">{tText(lang, 'noOutline')}</div>
                      ) : (
                        <OutlineTree
                          nodes={snap?.outline ?? []}
                          depth={0}
                          onSelect={node => {
                            void store.openFile(node.file, node.line, 0)
                            setScrollHeading({ title: node.label, seq: Date.now() })
                            if (state.config['view.outline.sync.viewer']) {
                              void store.synctexForward(node.file, node.line, 0)
                            }
                          }}
                        />
                      )
                    ) : null}

                    {bottomToolTab === 'recipes' ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        <button type="button" className="dsh-lw-list-item" onClick={() => { void triggerBuild('both') }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Play size={12} /> {tText(lang, 'buildBoth')}</span>
                        </button>
                        <button type="button" className="dsh-lw-list-item" onClick={() => { void triggerBuild('html') }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Play size={12} /> {tText(lang, 'buildHtml')} ({state.config['html.recipe']})</span>
                        </button>
                        <hr style={{ width: '100%', border: 'none', borderTop: '0.5px solid var(--lw-border)', margin: '6px 0' }} />
                        {recipes.map(r => (
                          <button key={r.name} type="button" className="dsh-lw-list-item" onClick={() => { void triggerBuild('pdf', r.name) }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Play size={12} /> {r.name}</span>
                          </button>
                        ))}
                        <hr style={{ width: '100%', border: 'none', borderTop: '0.5px solid var(--lw-border)', margin: '6px 0' }} />
                        <button type="button" className="dsh-lw-list-item" onClick={() => { void store.runClean() }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Trash2 size={13} /> {tText(lang, 'clean')}</span>
                        </button>
                        <button type="button" className="dsh-lw-list-item" onClick={() => { setDrawerOpen(true); setDrawerTab('tools'); void store.runWordCount() }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Calculator size={13} /> {tText(lang, 'wordcount')}</span>
                        </button>
                        <button type="button" className="dsh-lw-list-item" onClick={() => { setDrawerOpen(true); setDrawerTab('tools'); void store.runCheckCites() }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><BookOpen size={13} /> {tText(lang, 'checkcites')}</span>
                        </button>
                      </div>
                    ) : null}

                    {bottomToolTab === 'snippets' ? (
                      <SymbolTikzPanel
                        lang={lang}
                        onInsert={text => setInsertSnippet({ text, seq: Date.now() })}
                      />
                    ) : null}

                    {bottomToolTab === 'problems' ? (
                      allDiags.length === 0 ? (
                        <div className="dsh-lw-sidepanel-empty">{tText(lang, 'noDiagnostics')}</div>
                      ) : (
                        allDiags.map(d => (
                          <button
                            key={d.id}
                            type="button"
                            className="dsh-lw-list-item"
                            style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 3 }}
                            onClick={() => { void store.openFile(d.file, d.line, d.column ?? 0) }}
                          >
                            <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                              <span className={`dsh-lw-badge ${d.severity === 'error' ? 'error' : 'warn'}`}>{d.source}</span>
                              <span style={{ fontSize: 11, color: 'var(--lw-fg-tertiary)' }}>{d.file.split('/').pop()}:{d.line}</span>
                            </span>
                            <span style={{ fontSize: 11.5, color: 'var(--lw-fg-secondary)' }}>{d.message}</span>
                          </button>
                        ))
                      )
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}

            {activityTab === 'search' ? (
              <ProjectSearchPanel
                workspace={workspace}
                lang={lang}
                activeFile={activeFile}
                getBufferOverrides={getBufferOverrides}
                onJumpToMatch={(file, line, col) => {
                  if (!state.visiblePanes.latex) store.togglePane('latex')
                  void store.openFile(file, line, col)
                }}
                onReplaceAllInFiles={handleReplaceAllInFiles}
                onReplaceSingleMatch={handleReplaceSingleMatch}
                onClose={() => setRailOpenPersisted(false)}
              />
            ) : null}

            {activityTab === 'todos' ? (
              <TodoPanel
                workspace={workspace}
                lang={lang}
                items={todoItems}
                loading={todoLoading}
                onRefresh={() => { void refreshTodos() }}
                onJumpToTodo={(file, line, col) => {
                  if (!state.visiblePanes.latex) store.togglePane('latex')
                  void store.openFile(file, line, col)
                }}
                onClose={() => setRailOpenPersisted(false)}
              />
            ) : null}

            {activityTab === 'notes' ? (
              <div className="dsh-lw-sidepanel">
                <div className="dsh-lw-sidepanel-head">
                  <span className="dsh-lw-sidepanel-title">
                    {isZh ? `论文备注 (${openAnnotationsCount})` : `Notes (${openAnnotationsCount})`}
                  </span>
                  <button
                    type="button"
                    className="dsh-lw-btn icon-only"
                    style={{ width: 22, height: 22 }}
                    onClick={() => setRailOpenPersisted(false)}
                    title={isZh ? '关闭备注面板' : 'Close'}
                  >
                    <X size={13} />
                  </button>
                </div>
                <div className="dsh-lw-sidepanel-body" style={{ padding: '6px 8px' }}>
                  <div className="dsh-lw-notes-filter">
                    <button
                      type="button"
                      className={`dsh-lw-notes-pill ${noteFilter === 'open' ? 'active' : ''}`}
                      onClick={() => setNoteFilter('open')}
                    >
                      {isZh ? `待处理 (${openAnnotationsCount})` : `Open (${openAnnotationsCount})`}
                    </button>
                    <button
                      type="button"
                      className={`dsh-lw-notes-pill ${noteFilter === 'resolved' ? 'active' : ''}`}
                      onClick={() => setNoteFilter('resolved')}
                    >
                      {isZh ? '已完成' : 'Resolved'}
                    </button>
                    <button
                      type="button"
                      className={`dsh-lw-notes-pill ${noteFilter === 'all' ? 'active' : ''}`}
                      onClick={() => setNoteFilter('all')}
                    >
                      {isZh ? '全部' : 'All'}
                    </button>
                  </div>

                  {filteredAnnotations.length === 0 ? (
                    <div className="dsh-lw-sidepanel-empty">
                      {isZh
                        ? '暂无备注。在 LaTeX / PDF / HTML 中选中文本点击「添加备注」，或让 AI 直接添加批注。备注仅保存在插件中，不会写入 PDF。'
                        : 'No annotations yet. Select text in LaTeX, PDF, or HTML and click "Add Note", or let AI add review notes.'}
                    </div>
                  ) : (
                    filteredAnnotations.map(ann => {
                      const base = ann.file.split('/').pop() ?? ann.file
                      const lineTag = ann.endLine > ann.line ? `L${ann.line}-L${ann.endLine}` : `L${ann.line}`
                      const noteQuotePayload: LatexQuotePayload = {
                        sourceView: 'latex',
                        workspace,
                        file: ann.file,
                        displayName: base,
                        startLine: ann.line,
                        endLine: ann.endLine,
                        text: `[备注 #${ann.id} (${ann.author})] ${ann.content}${ann.anchorText ? `\n原文: ${ann.anchorText}` : ''}`,
                      }
                      return (
                        <div
                          key={ann.id}
                          ref={el => {
                            if (el) noteCardRefs.current.set(ann.id, el)
                            else noteCardRefs.current.delete(ann.id)
                          }}
                          className={`dsh-lw-note-card ${ann.status === 'resolved' ? 'resolved' : ''} ${focusedNoteId === ann.id ? 'focused' : ''}`}
                        >
                          <div className="dsh-lw-note-card-head">
                            <span className={`dsh-lw-note-author ${ann.author}`}>
                              {ann.author === 'ai' ? <Bot size={10} /> : <User size={10} />}
                              <span>{ann.author === 'ai' ? 'AI' : (isZh ? '我' : 'Me')}</span>
                            </span>
                            <button
                              type="button"
                              className="dsh-lw-note-loc"
                              onClick={() => jumpToAnnotation(ann)}
                              title={ann.relativePath}
                            >
                              {base}:{lineTag}{ann.pdfPage ? ` · P${ann.pdfPage}` : ''}
                            </button>
                          </div>
                          {ann.anchorText ? (
                            <div className="dsh-lw-note-anchor" title={ann.anchorText}>
                              “{ann.anchorText}”
                            </div>
                          ) : null}
                          <div className="dsh-lw-note-body">{ann.content}</div>
                          <div className="dsh-lw-note-actions">
                            <button
                              type="button"
                              className="dsh-lw-btn icon-only"
                              style={{ width: 22, height: 22 }}
                              title={isZh ? '引用该备注到主对话' : 'Quote note to main chat'}
                              onClick={() => handleQuote(noteQuotePayload)}
                            >
                              <MessageSquareQuote size={12} />
                            </button>
                            <button
                              type="button"
                              className="dsh-lw-btn icon-only"
                              style={{ width: 22, height: 22 }}
                              title={isZh ? '引用该备注到侧边聊天' : 'Quote note to side chat'}
                              onClick={() => handleQuoteSideChat(noteQuotePayload)}
                            >
                              <MessagesSquare size={12} />
                            </button>
                            <button
                              type="button"
                              className="dsh-lw-btn icon-only"
                              style={{ width: 22, height: 22 }}
                              title={ann.status === 'open' ? (isZh ? '标记已完成' : 'Resolve') : (isZh ? '重新打开' : 'Reopen')}
                              onClick={() => {
                                if (ann.status === 'open' && focusedNoteId === ann.id) {
                                  setFocusedNoteId(null)
                                }
                                void store.resolveAnnotation(ann.id, ann.status === 'open' ? 'resolved' : 'open')
                              }}
                            >
                              {ann.status === 'open' ? <CheckCircle2 size={12} /> : <RotateCcw size={12} />}
                            </button>
                            <button
                              type="button"
                              className="dsh-lw-btn icon-only"
                              style={{ width: 22, height: 22 }}
                              title={isZh ? '删除备注' : 'Delete note'}
                              onClick={() => { void store.deleteAnnotation(ann.id) }}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            ) : null}
            {/* Compact Bottom-Left Root / Main File Selector Footer */}
            <div className="dsh-lw-rail-root-footer" title={snap?.rootFile || snap?.paperDir || workspace}>
              <span className="dsh-lw-rail-root-label">{isZh ? '主文件' : 'Main'}</span>
              {rootProjects.length > 1 ? (
                <select
                  className="dsh-lw-rail-root-select"
                  value={snap?.rootFile ?? ''}
                  onChange={ev => {
                    const val = ev.target.value
                    void store.setRootFile(val || null, Boolean(val))
                  }}
                  title={isZh ? '切换当前编译与预览的论文主文件 (.tex)' : 'Switch root .tex file'}
                >
                  {rootProjects.map(proj => (
                    <option key={proj.path} value={proj.path}>{proj.relativePath}</option>
                  ))}
                </select>
              ) : (
                <span className="dsh-lw-rail-root-static">
                  <FileText size={12} style={{ color: 'var(--lw-accent)', flexShrink: 0 }} />
                  <span>{snap?.paperDirRelative && snap.paperDirRelative !== '.' ? `${snap.paperDirRelative}/${snap?.rootFile?.split('/').pop() ?? ''}` : (snap?.rootFile?.split('/').pop() ?? 'LaTeX')}</span>
                </span>
              )}
            </div>
          </aside>
          <div
            className={`dsh-lw-resizer dsh-lw-rail-seam open ${resizingRail ? 'dragging' : ''}`}
            onMouseDown={startRailResize}
            onDoubleClick={() => setRailWidth(236)}
            title={isZh ? '拖拽调整侧边栏宽度（双击恢复默认）' : 'Drag to resize sidebar (double-click to reset)'}
          >
            <span className="dsh-lw-rail-seam-grip top" aria-hidden="true" />
            <button
              type="button"
              className="dsh-lw-rail-seam-btn"
              onMouseDown={ev => ev.stopPropagation()}
              onDoubleClick={ev => ev.stopPropagation()}
              onClick={ev => {
                ev.stopPropagation()
                setRailOpenPersisted(false)
              }}
              title={isZh ? '收起侧边栏' : 'Collapse Sidebar'}
              aria-label={isZh ? '收起侧边栏' : 'Collapse Sidebar'}
            >
              <ChevronLeft size={12} />
            </button>
            <span className="dsh-lw-rail-seam-grip bottom" aria-hidden="true" />
          </div>
          </>
        ) : (
          <div className="dsh-lw-rail-seam collapsed">
            <button
              type="button"
              className="dsh-lw-rail-seam-btn"
              onClick={() => setRailOpenPersisted(true)}
              title={isZh ? '展开侧边栏' : 'Expand Sidebar'}
              aria-label={isZh ? '展开侧边栏' : 'Expand Sidebar'}
            >
              <ChevronRight size={12} />
            </button>
          </div>
        )}

        {/* Center/Right Multi-Pane Viewports + Slim Bottom Drawer */}
        <div className="dsh-lw-workspace-area">
          <div
            ref={panesRef}
            className="dsh-lw-panes"
            data-resizing={resizingIdx !== null || resizingRail || resizingRailSplit ? 'true' : undefined}
          >
            {activePanes.map((paneKey, idx) => {
              const weight = state.paneWeights[paneKey]
              const nextKey = activePanes[idx + 1]
              return (
                <Fragment key={paneKey}>
                  <div
                    className="dsh-lw-pane"
                    style={{ flex: `${weight} 1 0%` }}
                  >
                    {paneKey === 'latex' ? renderLatexPane() : null}
                    {paneKey === 'html' ? (
                      visible ? (
                        <HtmlPreviewPane
                          workspace={workspace}
                          htmlPath={snap?.build.htmlPath}
                          htmlExists={Boolean(snap?.build.htmlExists)}
                          htmlRev={state.htmlRev}
                          theme={effectivePreviewTheme}
                          translationEnabled={state.translationEnabled}
                          synctexKeybinding={pdfHtmlSyncKeybinding}
                          outline={snap?.outline ?? []}
                          scrollHeading={scrollHeading}
                          syncToHtml={htmlSyncTarget}
                          clearTranslateHighlightSeq={clearHtmlHighlightSeq}
                          lang={lang}
                          onBuildHtml={() => { void triggerBuild('html') }}
                          onJumpToSource={(file, line) => { void store.openFile(file, line, 0) }}
                          onHtmlSync={anchor => { void handleHtmlSync(anchor) }}
                          onQuote={handleQuote}
                          onQuoteSideChat={handleQuoteSideChat}
                          onAnnotate={openNoteFromHtml}
                          onTranslateRequest={handleTranslateHtmlRequest}
                        />
                      ) : (
                        <div className="dsh-lw-empty">{isZh ? 'HTML 预览已休眠以节省内存' : 'HTML preview suspended while hidden'}</div>
                      )
                    ) : null}
                    {paneKey === 'pdf' ? (
                      visible ? (
                        <PdfPreviewPane
                          workspace={workspace}
                          pdfPath={snap?.build.pdfPath}
                          pdfExists={Boolean(snap?.build.pdfExists)}
                          pdfRev={state.pdfRev}
                          theme={effectivePreviewTheme}
                          translationEnabled={state.translationEnabled}
                          synctexKeybinding={pdfHtmlSyncKeybinding}
                          syncForward={state.syncForward}
                          translateHighlight={pdfTranslateHighlight}
                          clearTranslateHighlightSeq={clearPdfHighlightSeq}
                          sharedPdfState={state.pdfSyncState}
                          instanceId={surface}
                          onPublishPdfState={next => store.publishPdfSyncState(next)}
                          lang={lang}
                          onBuildPdf={() => { void triggerBuild('pdf') }}
                          onReverseSync={handleReverseSync}
                          onQuote={handleQuote}
                          onQuoteSideChat={handleQuoteSideChat}
                          onAnnotate={openNoteFromPdf}
                          onTranslateRequest={handleTranslatePdfRequest}
                          onRevealPdf={targetPdf => {
                            void latexApi.revealInFileManager(workspace, targetPdf).catch(err => {
                              store.showToast(err instanceof Error ? err.message : String(err), 2400)
                            })
                          }}
                        />
                      ) : (
                        <div className="dsh-lw-empty">{isZh ? 'PDF 预览已休眠以节省内存' : 'PDF preview suspended while hidden'}</div>
                      )
                    ) : null}
                  </div>
                  {nextKey ? (
                    <div
                      className={`dsh-lw-resizer ${resizingIdx === idx ? 'dragging' : ''}`}
                      onMouseDown={ev => startPaneResize(ev, paneKey, nextKey, idx, activePanes)}
                      onDoubleClick={() => store.resetPaneWeights()}
                      title={isZh ? '拖拽调整视图宽度（双击均分）' : 'Drag to resize panes (double-click to reset)'}
                    />
                  ) : null}
                </Fragment>
              )
            })}
          </div>

          {/* Slim Collapsible Bottom Status & Diagnostics Drawer */}
          <div className="dsh-lw-drawer">
            <div className="dsh-lw-drawer-bar" onClick={() => setDrawerOpen(v => !v)}>
              {drawerOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              <button
                type="button"
                className={`dsh-lw-btn ${drawerOpen && drawerTab === 'diagnostics' ? 'active' : ''}`}
                style={{ height: 20, padding: '0 6px', fontSize: 11.5 }}
                onClick={ev => { ev.stopPropagation(); setDrawerOpen(true); setDrawerTab('diagnostics') }}
                title={isZh ? '展开或查看编译错误与警告列表' : 'Show compiler errors & warnings'}
              >
                <AlertCircle size={11} />
                <span>{tText(lang, 'drawerDiagnostics')}</span>
                {errorCount > 0 ? <span className="dsh-lw-badge error">{errorCount}</span> : null}
                {warnCount > 0 ? <span className="dsh-lw-badge warn">{warnCount}</span> : null}
              </button>
              <button
                type="button"
                className={`dsh-lw-btn ${drawerOpen && drawerTab === 'log' ? 'active' : ''}`}
                style={{ height: 20, padding: '0 6px', fontSize: 11.5 }}
                onClick={ev => { ev.stopPropagation(); setDrawerOpen(true); setDrawerTab('log') }}
                title={isZh ? '展开或查看完整编译输出日志' : 'Show full build logs'}
              >
                {tText(lang, 'drawerLog')}
              </button>
              <button
                type="button"
                className={`dsh-lw-btn ${drawerOpen && drawerTab === 'tools' ? 'active' : ''}`}
                style={{ height: 20, padding: '0 6px', fontSize: 11.5 }}
                onClick={ev => { ev.stopPropagation(); setDrawerOpen(true); setDrawerTab('tools') }}
                title={isZh ? '字数统计 (TeXcount) 与引用检查 (CheckCites)' : 'Word count & citation checker'}
              >
                {tText(lang, 'drawerTools')}
              </button>
              <div className="dsh-lw-spacer" />
              <button
                type="button"
                className={`dsh-lw-badge ${snap?.build.lastStatus === 'success' ? 'ok' : snap?.build.lastStatus === 'error' ? 'error' : ''}`}
                style={{ border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}
                onClick={ev => { ev.stopPropagation(); setDrawerOpen(true); setDrawerTab('log') }}
                title={isZh ? '点击查看编译日志' : 'Click to inspect compiler log'}
              >
                {snap?.build.lastStatus === 'building'
                  ? tText(lang, 'building')
                  : snap?.build.lastStatus === 'success'
                    ? `OK · ${snap.build.lastDurationMs ?? 0}ms`
                    : snap?.build.lastStatus === 'error'
                      ? 'Failed'
                      : 'Ready'}
              </button>
            </div>

            {drawerOpen ? (
              <div className="dsh-lw-drawer-content">
                {drawerTab === 'log' ? (
                  <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                    {state.logs.length > 0 ? state.logs.join('\n') : '(No compiler output yet)'}
                  </pre>
                ) : null}

                {drawerTab === 'diagnostics' ? (
                  allDiags.length === 0 ? (
                    <div style={{ color: 'var(--lw-fg-tertiary)' }}>{tText(lang, 'noDiagnostics')}</div>
                  ) : (
                    allDiags.map(d => (
                      <div
                        key={d.id}
                        style={{ padding: '3px 0', cursor: 'pointer', display: 'flex', gap: 8, alignItems: 'center' }}
                        onClick={() => { void store.openFile(d.file, d.line, d.column ?? 0) }}
                      >
                        <span className={`dsh-lw-badge ${d.severity === 'error' ? 'error' : 'warn'}`}>{d.severity}</span>
                        <span style={{ color: 'var(--lw-fg-tertiary)' }}>[{d.source}] {d.file.split('/').pop()}:{d.line}</span>
                        <span>{d.message}</span>
                      </div>
                    ))
                  )
                ) : null}

                {drawerTab === 'tools' ? (
                  <div className="dsh-lw-tools-panel">
                    <div className="dsh-lw-toolbar-group" style={{ flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="dsh-lw-btn subtle"
                        onClick={() => { void store.runWordCount() }}
                        title={isZh ? '运行 TeXcount 统计论文字数、标题与公式数量' : 'Run TeXcount word & math counter'}
                      >
                        <Calculator size={12} />
                        <span>{isZh ? '统计字数' : 'Word Count'}</span>
                      </button>
                      <button
                        type="button"
                        className="dsh-lw-btn subtle"
                        onClick={() => { void store.runCheckCites() }}
                        title={isZh ? '运行 CheckCites 检查未使用或未定义的参考文献引用' : 'Check unused and undefined citations'}
                      >
                        <BookOpen size={12} />
                        <span>{isZh ? '检查引用' : 'Check Citations'}</span>
                      </button>
                      <button
                        type="button"
                        className="dsh-lw-btn subtle"
                        onClick={() => { void store.runClean() }}
                        title={isZh ? '清理 .aux / .log / .out 等编译临时文件' : 'Clean LaTeX auxiliary files'}
                      >
                        <Trash2 size={12} />
                        <span>{isZh ? '清理辅助文件' : 'Clean Aux Files'}</span>
                      </button>
                    </div>

                    {!state.wordcount && !state.checkcites ? (
                      <div className="dsh-lw-tools-empty">
                        {isZh
                          ? '点击上方按钮运行字数统计（TeXcount）或参考文献引用检查（CheckCites）。'
                          : 'Click above to run TeXcount word statistics or CheckCites citation audit.'}
                      </div>
                    ) : (
                      <div className="dsh-lw-tools-grid">
                        {state.wordcount ? (() => {
                          const wc = state.wordcount
                          const totalWords = wc.words + wc.headers + wc.captions
                          const totalMath = wc.mathInline + wc.mathDisplay
                          return (
                            <div className="dsh-lw-stat-card">
                              <div className="dsh-lw-stat-head">
                                <span className="dsh-lw-stat-title">
                                  <Calculator size={12} />
                                  <span>{isZh ? '字数统计' : 'Word Count'}</span>
                                  <span className="dsh-lw-stat-sub">TeXcount</span>
                                </span>
                                <span className="dsh-lw-stat-pill">
                                  {isZh ? `共 ${totalWords.toLocaleString()} 词 · ${totalMath} 公式` : `${totalWords.toLocaleString()} total · ${totalMath} math`}
                                </span>
                              </div>
                              <div className="dsh-lw-stat-metrics">
                                <div className="dsh-lw-metric-tile primary">
                                  <span className="dsh-lw-metric-val">{wc.words.toLocaleString()}</span>
                                  <span className="dsh-lw-metric-lbl">{isZh ? '正文字数' : 'Body Words'}</span>
                                </div>
                                <div className="dsh-lw-metric-tile">
                                  <span className="dsh-lw-metric-val">{wc.headers.toLocaleString()}</span>
                                  <span className="dsh-lw-metric-lbl">{isZh ? '标题字数' : 'Headers'}</span>
                                </div>
                                <div className="dsh-lw-metric-tile">
                                  <span className="dsh-lw-metric-val">{wc.captions.toLocaleString()}</span>
                                  <span className="dsh-lw-metric-lbl">{isZh ? '图表标题' : 'Captions'}</span>
                                </div>
                                <div className="dsh-lw-metric-tile">
                                  <span className="dsh-lw-metric-val">{wc.mathInline.toLocaleString()}</span>
                                  <span className="dsh-lw-metric-lbl">{isZh ? '行内公式' : 'Inline Math'}</span>
                                </div>
                                <div className="dsh-lw-metric-tile">
                                  <span className="dsh-lw-metric-val">{wc.mathDisplay.toLocaleString()}</span>
                                  <span className="dsh-lw-metric-lbl">{isZh ? '行间公式' : 'Display Math'}</span>
                                </div>
                              </div>
                            </div>
                          )
                        })() : null}

                        {state.checkcites ? (() => {
                          const cc = state.checkcites
                          const issueTotal = cc.unused.length + cc.undefinedCites.length
                          return (
                            <div className="dsh-lw-stat-card">
                              <div className="dsh-lw-stat-head">
                                <span className="dsh-lw-stat-title">
                                  <BookOpen size={12} />
                                  <span>{isZh ? '参考文献引用检查' : 'Citation Audit'}</span>
                                  <span className="dsh-lw-stat-sub">CheckCites</span>
                                </span>
                                <span className={`dsh-lw-stat-pill ${issueTotal === 0 ? 'ok' : 'warn'}`}>
                                  {issueTotal === 0
                                    ? (isZh ? '全部引用正常' : 'All Citations OK')
                                    : (isZh ? `发现 ${issueTotal} 处问题` : `${issueTotal} issue(s)`)}
                                </span>
                              </div>
                              <div className="dsh-lw-cite-rows">
                                <div className="dsh-lw-cite-row">
                                  <span className="dsh-lw-cite-label">
                                    {isZh ? `未使用文献 (${cc.unused.length})` : `Unused (${cc.unused.length})`}
                                  </span>
                                  {cc.unused.length === 0 ? (
                                    <span className="dsh-lw-cite-ok">
                                      <CheckCircle2 size={11} />
                                      <span>{isZh ? '无未引用条目' : 'None'}</span>
                                    </span>
                                  ) : (
                                    <div className="dsh-lw-cite-chips">
                                      {cc.unused.map(key => (
                                        <button
                                          key={`u:${key}`}
                                          type="button"
                                          className="dsh-lw-cite-chip unused"
                                          onClick={() => {
                                            void navigator.clipboard?.writeText(key).catch(() => {})
                                            store.showToast(isZh ? `已复制文献键：${key}` : `Copied cite key: ${key}`, 1600)
                                          }}
                                          title={isZh ? '点击复制文献键' : 'Click to copy key'}
                                        >
                                          {key}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                                <div className="dsh-lw-cite-row">
                                  <span className="dsh-lw-cite-label">
                                    {isZh ? `未定义引用 (${cc.undefinedCites.length})` : `Undefined (${cc.undefinedCites.length})`}
                                  </span>
                                  {cc.undefinedCites.length === 0 ? (
                                    <span className="dsh-lw-cite-ok">
                                      <CheckCircle2 size={11} />
                                      <span>{isZh ? '无缺失引用' : 'None'}</span>
                                    </span>
                                  ) : (
                                    <div className="dsh-lw-cite-chips">
                                      {cc.undefinedCites.map(key => (
                                        <button
                                          key={`m:${key}`}
                                          type="button"
                                          className="dsh-lw-cite-chip undef"
                                          onClick={() => {
                                            void navigator.clipboard?.writeText(key).catch(() => {})
                                            store.showToast(isZh ? `已复制缺失引用键：${key}` : `Copied undefined key: ${key}`, 1600)
                                          }}
                                          title={isZh ? '点击复制缺失引用键' : 'Click to copy key'}
                                        >
                                          {key}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          )
                        })() : null}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Floating Non-Shifting Micro Toast (only for quote/copy hints) */}
      {state.toast ? (
        <div className="dsh-lw-floating-toast">{state.toast}</div>
      ) : null}

      {/* Transparent Full-Viewport Drag Shield while dragging floating translation panel over iframes */}
      {translateCardDragging ? <div className="dsh-lw-drag-shield" /> : null}

      {/* Unified Floating Draggable Streaming Translation Card (LaTeX / PDF / HTML) */}
      {translateCard ? (
        <div
          ref={translateCardRef}
          className={`dsh-lw-translate-card ${translateCardDragging ? 'dragging' : ''}`}
          style={translateCardPos ? {
            left: `${translateCardPos.left}px`,
            top: `${translateCardPos.top}px`,
            bottom: 'auto',
            right: 'auto',
          } : undefined}
        >
          <div
            className="dsh-lw-translate-card-hdr"
            onMouseDown={startTranslateCardDrag}
            onDoubleClick={ev => {
              if (ev.target instanceof Element && ev.target.closest('button')) return
              setTranslateCardPos(null)
              saveTranslateCardPos(null)
            }}
            title={isZh ? '按住拖拽移动翻译面板（自动永久记忆位置，双击复位）' : 'Drag to move translation panel (position saved; double-click to reset)'}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              <GripHorizontal size={13} style={{ color: 'var(--lw-fg-tertiary)', flexShrink: 0 }} />
              <Languages size={13} style={{ color: 'var(--lw-accent)', flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {isZh ? '翻译' : 'Translation'} · {translateCard.sourceLabel}
                {translateCard.engine ? ` (${translateCard.engine}${translateCard.fallback ? ' 回退' : ''})` : ''}
              </span>
              {translateCard.streaming ? (
                <span className="dsh-lw-tr-stream-badge">
                  <Loader2 size={10} className="dsh-lw-spin" />
                  <span>{isZh ? '流式' : 'Live'}</span>
                </span>
              ) : null}
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
              {translateCard.sourceFile && translateCard.startLine ? (
                <button
                  type="button"
                  className="dsh-lw-btn subtle"
                  style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                  onClick={() => {
                    if (translateCard.sourceFile && translateCard.startLine) {
                      if (!state.visiblePanes.latex) store.togglePane('latex')
                      void store.openFile(translateCard.sourceFile, translateCard.startLine, 0)
                    }
                  }}
                  title={isZh ? '跳转到对应的 LaTeX 源码位置' : 'Jump to LaTeX source line'}
                >
                  {isZh ? '源码位置' : 'Source'}
                </button>
              ) : null}
              {translateCard.text ? (
                <>
                  <button
                    type="button"
                    className="dsh-lw-btn subtle"
                    style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                    onClick={() => setTranslateCard(prev => (prev ? { ...prev, showRaw: !prev.showRaw } : null))}
                    title={isZh ? '切换 LaTeX 渲染 / 源码视图' : 'Toggle rendered / raw LaTeX'}
                  >
                    {translateCard.showRaw ? (isZh ? '渲染' : 'Render') : (isZh ? '源码' : 'Raw')}
                  </button>
                  <button
                    type="button"
                    className="dsh-lw-btn subtle"
                    style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                    onClick={() => {
                      void navigator.clipboard?.writeText(translateCard.text ?? '').catch(() => {})
                      store.showToast(isZh ? '已复制译文' : 'Copied translation', 1500)
                    }}
                  >
                    {isZh ? '复制' : 'Copy'}
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className={`dsh-lw-btn icon-only ${translateCardPinned ? 'active' : ''}`}
                style={{ width: 22, height: 22 }}
                onClick={() => setTranslateCardPinned(p => !p)}
                title={translateCardPinned
                  ? (isZh ? '已固定（点击取消固定，外部点击可关闭）' : 'Pinned (click to unpin)')
                  : (isZh ? '固定翻译窗（点击外部不关闭）' : 'Pin translation popup')}
              >
                <Pin size={12} />
              </button>
              <button
                type="button"
                className="dsh-lw-btn icon-only"
                style={{ width: 22, height: 22 }}
                onClick={closeTranslateCard}
                title={isZh ? '关闭' : 'Close'}
              >
                <X size={12} />
              </button>
            </span>
          </div>
          <div className="dsh-lw-translate-card-body">
            {translateCard.loading && !translateCard.text ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--lw-fg-secondary)' }}>
                <Loader2 size={13} className="dsh-lw-spin" />
                <span>{isZh ? '正在流式翻译当前内容…' : 'Streaming translation…'}</span>
              </span>
            ) : translateCard.error ? (
              <span style={{ color: 'var(--lw-danger)' }}>{translateCard.error}</span>
            ) : translateCard.text ? (
              <>
                {translateCard.showRaw ? (
                  <div className="dsh-lw-tr-raw">{translateCard.text}</div>
                ) : (
                  <LatexTranslationContent text={translateCard.text} />
                )}
                {translateCard.streaming ? <span className="dsh-lw-tr-stream-cursor" aria-hidden="true" /> : null}
              </>
            ) : (
              isZh ? '（无译文结果）' : '(Empty translation)'
            )}
          </div>
        </div>
      ) : null}

      {/* Dual Side-Chat Target Picker (shown only when BOTH dsh-side-chat & dsh-better-sidebar are active and preference is 'ask') */}
      {pendingSideChatQuote ? (
        <div
          className="dsh-lw-sidechat-picker-backdrop"
          onClick={() => setPendingSideChatQuote(null)}
          onKeyDown={ev => { if (ev.key === 'Escape') setPendingSideChatQuote(null) }}
        >
          <div
            className="dsh-lw-sidechat-picker-card"
            role="dialog"
            aria-label={isZh ? '选择要引用的侧边聊天' : 'Choose Side Chat Target'}
            onClick={ev => ev.stopPropagation()}
          >
            <div className="dsh-lw-sidechat-picker-head">
              <span>{isZh ? '选择引用目标侧边聊天' : 'Choose Side Chat Target'}</span>
              <button
                type="button"
                className="dsh-lw-btn icon-only"
                style={{ width: 22, height: 22 }}
                onClick={() => setPendingSideChatQuote(null)}
                title={isZh ? '取消' : 'Cancel'}
              >
                <X size={13} />
              </button>
            </div>
            <div className="dsh-lw-sidechat-picker-preview">
              {pendingSideChatQuote.displayName}
              {pendingSideChatQuote.startLine ? `:L${pendingSideChatQuote.startLine}` : ''}
              {' · '}
              {pendingSideChatQuote.text.replace(/\s+/g, ' ').trim().slice(0, 72)}
            </div>
            <div className="dsh-lw-sidechat-picker-actions">
              <button
                type="button"
                className="dsh-lw-sidechat-picker-opt"
                onClick={() => handlePickSideChatTarget('side-chat')}
              >
                <div className="dsh-lw-sidechat-picker-opt-title">
                  {isZh ? '侧边对话 (dsh-side-chat)' : 'Side Chat (dsh-side-chat)'}
                </div>
                <div className="dsh-lw-sidechat-picker-opt-desc">
                  {isZh ? '支持原生蓝色引用芯片，自动打开右侧边对话并聚焦' : 'Native inline reference chip, auto-opens & focuses Side Chat'}
                </div>
              </button>
              <button
                type="button"
                className="dsh-lw-sidechat-picker-opt"
                onClick={() => handlePickSideChatTarget('better-sidebar')}
              >
                <div className="dsh-lw-sidechat-picker-opt-title">
                  {isZh ? '增强侧边栏聊天 (dsh-better-sidebar)' : 'Better Sidebar Chat (dsh-better-sidebar)'}
                </div>
                <div className="dsh-lw-sidechat-picker-opt-desc">
                  {isZh ? '自动打开增强侧边栏聊天面板并写入引用块' : 'Auto-opens Better Sidebar chat tab and inserts quote block'}
                </div>
              </button>
            </div>
            <label className="dsh-lw-sidechat-picker-remember">
              <input
                type="checkbox"
                checked={rememberSideChatChoice}
                onChange={e => setRememberSideChatChoice(e.target.checked)}
              />
              <span>{isZh ? '记住为默认侧边聊天（可在设置中改回每次询问）' : 'Remember as default (changeable in Settings)'}</span>
            </label>
          </div>
        </div>
      ) : null}

      {/* Floating AI Progress Orb: toggles DSH composer overlay on `tab`, or switches & focuses DSH chat on `standalone` */}
      {surface === 'tab' || surface === 'standalone' ? (
        <button
          type="button"
          className={`dsh-lw-ai-orb ${aiStatus?.running ? 'running' : ''} ${surface === 'tab' && state.composerVisible ? 'open' : ''}`}
          onClick={() => {
            if (surface === 'standalone') {
              onFocusComposer?.()
              store.showToast(isZh ? '已切回 DeepSeek Harness 对话输入框' : 'Focused DeepSeek Harness chat composer', 1800)
              return
            }
            const nextOpen = !state.composerVisible
            store.setComposerVisible(nextOpen)
            if (nextOpen) onFocusComposer?.()
          }}
          title={surface === 'standalone'
            ? (isZh ? '切回 DeepSeek Harness 并聚焦当前论文对话输入框' : 'Switch to DeepSeek Harness & focus chat composer')
            : (aiStatus?.running
              ? (isZh ? `AI 正在工作中 (${formatElapsed(aiStatus.elapsedSec)}) — 点击展开/收起对话输入框` : `AI working (${formatElapsed(aiStatus.elapsedSec)})`)
              : (isZh ? (state.composerVisible ? '收起对话输入框' : '展开 DSH 对话输入框') : 'Toggle DSH Chat Composer'))}
        >
          <span className="dsh-lw-ai-orb-ring" />
          <span className="dsh-lw-ai-orb-core">
            {aiStatus?.running ? (
              <Sparkles size={15} className="dsh-lw-orb-sparkle" />
            ) : surface === 'tab' && state.composerVisible ? (
              <X size={15} />
            ) : (
              <MessageSquare size={15} />
            )}
          </span>
          {aiStatus?.running ? (
            <span className="dsh-lw-ai-orb-label">
              {isZh ? 'AI' : 'AI'} · {formatElapsed(aiStatus.elapsedSec)}
            </span>
          ) : null}
          {!aiStatus?.running && aiStatus?.justFinished && (surface !== 'tab' || !state.composerVisible) ? (
            <span className="dsh-lw-ai-orb-done" />
          ) : null}
        </button>
      ) : null}

      {/* Standalone LaTeX History & Diff Modal */}
      {historyOpen ? (
        <HistoryDiffModal
          workspace={workspace}
          activeFile={activeFile}
          lang={lang}
          initialFileFilter={historyInitialFile}
          onClose={() => {
            setHistoryOpen(false)
            setHistoryInitialFile(null)
          }}
          onRestored={restoredFile => {
            if (!isMediaVisiblePath(restoredFile)) {
              void store.reloadFileFromDisk(restoredFile)
            }
          }}
          onOpenInlineDiff={entry => {
            void store.openInlineDiff(entry)
          }}
        />
      ) : null}

      {/* Inline Review Annotation Creation Modal */}
      {noteDraft ? (
        <div className="dsh-lw-modal-backdrop" onClick={() => setNoteDraft(null)}>
          <div className="dsh-lw-note-modal" onClick={ev => ev.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
                <MessageSquarePlus size={14} style={{ color: 'var(--lw-accent)' }} />
                <span>{isZh ? '添加论文备注' : 'Add Paper Annotation'}</span>
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--lw-fg-tertiary)', fontFamily: 'ui-monospace, monospace' }}>
                {noteDraft.file.split('/').pop()}:L{noteDraft.startLine}{noteDraft.endLine > noteDraft.startLine ? `-L${noteDraft.endLine}` : ''}
                {noteDraft.page ? ` · P${noteDraft.page}` : ''}
              </span>
            </div>
            {noteDraft.anchorText ? (
              <div className="dsh-lw-note-anchor" style={{ whiteSpace: 'normal', maxHeight: 54, overflow: 'hidden' }}>
                “{noteDraft.anchorText.slice(0, 180)}”
              </div>
            ) : null}
            <textarea
              className="dsh-lw-note-textarea"
              autoFocus
              value={noteDraft.body}
              onChange={ev => setNoteDraft(prev => (prev ? { ...prev, body: ev.target.value } : null))}
              onKeyDown={ev => {
                if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') {
                  ev.preventDefault()
                  void submitNoteDraft()
                }
              }}
              placeholder={isZh ? '输入备注或希望 AI 修改的意见（Cmd/Ctrl+Enter 保存，仅存于插件，不写入 PDF）…' : 'Write a note or instruction for AI (Cmd/Ctrl+Enter to save)…'}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="dsh-lw-btn subtle" onClick={() => setNoteDraft(null)}>
                {isZh ? '取消' : 'Cancel'}
              </button>
              <button
                type="button"
                className="dsh-lw-btn primary"
                disabled={!noteDraft.body.trim()}
                onClick={() => { void submitNoteDraft() }}
              >
                {isZh ? '保存备注' : 'Save Note'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {mediaPreview && workspace ? (() => {
        const assetUrl = `${API_ROUTES.fileAsset}?workspace=${encodeURIComponent(workspace)}&file=${encodeURIComponent(mediaPreview.path)}&t=${Math.floor(mediaPreview.mtimeMs || 0)}`
        const isImg = isImagePreviewPath(mediaPreview.path)
        const isPdf = isPdfPath(mediaPreview.path)
        const pdfViewerUrl = `${API_ROUTES.viewerHtml}?file=${encodeURIComponent(assetUrl)}&fit=page-fit&hideToolbar=1&modal=1&theme=${encodeURIComponent(effectivePreviewTheme)}`
        const includeSnippet = `\\includegraphics[width=\\linewidth]{${mediaPreview.relativePath}}`
        return (
          <div className="dsh-lw-modal-backdrop" onMouseDown={() => setMediaPreview(null)}>
            <div
              className="dsh-lw-history-modal"
              style={{ width: 'min(900px, 88vw)', height: 'min(760px, 86vh)' }}
              onMouseDown={ev => ev.stopPropagation()}
            >
              <div className="dsh-lw-history-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <DshFileTypeIcon path={mediaPreview.path} size={16} />
                  <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {mediaPreview.name}
                  </strong>
                  <span style={{ fontSize: 11.5, color: 'var(--lw-fg-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {mediaPreview.relativePath}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="dsh-lw-btn subtle"
                    style={{ height: 26 }}
                    onClick={() => {
                      void navigator.clipboard?.writeText(mediaPreview.relativePath)
                      store.showToast(isZh ? `已复制路径：${mediaPreview.relativePath}` : `Copied: ${mediaPreview.relativePath}`, 1800)
                    }}
                  >
                    <Copy size={12} />
                    <span>{isZh ? '复制路径' : 'Copy Path'}</span>
                  </button>
                  <button
                    type="button"
                    className="dsh-lw-btn primary"
                    style={{ height: 26 }}
                    onClick={() => {
                      setInsertSnippet({ text: includeSnippet, seq: Date.now() })
                      setMediaPreview(null)
                      store.showToast(isZh ? '已插入 \\includegraphics 到编辑器' : 'Inserted \\includegraphics', 2000)
                    }}
                  >
                    <span>{isZh ? '插入 \\includegraphics' : 'Insert \\includegraphics'}</span>
                  </button>
                  <button type="button" className="dsh-lw-btn icon-only" onClick={() => setMediaPreview(null)}>
                    <X size={15} />
                  </button>
                </div>
              </div>
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  overflow: 'auto',
                  background: 'var(--lw-bg-layer1)',
                  padding: isPdf ? 0 : 18,
                }}
              >
                {isImg ? (
                  <img
                    src={assetUrl}
                    alt={mediaPreview.name}
                    style={{
                      maxWidth: '100%',
                      maxHeight: '100%',
                      objectFit: 'contain',
                      borderRadius: 6,
                      boxShadow: '0 4px 18px rgba(0,0,0,0.18)',
                    }}
                  />
                ) : isPdf ? (
                  <iframe
                    src={pdfViewerUrl}
                    title={mediaPreview.name}
                    style={{ width: '100%', height: '100%', border: 'none' }}
                  />
                ) : (
                  <div style={{ textAlign: 'center', color: 'var(--lw-fg-secondary)', fontSize: 13, lineHeight: 1.7 }}>
                    <div style={{ marginBottom: 8 }}>
                      <DshFileTypeIcon path={mediaPreview.path} size={36} />
                    </div>
                    <div style={{ fontWeight: 600, color: 'var(--lw-fg)' }}>{mediaPreview.relativePath}</div>
                    <div>
                      {isZh
                        ? '该矢量/图像格式暂不支持浏览器直接预览，可点击上方按钮快速复制路径或插入 \\includegraphics。'
                        : 'Direct browser preview is not supported for this format. Use the buttons above to copy or insert.'}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )
      })() : null}

      {deleteConfirm ? (
        <div className="dsh-lw-modal-backdrop" onMouseDown={() => setDeleteConfirm(null)}>
          <div
            className="dsh-lw-confirm-modal"
            onMouseDown={ev => ev.stopPropagation()}
          >
            <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--lw-fg)', marginBottom: 8 }}>
              {deleteConfirm.kind === 'dir'
                ? (isZh ? '确认删除文件夹？' : 'Delete Folder?')
                : (isZh ? '确认删除文件？' : 'Delete File?')}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--lw-fg-secondary)', lineHeight: 1.55, marginBottom: 16 }}>
              {isZh
                ? `即将从磁盘永久删除「${deleteConfirm.relPath}」${deleteConfirm.kind === 'dir' ? '及其内部所有内容' : ''}，此操作无法撤销。`
                : `Permanently delete "${deleteConfirm.relPath}"${deleteConfirm.kind === 'dir' ? ' and all its contents' : ''}? This cannot be undone.`}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="dsh-lw-btn subtle"
                onClick={() => setDeleteConfirm(null)}
              >
                {isZh ? '取消' : 'Cancel'}
              </button>
              <button
                type="button"
                className="dsh-lw-btn danger"
                onClick={() => { void confirmDeleteEntry() }}
              >
                <Trash2 size={13} />
                <span>{isZh ? '确认删除' : 'Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {treeCtxMenu ? (() => {
        const node = treeCtxMenu.node
        const paperDir = snap?.paperDir || workspace
        const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)
        const revealLabel = isZh
          ? (isMac ? '在 Finder 中显示' : '在文件管理器中显示')
          : (isMac ? 'Reveal in Finder' : 'Reveal in File Manager')
        const copyPath = (text: string, msgZh: string, msgEn: string) => {
          void navigator.clipboard?.writeText(text).catch(() => {})
          store.showToast(isZh ? msgZh : msgEn, 1800)
        }
        const revealPath = (targetPath: string) => {
          void latexApi.revealInFileManager(workspace, targetPath).catch(err => {
            store.showToast(err instanceof Error ? err.message : String(err), 2600)
          })
        }

        const items: ContextMenuEntry[] = []
        if (!node) {
          items.push(
            {
              type: 'item',
              id: 'new-file-root',
              label: isZh ? '新建文件…' : 'New File…',
              icon: <FilePlus size={13} />,
              onSelect: () => setCreateDraft({ kind: 'file', dir: '', name: '' }),
            },
            {
              type: 'item',
              id: 'new-folder-root',
              label: isZh ? '新建文件夹…' : 'New Folder…',
              icon: <FolderPlus size={13} />,
              onSelect: () => setCreateDraft({ kind: 'dir', dir: '', name: '' }),
            },
            {
              type: 'item',
              id: 'upload-root',
              label: isZh ? '导入 / 上传文件…' : 'Import / Upload Files…',
              icon: <Upload size={13} />,
              onSelect: () => openFilePickerForDir(''),
            },
          )
          if (treeClipboard) {
            items.push(
              { type: 'separator', id: 'sep-root-paste' },
              {
                type: 'item',
                id: 'paste-root',
                label: isZh ? `粘贴「${treeClipboard.name}」到根目录` : `Paste "${treeClipboard.name}"`,
                icon: <ClipboardPaste size={13} />,
                shortcut: isMac ? '⌘V' : 'Ctrl+V',
                onSelect: () => { void performTreePaste('') },
              },
            )
          }
          items.push(
            { type: 'separator', id: 'sep-root-reveal' },
            {
              type: 'item',
              id: 'reveal-root',
              label: revealLabel,
              icon: <FolderOpen size={13} />,
              onSelect: () => revealPath(paperDir),
            },
          )
        } else if (node.type === 'dir') {
          const absDir = `${paperDir.replace(/\/+$/, '')}/${node.path.replace(/^\/+/, '')}`
          const isOpen = expandedDirs[node.path] ?? false
          items.push(
            {
              type: 'item',
              id: 'toggle-dir',
              label: isOpen ? (isZh ? '折叠目录' : 'Collapse Folder') : (isZh ? '展开目录' : 'Expand Folder'),
              icon: <FolderOpen size={13} />,
              onSelect: () => toggleDir(node.path),
            },
            {
              type: 'item',
              id: 'upload-to-dir',
              label: isZh ? '导入 / 上传文件到此目录…' : 'Import / Upload Files Here…',
              icon: <Upload size={13} />,
              onSelect: () => openFilePickerForDir(node.path),
            },
            {
              type: 'item',
              id: 'new-file-in-dir',
              label: isZh ? '在此目录新建文件…' : 'New File Here…',
              icon: <FilePlus size={13} />,
              onSelect: () => {
                setExpandedDirs(prev => ({ ...prev, [node.path]: true }))
                setCreateDraft({ kind: 'file', dir: node.path, name: '' })
              },
            },
            {
              type: 'item',
              id: 'new-folder-in-dir',
              label: isZh ? '在此目录新建子文件夹…' : 'New Folder Here…',
              icon: <FolderPlus size={13} />,
              onSelect: () => {
                setExpandedDirs(prev => ({ ...prev, [node.path]: true }))
                setCreateDraft({ kind: 'dir', dir: node.path, name: '' })
              },
            },
            { type: 'separator', id: 'sep-dir-edit' },
            {
              type: 'item',
              id: 'copy-dir',
              label: isZh ? '复制文件夹' : 'Copy Folder',
              icon: <Copy size={13} />,
              shortcut: isMac ? '⌘C' : 'Ctrl+C',
              onSelect: () => {
                setTreeClipboard({ absPath: absDir, relPath: node.path, name: node.name, kind: 'dir' })
                store.showToast(isZh ? `已复制 ${node.name}` : `Copied ${node.name}`, 1500)
              },
            },
            ...(treeClipboard ? [{
              type: 'item' as const,
              id: 'paste-into-dir',
              label: isZh ? `粘贴「${treeClipboard.name}」到此目录` : `Paste "${treeClipboard.name}" Here`,
              icon: <ClipboardPaste size={13} />,
              shortcut: isMac ? '⌘V' : 'Ctrl+V',
              onSelect: () => { void performTreePaste(node.path) },
            }] : []),
            {
              type: 'item',
              id: 'rename-dir',
              label: isZh ? '重命名' : 'Rename',
              icon: <Pencil size={13} />,
              shortcut: 'F2',
              onSelect: () => setRenameDraft({ absPath: absDir, relPath: node.path, kind: 'dir', name: node.name }),
            },
            {
              type: 'item',
              id: 'delete-dir',
              label: isZh ? '删除文件夹' : 'Delete Folder',
              icon: <Trash2 size={13} />,
              danger: true,
              onSelect: () => setDeleteConfirm({ absPath: absDir, relPath: node.path, name: node.name, kind: 'dir' }),
            },
            { type: 'separator', id: 'sep-dir-1' },
            {
              type: 'item',
              id: 'copy-rel',
              label: isZh ? '复制相对路径' : 'Copy Relative Path',
              icon: <Copy size={13} />,
              onSelect: () => copyPath(node.path, '已复制相对路径', 'Copied relative path'),
            },
            {
              type: 'item',
              id: 'copy-abs',
              label: isZh ? '复制绝对路径' : 'Copy Absolute Path',
              icon: <Copy size={13} />,
              onSelect: () => copyPath(absDir, '已复制绝对路径', 'Copied absolute path'),
            },
            { type: 'separator', id: 'sep-dir-2' },
            {
              type: 'item',
              id: 'reveal',
              label: revealLabel,
              icon: <FolderOpen size={13} />,
              onSelect: () => revealPath(absDir),
            },
          )
        } else if (node.file) {
          const f = node.file
          const parentRelDir = f.relativePath.includes('/') ? f.relativePath.slice(0, f.relativePath.lastIndexOf('/')) : ''
          const isMedia = isMediaVisiblePath(f.path)
          const isTex = /\.(?:tex|ltx|rtex)$/i.test(f.path)
          if (isMedia) {
            items.push(
              {
                type: 'item',
                id: 'preview-media',
                label: isZh ? '预览图片 / PDF' : 'Preview Media',
                icon: <Eye size={13} />,
                onSelect: () => setMediaPreview(f),
              },
              {
                type: 'item',
                id: 'insert-includegraphics',
                label: isZh ? '插入到 LaTeX (\\includegraphics)' : 'Insert \\includegraphics',
                icon: <ImagePlus size={13} />,
                onSelect: () => {
                  const snippet = `\\includegraphics[width=\\linewidth]{${f.relativePath}}`
                  if (!state.visiblePanes.latex) store.togglePane('latex')
                  setInsertSnippet({ text: snippet, seq: Date.now() })
                  store.showToast(isZh ? `已插入 ${f.relativePath}` : `Inserted ${f.relativePath}`, 1800)
                },
              },
            )
          } else {
            items.push({
              type: 'item',
              id: 'open-file',
              label: isZh ? '在编辑器中打开' : 'Open in Editor',
              icon: <FileCode2 size={13} />,
              onSelect: () => { void store.openFile(f.path) },
            })
            if (isTex && !f.isCurrentRoot) {
              items.push(
                {
                  type: 'item',
                  id: 'insert-input',
                  label: isZh ? '插入 \\input{...} 到当前位置' : 'Insert \\input{...}',
                  icon: <FileCode2 size={13} />,
                  onSelect: () => {
                    const cleanRel = f.relativePath.replace(/\.tex$/i, '')
                    if (!state.visiblePanes.latex) store.togglePane('latex')
                    setInsertSnippet({ text: `\\input{${cleanRel}}`, seq: Date.now() })
                    store.showToast(isZh ? `已插入 \\input{${cleanRel}}` : `Inserted \\input{${cleanRel}}`, 1800)
                  },
                },
                {
                  type: 'item',
                  id: 'set-root',
                  label: isZh ? '设为论文主文件 (Root)' : 'Set as Root .tex',
                  icon: <Pin size={13} />,
                  onSelect: () => { void store.setRootFile(f.path, true) },
                },
              )
            }
          }
          items.push(
            {
              type: 'item',
              id: 'view-file-history',
              label: isZh ? '查看此文件历史版本' : 'View File History',
              icon: <History size={13} />,
              onSelect: () => {
                setHistoryInitialFile(f.relativePath)
                setHistoryOpen(true)
              },
            },
            { type: 'separator', id: 'sep-file-edit' },
            {
              type: 'item',
              id: 'copy-file',
              label: isZh ? '复制文件' : 'Copy File',
              icon: <Copy size={13} />,
              shortcut: isMac ? '⌘C' : 'Ctrl+C',
              onSelect: () => {
                setTreeClipboard({ absPath: f.path, relPath: f.relativePath, name: f.name, kind: 'file' })
                store.showToast(isZh ? `已复制 ${f.name}` : `Copied ${f.name}`, 1500)
              },
            },
            ...(treeClipboard ? [{
              type: 'item' as const,
              id: 'paste-near-file',
              label: isZh ? `粘贴「${treeClipboard.name}」到此目录` : `Paste "${treeClipboard.name}" Here`,
              icon: <ClipboardPaste size={13} />,
              shortcut: isMac ? '⌘V' : 'Ctrl+V',
              onSelect: () => { void performTreePaste(parentRelDir) },
            }] : []),
            {
              type: 'item',
              id: 'rename-file',
              label: isZh ? '重命名' : 'Rename',
              icon: <Pencil size={13} />,
              shortcut: 'F2',
              onSelect: () => setRenameDraft({ absPath: f.path, relPath: f.relativePath, kind: 'file', name: f.name }),
            },
            {
              type: 'item',
              id: 'delete-file',
              label: isZh ? '删除文件' : 'Delete File',
              icon: <Trash2 size={13} />,
              danger: true,
              onSelect: () => setDeleteConfirm({ absPath: f.path, relPath: f.relativePath, name: f.name, kind: 'file' }),
            },
            { type: 'separator', id: 'sep-file-1' },
            {
              type: 'item',
              id: 'copy-rel',
              label: isZh ? '复制相对路径' : 'Copy Relative Path',
              icon: <Copy size={13} />,
              onSelect: () => copyPath(f.relativePath, '已复制相对路径', 'Copied relative path'),
            },
            {
              type: 'item',
              id: 'copy-abs',
              label: isZh ? '复制绝对路径' : 'Copy Absolute Path',
              icon: <Copy size={13} />,
              onSelect: () => copyPath(f.path, '已复制绝对路径', 'Copied absolute path'),
            },
            { type: 'separator', id: 'sep-file-2' },
            {
              type: 'item',
              id: 'reveal',
              label: revealLabel,
              icon: <FolderOpen size={13} />,
              onSelect: () => revealPath(f.path),
            },
          )
        }

        return (
          <ContextMenu
            x={treeCtxMenu.x}
            y={treeCtxMenu.y}
            items={items}
            onClose={() => setTreeCtxMenu(null)}
          />
        )
      })() : null}
    </div>
  )
}

/**
 * Overleaf-inspired Paper Directory Tree with crisp vertical indent guide lines
 * aligned beneath every expanded directory.
 */
function ScopedDirectoryTree({
  nodes,
  activeFile,
  selectedPath,
  expandedDirs,
  dropTargetDir,
  renameDraft,
  resolveAbsForNode,
  onToggleDir,
  onOpenFile,
  onContextMenu,
  onDragStartNode,
  onDragEndNode,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  depth = 0,
}: {
  nodes: DirTreeNode[]
  activeFile: string | null
  selectedPath: string | null
  expandedDirs: Record<string, boolean>
  dropTargetDir: string | null
  renameDraft: { absPath: string; relPath: string; kind: 'file' | 'dir'; name: string } | null
  resolveAbsForNode: (node: DirTreeNode) => string
  onToggleDir: (dirPath: string) => void
  onOpenFile: (filePath: string) => void
  onContextMenu?: (ev: React.MouseEvent, node: DirTreeNode) => void
  onDragStartNode?: (ev: React.DragEvent, node: DirTreeNode) => void
  onDragEndNode?: () => void
  onRenameChange?: (name: string) => void
  onRenameCommit?: () => void
  onRenameCancel?: () => void
  depth?: number
}) {
  return (
    <div className="dsh-lw-tree">
      {nodes.map(node => {
        const absPath = resolveAbsForNode(node)
        const isRenaming = renameDraft?.absPath === absPath
        const isSelected = selectedPath === absPath

        if (node.type === 'dir') {
          const isOpen = expandedDirs[node.path] ?? false
          const isDropTarget = dropTargetDir === node.path
          return (
            <div key={node.path} className="dsh-lw-tree-branch" data-lw-drop-dir={node.path}>
              {isRenaming ? (
                <div className="dsh-lw-tree-row dir renaming" data-lw-drop-dir={node.path}>
                  <span className="dsh-lw-tree-caret">
                    {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </span>
                  <DshFolderIcon open={isOpen} size={15} />
                  <input
                    className="dsh-lw-tree-rename-input"
                    autoFocus
                    value={renameDraft.name}
                    onFocus={ev => ev.currentTarget.select()}
                    onChange={ev => onRenameChange?.(ev.target.value)}
                    onKeyDown={ev => {
                      ev.stopPropagation()
                      if (ev.key === 'Enter') onRenameCommit?.()
                      else if (ev.key === 'Escape') onRenameCancel?.()
                    }}
                    onBlur={() => onRenameCommit?.()}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  draggable
                  className={`dsh-lw-tree-row dir ${isOpen ? 'open' : ''} ${isDropTarget ? 'drop-target' : ''} ${isSelected ? 'selected' : ''}`}
                  data-lw-drop-dir={node.path}
                  onClick={() => onToggleDir(node.path)}
                  onContextMenu={ev => onContextMenu?.(ev, node)}
                  onDragStart={ev => onDragStartNode?.(ev, node)}
                  onDragEnd={() => onDragEndNode?.()}
                  title={node.path}
                >
                  <span className="dsh-lw-tree-caret">
                    {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </span>
                  <DshFolderIcon open={isOpen} size={15} />
                  <span className="dsh-lw-tree-name">{node.name}</span>
                </button>
              )}
              {isOpen ? (
                <div className="dsh-lw-tree-children" data-lw-drop-dir={node.path}>
                  <ScopedDirectoryTree
                    nodes={node.children}
                    activeFile={activeFile}
                    selectedPath={selectedPath}
                    expandedDirs={expandedDirs}
                    dropTargetDir={dropTargetDir}
                    renameDraft={renameDraft}
                    resolveAbsForNode={resolveAbsForNode}
                    onToggleDir={onToggleDir}
                    onOpenFile={onOpenFile}
                    onContextMenu={onContextMenu}
                    onDragStartNode={onDragStartNode}
                    onDragEndNode={onDragEndNode}
                    onRenameChange={onRenameChange}
                    onRenameCommit={onRenameCommit}
                    onRenameCancel={onRenameCancel}
                    depth={depth + 1}
                  />
                </div>
              ) : null}
            </div>
          )
        }

        const f = node.file!
        const isActive = activeFile === f.path
        const parentRelDir = f.relativePath.includes('/') ? f.relativePath.slice(0, f.relativePath.lastIndexOf('/')) : ''
        if (isRenaming) {
          return (
            <div key={f.path} className="dsh-lw-tree-row file renaming" data-lw-drop-dir={parentRelDir}>
              <DshFileTypeIcon path={f.path} size={15} />
              <input
                className="dsh-lw-tree-rename-input"
                autoFocus
                value={renameDraft.name}
                onFocus={ev => {
                  const dotIdx = ev.currentTarget.value.lastIndexOf('.')
                  if (dotIdx > 0) ev.currentTarget.setSelectionRange(0, dotIdx)
                  else ev.currentTarget.select()
                }}
                onChange={ev => onRenameChange?.(ev.target.value)}
                onKeyDown={ev => {
                  ev.stopPropagation()
                  if (ev.key === 'Enter') onRenameCommit?.()
                  else if (ev.key === 'Escape') onRenameCancel?.()
                }}
                onBlur={() => onRenameCommit?.()}
              />
            </div>
          )
        }
        return (
          <button
            key={f.path}
            type="button"
            draggable
            className={`dsh-lw-tree-row file ${isActive ? 'active' : ''} ${isSelected && !isActive ? 'selected' : ''}`}
            data-lw-drop-dir={parentRelDir}
            onClick={() => onOpenFile(f.path)}
            onContextMenu={ev => onContextMenu?.(ev, node)}
            onDragStart={ev => onDragStartNode?.(ev, node)}
            onDragEnd={() => onDragEndNode?.()}
            title={f.relativePath}
          >
            <DshFileTypeIcon path={f.path} size={15} />
            <span className="dsh-lw-tree-name">{f.name}</span>
            {f.isCurrentRoot ? <span className="dsh-lw-badge root">Root</span> : null}
            {f.errorCount > 0 ? <span className="dsh-lw-badge error">{f.errorCount}</span> : null}
          </button>
        )
      })}
    </div>
  )
}

function OutlineTree({
  nodes,
  depth,
  onSelect,
}: {
  nodes: OutlineNode[]
  depth: number
  onSelect: (node: OutlineNode) => void
}) {
  return (
    <div className={depth > 0 ? 'dsh-lw-outline-children' : 'dsh-lw-outline-root'}>
      {nodes.map(node => (
        <div key={node.id} className="dsh-lw-outline-branch">
          <button
            type="button"
            className="dsh-lw-list-item dsh-lw-outline-item"
            onClick={() => onSelect(node)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0, overflow: 'hidden' }}>
              {node.number ? <span className="dsh-lw-outline-num">{node.number}</span> : null}
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{node.label}</span>
            </span>
            <span style={{ fontSize: 10.5, color: 'var(--lw-fg-tertiary)', flexShrink: 0 }}>L{node.line}</span>
          </button>
          {node.children.length > 0 ? (
            <OutlineTree nodes={node.children} depth={depth + 1} onSelect={onSelect} />
          ) : null}
        </div>
      ))}
    </div>
  )
}

function noopSubscribe(): () => void {
  return () => {}
}
function getNullState() {
  return null
}
