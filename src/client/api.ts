/**
 * Client HTTP + WebSocket API and shared per-workspace reactive store (`WorkspaceClientStore`).
 * Synchronizes multi-file buffers, activeFile, rootFile, paperDir, independent LaTeX/HTML/PDF
 * pane visibility toggles, collapsible bottom composer state, and SyncTeX across all DSH surfaces.
 */
import { API_ROUTES, ROUTE_PREFIX, WS_PATH, isMediaVisiblePath, isTexFamilyPath } from '../shared/routes.js'
import { DEFAULT_CONFIG } from '../shared/defaults.js'
import { buildExternalConflictDiff } from '../shared/line-diff.js'
import type {
  AnnotationAuthor,
  AnnotationCategory,
  AnnotationStatus,
  CheckCitesResult,
  CompletionEntry,
  DictionaryStatus,
  DictionaryWordEntry,
  DshModelGroup,
  ExternalQuoteRelayPayload,
  HostThemeSnapshot,
  HtmlSyncAnchor,
  HtmlSyncSourceResult,
  LatexAnnotation,
  LatexDiagnostic,
  LatexHistoryDiff,
  LatexHistoryEntry,
  LatexHistoryPruneResult,
  LatexHistoryStorageStats,
  LatexWorkshopConfig,
  NavigateHighlightPayload,
  PreviewTheme,
  ProjectSearchResponse,
  SideChatProviderId,
  StandaloneWindowBounds,
  SyncTexBackwardResult,
  SyncTexBox,
  SyncTexForwardResult,
  TodoCommentItem,
  ToolEnvCheck,
  TranslationEngineName,
  TranslationStreamChunk,
  ViewMode,
  VisiblePanes,
  WordCountResult,
  WorkspaceProjectSnapshot,
  WsServerEvent,
} from '../shared/types.js'

export interface OpenFileBuffer {
  path: string
  content: string
  savedContent: string
  mtimeMs: number
  dirty: boolean
  externalChanged: boolean
  loading: boolean
}

export interface JumpTarget {
  file: string
  line: number
  column: number
  seq: number
}

export interface SyncForwardEvent {
  pdfFile: string
  page: number
  x: number
  y: number
  h?: number
  v?: number
  width?: number
  height?: number
  boxes?: SyncTexBox[]
  seq: number
}

export interface AttentionHighlight {
  id: string
  file: string
  line: number
  endLine: number
  message?: string
  view: 'latex' | 'pdf' | 'html'
  seq: number
}

export interface InlineDiffSession {
  entry: LatexHistoryEntry
  diff: LatexHistoryDiff
  file: string
  mode?: 'history' | 'external-conflict'
}

export type PaneKey = 'latex' | 'html' | 'pdf'
export type PaneWeights = Record<PaneKey, number>
export type ActivityTabKey = 'files' | 'search' | 'todos' | 'notes'
export type BottomToolTabKey = 'outline' | 'recipes' | 'snippets' | 'problems'
export type DrawerTabKey = 'log' | 'diagnostics' | 'tools'

export interface EditorViewState {
  line: number
  col: number
  scrollTop: number
  scrollLeft: number
}

export interface SharedPdfSyncState {
  fitMode: 'page-fit' | 'page-width' | 'manual'
  scaleValue: string
  scrollMode?: number | null
  spreadMode?: number | null
  rotation?: number | null
  page?: number | null
  scrollTop?: number | null
  sourceId?: string
  seq: number
}

export const MIN_AUTO_SAVE_DELAY_MS = 200
export const MAX_AUTO_SAVE_DELAY_MS = 60_000
export const DEFAULT_AUTO_SAVE_DELAY_MS = 1000

export function clampAutoSaveDelay(raw: unknown): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : DEFAULT_AUTO_SAVE_DELAY_MS
  return Math.max(MIN_AUTO_SAVE_DELAY_MS, Math.min(MAX_AUTO_SAVE_DELAY_MS, n))
}

const DEFAULT_PANE_WEIGHTS: PaneWeights = { latex: 1, html: 1, pdf: 1 }

export function resolveHostWebSocketUrl(wsPath: string, baseOverride?: string): string {
  const transport = (globalThis as { __DSH_TRANSPORT__?: { streamBaseUrl?: string } }).__DSH_TRANSPORT__
  const hasExplicitBase = Boolean(baseOverride || (transport?.streamBaseUrl && transport.streamBaseUrl !== ''))
  const rawBase = baseOverride
    ?? ((transport?.streamBaseUrl && transport.streamBaseUrl !== '')
      ? transport.streamBaseUrl
      : (typeof window !== 'undefined' && window.location?.href)
        ? window.location.href
        : (typeof document !== 'undefined' && typeof document.baseURI === 'string' && document.baseURI !== '')
          ? document.baseURI
          : 'http://127.0.0.1/')
  const base = new URL(rawBase, 'http://127.0.0.1/')
  base.search = ''
  base.hash = ''
  const normalizedWsPath = wsPath.startsWith('/') ? wsPath : `/${wsPath}`
  const prefixIdx = base.pathname.indexOf(`${ROUTE_PREFIX}/`)
  if (prefixIdx >= 0) {
    base.pathname = `${base.pathname.slice(0, prefixIdx)}/`
  } else if (base.pathname === ROUTE_PREFIX) {
    base.pathname = '/'
  } else if (!hasExplicitBase) {
    // When running in a browser page without an explicit streamBaseUrl (e.g. SPA route or standalone page),
    // resolve from the origin root just like `fetch('/dsh-latex-workshop/...')`.
    base.pathname = '/'
  } else if (!base.pathname.endsWith('/')) {
    base.pathname += '/'
  }
  const target = new URL(normalizedWsPath.replace(/^\/+/, ''), base)
  target.protocol = target.protocol === 'https:' ? 'wss:' : 'ws:'
  return target.toString()
}

export interface WorkspaceUiState {
  workspace: string
  snapshot: WorkspaceProjectSnapshot | null
  config: LatexWorkshopConfig
  openFiles: string[]
  buffers: Record<string, OpenFileBuffer>
  activeFile: string | null
  visiblePanes: VisiblePanes
  paneWeights: PaneWeights
  splitRatio: number
  previewTheme: PreviewTheme
  translationEnabled: boolean
  composerVisible: boolean
  railOpen: boolean
  activityTab: ActivityTabKey
  bottomToolTab: BottomToolTabKey
  railWidth: number
  railSplitRatio: number
  expandedDirs: Record<string, boolean>
  selectedRecipe: string
  drawerOpen: boolean
  drawerTab: DrawerTabKey
  editorViewStates: Record<string, EditorViewState>
  pdfSyncState: SharedPdfSyncState | null
  pdfRev: number
  htmlRev: number
  logs: string[]
  jumpTarget: JumpTarget | null
  syncForward: SyncForwardEvent | null
  completions: {
    commands: CompletionEntry[]
    environments: CompletionEntry[]
    packages: CompletionEntry[]
    symbols: CompletionEntry[]
    snippets: CompletionEntry[]
    references: CompletionEntry[]
    citations: CompletionEntry[]
    files: CompletionEntry[]
  }
  wordcount: WordCountResult | null
  checkcites: CheckCitesResult | null
  annotations: LatexAnnotation[]
  attentionHighlight: AttentionHighlight | null
  inlineDiff: InlineDiffSession | null
  buildFlash: { kind: 'success' | 'error'; durationMs?: number; seq: number } | null
  toast: string | null
  loading: boolean
}

type Listener = () => void

export function viewModeToPanes(mode?: ViewMode): VisiblePanes {
  switch (mode) {
    case 'latex': return { latex: true, html: false, pdf: false }
    case 'html': return { latex: false, html: true, pdf: false }
    case 'pdf': return { latex: false, html: false, pdf: true }
    case 'latex-html': return { latex: true, html: true, pdf: false }
    case 'html-pdf': return { latex: false, html: true, pdf: true }
    case 'triple': return { latex: true, html: true, pdf: true }
    case 'latex-pdf':
    default:
      return { latex: true, html: false, pdf: true }
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, init)
  const data = (await resp.json().catch(() => ({}))) as T & { error?: string }
  if (!resp.ok) {
    throw new Error(data.error || `HTTP ${resp.status}`)
  }
  return data
}

export const latexApi = {
  getProject: (workspace: string, activeFile?: string) => {
    const qs = new URLSearchParams({ workspace })
    if (activeFile) qs.set('activeFile', activeFile)
    return fetchJson<WorkspaceProjectSnapshot>(`${API_ROUTES.project}?${qs.toString()}`)
  },
  setActiveFile: (workspace: string, activeFile: string) =>
    fetchJson<WorkspaceProjectSnapshot>(API_ROUTES.project, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, activeFile }),
    }),
  setRootFile: (workspace: string, rootFile: string | null, locked = true) =>
    fetchJson<WorkspaceProjectSnapshot>(API_ROUTES.rootSet, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, rootFile, locked }),
    }),
  readFile: (workspace: string, file: string) => {
    const qs = new URLSearchParams({ workspace, file })
    return fetchJson<{ path: string; content: string; mtimeMs: number }>(`${API_ROUTES.fileRead}?${qs.toString()}`)
  },
  writeFile: (workspace: string, file: string, content: string, build = false, autoSave = false) =>
    fetchJson<{ path: string; mtimeMs: number }>(API_ROUTES.fileWrite, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, file, content, build, autoSave }),
    }),
  uploadFiles: (
    workspace: string,
    targetDir: string | undefined,
    files: Array<{ name: string; contentBase64: string; overwrite?: boolean }>,
  ) =>
    fetchJson<{
      uploaded: Array<{ path: string; relativePath: string; bytes: number }>
      snapshot: WorkspaceProjectSnapshot
    }>(API_ROUTES.fileUpload, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, targetDir, files }),
    }),
  createProjectEntry: (
    workspace: string,
    targetDir: string | undefined,
    name: string,
    kind: 'file' | 'dir',
    content = '',
  ) =>
    fetchJson<{
      created: { path: string; relativePath: string; kind: 'file' | 'dir' }
      snapshot: WorkspaceProjectSnapshot
    }>(API_ROUTES.fileCreate, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, targetDir, name, kind, content }),
    }),
  renameProjectEntry: (workspace: string, targetPath: string, newName: string) =>
    fetchJson<{
      renamed: { oldPath: string; newPath: string; relativePath: string; kind: 'file' | 'dir' }
      snapshot: WorkspaceProjectSnapshot
    }>(API_ROUTES.fileRename, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, path: targetPath, newName }),
    }),
  moveProjectEntry: (workspace: string, sourcePath: string, targetDir?: string) =>
    fetchJson<{
      moved: { oldPath: string; newPath: string; relativePath: string; kind: 'file' | 'dir' }
      snapshot: WorkspaceProjectSnapshot
    }>(API_ROUTES.fileMove, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, sourcePath, targetDir }),
    }),
  copyProjectEntry: (workspace: string, sourcePath: string, targetDir?: string) =>
    fetchJson<{
      copied: { sourcePath: string; newPath: string; relativePath: string; kind: 'file' | 'dir' }
      snapshot: WorkspaceProjectSnapshot
    }>(API_ROUTES.fileCopy, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, sourcePath, targetDir }),
    }),
  deleteProjectEntry: (workspace: string, targetPath: string) =>
    fetchJson<{
      deleted: { deletedPath: string; kind: 'file' | 'dir' }
      snapshot: WorkspaceProjectSnapshot
    }>(API_ROUTES.fileDelete, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, path: targetPath }),
    }),
  revealInFileManager: (workspace: string, targetPath: string) =>
    fetchJson<{ ok: boolean; path: string }>(API_ROUTES.fileReveal, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, path: targetPath }),
    }),
  build: (workspace: string, opts: { target?: 'pdf' | 'html' | 'both'; recipeName?: string; htmlRecipeName?: string; rootFile?: string } = {}) =>
    fetchJson<{ success: boolean; error?: string; durationMs: number; diagnostics: LatexDiagnostic[] }>(API_ROUTES.build, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, ...opts }),
    }),
  stop: (workspace: string) =>
    fetchJson<{ ok: boolean }>(API_ROUTES.stop, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace }),
    }),
  clean: (workspace: string) =>
    fetchJson<{ removed: string[]; method: string }>(API_ROUTES.clean, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace }),
    }),
  lint: (workspace: string, file?: string) =>
    fetchJson<{ diagnostics: LatexDiagnostic[] }>(API_ROUTES.lint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, file }),
    }),
  format: (workspace: string, file: string, content: string) =>
    fetchJson<{ formatted: string; formatter: string; changed: boolean }>(API_ROUTES.format, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, file, content }),
    }),
  wordcount: (workspace: string) =>
    fetchJson<WordCountResult>(API_ROUTES.wordcount, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace }),
    }),
  checkcites: (workspace: string) =>
    fetchJson<CheckCitesResult>(API_ROUTES.checkcites, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace }),
    }),
  synctexForward: (workspace: string, file: string, line: number, column = 0) =>
    fetchJson<SyncTexForwardResult>(API_ROUTES.synctexForward, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, file, line, column }),
    }),
  synctexBackward: (workspace: string, page: number, x: number, y: number, pdfFile?: string) =>
    fetchJson<SyncTexBackwardResult>(API_ROUTES.synctexBackward, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, page, x, y, pdfFile }),
    }),
  syncHtmlToSource: (
    workspace: string,
    anchor: HtmlSyncAnchor,
    bufferOverrides?: Record<string, string>,
  ) =>
    fetchJson<HtmlSyncSourceResult>(API_ROUTES.syncHtmlToSource, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, anchor, bufferOverrides }),
    }),
  getCompletions: (workspace: string) => {
    const qs = new URLSearchParams({ workspace })
    return fetchJson<WorkspaceUiState['completions']>(`${API_ROUTES.completions}?${qs.toString()}`)
  },
  getConfig: (workspace?: string) => {
    const qs = workspace ? `?workspace=${encodeURIComponent(workspace)}` : ''
    return fetchJson<{ config: LatexWorkshopConfig; scope: string }>(`${API_ROUTES.config}${qs}`)
  },
  exportVsCodeConfig: (workspace?: string) => {
    const qs = new URLSearchParams({ format: 'vscode' })
    if (workspace) qs.set('workspace', workspace)
    return fetchJson<Record<string, unknown>>(`${API_ROUTES.config}?${qs.toString()}`)
  },
  saveConfig: async (patch: Partial<LatexWorkshopConfig>, scope: 'global' | 'workspace' = 'global', workspace?: string) => {
    const res = await fetchJson<{ config: LatexWorkshopConfig }>(API_ROUTES.config, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope, workspace, patch }),
    })
    syncStoresAfterConfigSave(res.config, scope, workspace)
    return res
  },
  importVsCodeConfig: async (settings: Record<string, unknown>, workspace?: string) => {
    const res = await fetchJson<{ config: LatexWorkshopConfig; importedKeys: string[] }>(API_ROUTES.configImport, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings, workspace }),
    })
    syncStoresAfterConfigSave(res.config, workspace ? 'workspace' : 'global', workspace)
    return res
  },
  testTranslation: (engine: TranslationEngineName, isFallback = false, configOverride?: Partial<LatexWorkshopConfig>, workspace?: string) =>
    fetchJson<{ ok: boolean; sample?: string; latencyMs: number; error?: string }>(API_ROUTES.translateTest, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine, isFallback, configOverride, workspace }),
    }),
  translateParts: (workspace: string, parts: string[]) =>
    fetchJson<{ engine: TranslationEngineName; targetLanguage: string; translatedParts: string[]; cached: boolean; fallback?: boolean }>(API_ROUTES.translate, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, parts }),
    }),
  translateTextStream: async (
    workspace: string,
    text: string,
    onChunk: (chunk: TranslationStreamChunk) => void,
    signal?: AbortSignal,
  ): Promise<TranslationStreamChunk> => {
    return readNdjsonTranslationStream(
      API_ROUTES.translate,
      { workspace, parts: [text], stream: true },
      onChunk,
      signal,
    )
  },
  translatePdfStream: async (
    payload: {
      workspace: string
      pdfFile: string
      page: number
      x: number
      y: number
      endPage?: number
      endX?: number
      endY?: number
      selectedText?: string
    },
    onChunk: (chunk: TranslationStreamChunk) => void,
    signal?: AbortSignal,
  ): Promise<TranslationStreamChunk> => {
    return readNdjsonTranslationStream(
      API_ROUTES.translatePdf,
      { ...payload, stream: true },
      onChunk,
      signal,
    )
  },
  popoutWindow: (payload: {
    workspace: string
    sessionId?: string
    lang?: 'zh' | 'en'
    theme?: 'dark' | 'light'
    themeSnapshot?: HostThemeSnapshot
    sideChatProviders?: SideChatProviderId[]
    origin?: string
  }) =>
    fetchJson<{
      ok: boolean
      mode: 'app-window' | 'browser'
      browserName: string
      url: string
      alreadyOpen?: boolean
      focused?: boolean
    }>(API_ROUTES.popout, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  syncHostTheme: (theme: HostThemeSnapshot, workspace?: string) =>
    fetchJson<{ ok: boolean; delivered: number }>(API_ROUTES.hostTheme, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, theme }),
    }).catch(() => ({ ok: false, delivered: 0 })),
  getHostTheme: () =>
    fetchJson<{ theme: HostThemeSnapshot | null }>(API_ROUTES.hostTheme, { cache: 'no-store' })
      .catch(() => ({ theme: null })),
  syncHostCapabilities: (sideChatProviders: SideChatProviderId[]) =>
    fetchJson<{ ok: boolean; sideChatProviders: SideChatProviderId[]; delivered: number }>(
      API_ROUTES.hostCapabilities,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sideChatProviders }),
      },
    ).catch(() => ({ ok: false, sideChatProviders, delivered: 0 })),
  getHostCapabilities: () =>
    fetchJson<{ sideChatProviders: SideChatProviderId[] }>(API_ROUTES.hostCapabilities)
      .catch(() => ({ sideChatProviders: [] as SideChatProviderId[] })),
  getPopoutBounds: (workspace?: string) => {
    const qs = workspace ? `?${new URLSearchParams({ workspace }).toString()}` : ''
    return fetchJson<{ bounds: StandaloneWindowBounds | null }>(`${API_ROUTES.popoutBounds}${qs}`)
      .catch(() => ({ bounds: null }))
  },
  focusDshSession: (
    workspace: string,
    sessionId?: string,
    target: 'composer' | 'sidechat' = 'composer',
    sideChatProvider?: SideChatProviderId,
  ) =>
    fetchJson<{ ok: boolean; delivered: number; activated?: boolean }>(API_ROUTES.focusDsh, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, sessionId, target, sideChatProvider }),
    }),
  envCheck: (workspace?: string) => {
    const qs = workspace ? `?${new URLSearchParams({ workspace }).toString()}` : ''
    return fetchJson<{ tools: ToolEnvCheck[] }>(`${API_ROUTES.envCheck}${qs}`)
  },
  listDshModels: (refresh = false) => {
    const qs = refresh ? '?refresh=1' : ''
    return fetchJson<{ providers: DshModelGroup[]; available: boolean; error?: string }>(`${API_ROUTES.dshModels}${qs}`)
  },
  dictionaryStatus: () => fetchJson<DictionaryStatus>(API_ROUTES.dictionaryStatus),
  dictionaryDownload: (url?: string) =>
    fetchJson<DictionaryStatus>(API_ROUTES.dictionaryDownload, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(url ? { url } : {}),
    }),
  dictionaryDelete: () =>
    fetchJson<DictionaryStatus>(API_ROUTES.dictionaryDelete, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }),
  dictionaryLookup: (q: string, limit = 25, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ q, limit: String(limit) })
    return fetchJson<{ items: DictionaryWordEntry[]; source: 'ecdict' | 'builtin' }>(
      `${API_ROUTES.dictionaryLookup}?${qs.toString()}`,
      { signal },
    )
  },
  dictionaryRecordUsage: (word: string, weight = 1) =>
    fetchJson<{ ok: boolean }>(API_ROUTES.dictionaryRecordUsage, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ word, weight }),
    }).catch(() => ({ ok: false })),
  dictionaryAiSuggest: (
    payload: {
      workspace?: string
      prefix: string
      context: string
      beforeContext?: string
      afterContext?: string
      lang?: string
      limit?: number
    },
    signal?: AbortSignal,
  ) =>
    fetchJson<{ items: DictionaryWordEntry[]; source: 'ai'; provider?: string; model?: string; cached?: boolean; error?: string; unavailable?: boolean }>(
      API_ROUTES.dictionaryAiSuggest,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      },
    ),
  aiComplete: (
    payload: {
      workspace: string
      file?: string
      prefix: string
      suffix: string
      line?: number
      column?: number
      immediate?: boolean
    },
    signal?: AbortSignal,
  ) =>
    fetchJson<{ completion: string; provider?: string; model?: string; cached?: boolean; matchedExact?: boolean; disabled?: boolean; unavailable?: boolean; aborted?: boolean; error?: string }>(
      API_ROUTES.aiComplete,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      },
    ),
  aiCompleteStream: async (
    payload: {
      workspace: string
      file?: string
      prefix: string
      suffix: string
      line?: number
      column?: number
      immediate?: boolean
    },
    onFrame: (frame: { completion: string; provider?: string; model?: string; cached?: boolean; matchedExact?: boolean; done?: boolean; error?: string; disabled?: boolean }) => void,
    signal?: AbortSignal,
  ): Promise<void> => {
    const res = await fetch(API_ROUTES.aiComplete, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, stream: true }),
      signal,
    })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    const ct = res.headers.get('content-type') || ''
    if (!ct.includes('ndjson') || !res.body) {
      const json = await res.json() as { completion?: string; provider?: string; model?: string; error?: string; disabled?: boolean }
      onFrame({ completion: json.completion ?? '', provider: json.provider, model: json.model, done: true, error: json.error, disabled: json.disabled })
      return
    }
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        let nl = buf.indexOf('\n')
        while (nl >= 0) {
          const line = buf.slice(0, nl).trim()
          buf = buf.slice(nl + 1)
          if (line) {
            try {
              onFrame(JSON.parse(line) as { completion: string; provider?: string; model?: string; done?: boolean; error?: string; disabled?: boolean })
            } catch { /* ignore malformed frame */ }
          }
          nl = buf.indexOf('\n')
        }
      }
      if (buf.trim()) {
        try {
          onFrame(JSON.parse(buf.trim()) as { completion: string; provider?: string; model?: string; done?: boolean; error?: string; disabled?: boolean })
        } catch { /* ignore */ }
      }
    } finally {
      reader.releaseLock()
    }
  },
  historyList: (workspace: string, file?: string) => {
    const qs = new URLSearchParams({ workspace })
    if (file) qs.set('file', file)
    return fetchJson<{ entries: LatexHistoryEntry[]; stats?: LatexHistoryStorageStats }>(`${API_ROUTES.historyList}?${qs.toString()}`)
  },
  historyCheckpoint: (workspace: string, file?: string, label?: string) =>
    fetchJson<{ entry: LatexHistoryEntry; stats?: LatexHistoryStorageStats }>(API_ROUTES.historyCheckpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, file, label }),
    }),
  historyLabel: (workspace: string, entryId: string, label: string) =>
    fetchJson<{ entry: LatexHistoryEntry; stats?: LatexHistoryStorageStats }>(API_ROUTES.historyLabel, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, entryId, label }),
    }),
  historyDiff: (workspace: string, baseId: string, targetId: string | 'current' = 'current', relativePath?: string) =>
    fetchJson<LatexHistoryDiff>(API_ROUTES.historyDiff, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, baseId, targetId, relativePath }),
    }),
  historyRestore: (workspace: string, entryId: string, opts?: { relativePath?: string; restoreAll?: boolean }) =>
    fetchJson<{ path: string; content: string; mtimeMs: number; restoredFiles?: string[] }>(API_ROUTES.historyRestore, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, entryId, ...opts }),
    }),
  historyPrune: (workspace: string, opts?: { keepLatestAuto?: number; maxAgeDays?: number; file?: string }) =>
    fetchJson<LatexHistoryPruneResult & { entries: LatexHistoryEntry[] }>(API_ROUTES.historyPrune, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, ...opts }),
    }),
  listAnnotations: (workspace: string, opts?: { file?: string; status?: AnnotationStatus | 'all' }) => {
    const qs = new URLSearchParams({ workspace })
    if (opts?.file) qs.set('file', opts.file)
    if (opts?.status) qs.set('status', opts.status)
    return fetchJson<{ annotations: LatexAnnotation[] }>(`${API_ROUTES.annotations}?${qs.toString()}`)
  },
  addAnnotation: (workspace: string, input: {
    file: string
    line: number
    endLine?: number
    anchorText?: string
    content: string
    author?: AnnotationAuthor
    category?: AnnotationCategory
    targetView?: 'latex' | 'pdf' | 'html'
    pdfPage?: number
  }) =>
    fetchJson<{ annotation: LatexAnnotation; annotations: LatexAnnotation[] }>(API_ROUTES.annotations, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, ...input }),
    }),
  resolveAnnotation: (workspace: string, id: string, status: AnnotationStatus = 'resolved') =>
    fetchJson<{ annotation: LatexAnnotation; annotations: LatexAnnotation[] }>(API_ROUTES.annotationResolve, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, id, status }),
    }),
  deleteAnnotation: (workspace: string, id: string) =>
    fetchJson<{ ok: boolean; annotations: LatexAnnotation[] }>(API_ROUTES.annotationDelete, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, id }),
    }),
  searchProject: (payload: {
    workspace: string
    query: string
    caseSensitive?: boolean
    regex?: boolean
    wholeWord?: boolean
    maxMatches?: number
    bufferOverrides?: Record<string, string>
  }) =>
    fetchJson<ProjectSearchResponse>(API_ROUTES.search, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  listTodos: (workspace: string, bufferOverrides?: Record<string, string>) =>
    fetchJson<{ items: TodoCommentItem[] }>(API_ROUTES.todos, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, bufferOverrides }),
    }),
  navigateHighlight: (workspace: string, payload: Omit<NavigateHighlightPayload, 'id' | 'workspace'>) =>
    fetchJson<{ ok: boolean; payload: NavigateHighlightPayload }>(API_ROUTES.navigate, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace, ...payload }),
    }),
}

export const HOST_THEME_CHANGE_EVENT = 'dsh-latex-host-theme'

const HOST_THEME_TOKEN_NAMES = [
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
] as const

const HOST_THEME_LW_FALLBACK_MAP: ReadonlyArray<readonly [string, string]> = [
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

function isDarkAttributeActive(el: Element | null | undefined, attr: string): boolean {
  if (!el) return false
  const val = el.getAttribute(attr)
  return val !== null && val.toLowerCase() !== 'false'
}

export function detectHostDarkTheme(): boolean {
  if (typeof document === 'undefined') return false
  const root = document.documentElement
  const body = document.body
  if (
    isDarkAttributeActive(root, 'data-ds-dark-theme')
    || isDarkAttributeActive(body, 'data-ds-dark-theme')
    || root.classList.contains('dark')
    || body?.classList.contains('dark')
    || root.getAttribute('data-theme') === 'dark'
    || body?.getAttribute('data-theme') === 'dark'
  ) {
    return true
  }
  const rootColorScheme = root.style?.colorScheme?.trim().toLowerCase()
  const themeSource = root.getAttribute('data-ds-theme-source')?.trim().toLowerCase()
  if (
    root.getAttribute('data-ds-dark-theme')?.toLowerCase() === 'false'
    || body?.getAttribute('data-ds-dark-theme')?.toLowerCase() === 'false'
    || root.getAttribute('data-theme') === 'light'
    || body?.getAttribute('data-theme') === 'light'
    || root.classList.contains('light')
    || body?.classList.contains('light')
    || rootColorScheme === 'light'
    || themeSource === 'light'
  ) {
    return false
  }
  if (rootColorScheme === 'dark' || themeSource === 'dark') {
    return true
  }
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-color-scheme: dark)').matches
}

export function captureHostThemeSnapshot(
  rootEl?: Element | null,
  darkOverride?: boolean,
): HostThemeSnapshot {
  const dark = typeof darkOverride === 'boolean' ? darkOverride : detectHostDarkTheme()
  const tokens: Record<string, string> = {}
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const el = rootEl ?? document.body ?? document.documentElement
    const cs = window.getComputedStyle(el)
    const bodyCs = document.body ? window.getComputedStyle(document.body) : cs
    const rootCs = window.getComputedStyle(document.documentElement)
    for (const name of HOST_THEME_TOKEN_NAMES) {
      const val =
        cs.getPropertyValue(name).trim() ||
        bodyCs.getPropertyValue(name).trim() ||
        rootCs.getPropertyValue(name).trim()
      if (val) tokens[name] = val
    }
    for (const [dswName, lwName] of HOST_THEME_LW_FALLBACK_MAP) {
      if (!tokens[dswName]) {
        const val = cs.getPropertyValue(lwName).trim()
        if (val) tokens[dswName] = val
      }
    }
  }
  return { dark, tokens }
}

export function serializeHostThemeSnapshot(snapshot: HostThemeSnapshot): string {
  const sortedEntries = Object.entries(snapshot.tokens ?? {})
    .filter(([, v]) => typeof v === 'string' && v.trim().length > 0)
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify({ dark: Boolean(snapshot.dark), tokens: sortedEntries })
}

export function resolvePreviewTheme(
  theme: PreviewTheme,
  hostDark: boolean = detectHostDarkTheme(),
): 'normal' | 'dark' | 'sepia' {
  if (theme === 'auto') {
    return hostDark ? 'dark' : 'normal'
  }
  if (theme === 'dark' || theme === 'sepia' || theme === 'normal') {
    return theme
  }
  return hostDark ? 'dark' : 'normal'
}

export function subscribeHostDarkTheme(onChange: (dark: boolean) => void): () => void {
  if (typeof document === 'undefined') return () => {}
  let last = detectHostDarkTheme()
  const emit = (next: boolean): void => {
    if (next !== last) {
      last = next
      onChange(next)
    }
  }
  const check = (): void => {
    emit(detectHostDarkTheme())
  }
  const attrFilter = ['data-ds-dark-theme', 'data-ds-theme-source', 'data-theme', 'class', 'style']
  const obs = typeof MutationObserver !== 'undefined'
    ? new MutationObserver(check)
    : null
  if (obs) {
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: attrFilter,
    })
    if (document.body) {
      obs.observe(document.body, {
        attributes: true,
        attributeFilter: attrFilter,
      })
    }
  }
  const mq = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null
  const onMq = (): void => check()
  mq?.addEventListener?.('change', onMq)
  const onHostThemeEvent = (ev: Event): void => {
    const detail = (ev as CustomEvent<{ dark?: boolean } | undefined>).detail
    if (detail && typeof detail.dark === 'boolean') {
      emit(detail.dark)
    } else {
      check()
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener(HOST_THEME_CHANGE_EVENT, onHostThemeEvent)
  }
  return () => {
    obs?.disconnect()
    mq?.removeEventListener?.('change', onMq)
    if (typeof window !== 'undefined') {
      window.removeEventListener(HOST_THEME_CHANGE_EVENT, onHostThemeEvent)
    }
  }
}

class WorkspaceClientStore {
  private state: WorkspaceUiState
  private listeners = new Set<Listener>()
  private navigateListeners = new Set<(payload: NavigateHighlightPayload) => void>()
  private externalQuoteListeners = new Set<(payload: {
    sessionId?: string
    target: 'composer' | 'sidechat'
    sideChatProvider?: SideChatProviderId
    quote: ExternalQuoteRelayPayload
  }) => void>()
  private ws: WebSocket | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private seq = 1
  private initialized = false
  private toastTimer: ReturnType<typeof setTimeout> | null = null
  private buildFlashTimer: ReturnType<typeof setTimeout> | null = null
  private persistTimer: ReturnType<typeof setTimeout> | null = null
  private idleDisconnectTimer: ReturnType<typeof setTimeout> | null = null
  private autoSaveTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private savingFiles = new Set<string>()
  private resyncInFlight = new Set<string>()
  private windowListenersAttached = false
  private wsConnectedOnce = false
  private standaloneHostShutdown = false
  private standaloneDisconnectProbes = 0
  private restoredOpenFiles: string[] = []
  private restoredActiveFile: string | null = null
  private hadSavedPreviewTheme = false
  private hadSavedTranslationEnabled = false

  constructor(workspace: string) {
    const saved = readPersistedLayout(workspace)
    this.hadSavedPreviewTheme = Boolean(saved?.previewTheme)
    this.hadSavedTranslationEnabled = typeof saved?.translationEnabled === 'boolean'
    const initialPanes: VisiblePanes = saved?.visiblePanes
      ?? (saved?.viewMode ? viewModeToPanes(saved.viewMode) : { latex: true, html: false, pdf: true })

    this.restoredOpenFiles = Array.isArray(saved?.openFiles)
      ? saved.openFiles.filter((f): f is string => typeof f === 'string' && f.length > 0)
      : []
    this.restoredActiveFile = typeof saved?.activeFile === 'string' && saved.activeFile.length > 0
      ? saved.activeFile
      : null

    this.state = {
      workspace,
      snapshot: null,
      config: structuredClone(DEFAULT_CONFIG),
      openFiles: [],
      buffers: {},
      activeFile: null,
      visiblePanes: initialPanes,
      paneWeights: normalizePaneWeights(saved?.paneWeights),
      splitRatio: saved?.splitRatio ?? 0.5,
      previewTheme: saved?.previewTheme ?? 'auto',
      translationEnabled: saved?.translationEnabled ?? false,
      composerVisible: false,
      railOpen: typeof saved?.railOpen === 'boolean' ? saved.railOpen : true,
      activityTab: isValidActivityTab(saved?.activityTab) ? saved.activityTab : 'files',
      bottomToolTab: isValidBottomToolTab(saved?.bottomToolTab) ? saved.bottomToolTab : 'outline',
      railWidth: typeof saved?.railWidth === 'number' && Number.isFinite(saved.railWidth)
        ? Math.max(168, Math.min(460, saved.railWidth))
        : 236,
      railSplitRatio: typeof saved?.railSplitRatio === 'number' && Number.isFinite(saved.railSplitRatio)
        ? Math.max(0.24, Math.min(0.82, saved.railSplitRatio))
        : 0.54,
      expandedDirs: saved?.expandedDirs && typeof saved.expandedDirs === 'object' ? { ...saved.expandedDirs } : {},
      selectedRecipe: typeof saved?.selectedRecipe === 'string' ? saved.selectedRecipe : '',
      drawerOpen: typeof saved?.drawerOpen === 'boolean' ? saved.drawerOpen : false,
      drawerTab: isValidDrawerTab(saved?.drawerTab) ? saved.drawerTab : 'diagnostics',
      editorViewStates: saved?.editorViewStates && typeof saved.editorViewStates === 'object'
        ? { ...saved.editorViewStates }
        : {},
      pdfSyncState: null,
      pdfRev: 1,
      htmlRev: 1,
      logs: [],
      jumpTarget: null,
      syncForward: null,
      completions: { commands: [], environments: [], packages: [], symbols: [], snippets: [], references: [], citations: [], files: [] },
      wordcount: null,
      checkcites: null,
      annotations: [],
      attentionHighlight: null,
      inlineDiff: null,
      buildFlash: null,
      toast: null,
      loading: true,
    }
  }

  getSnapshot = (): WorkspaceUiState => this.state

  subscribe = (listener: Listener): (() => void) => {
    const wasIdle = this.listeners.size === 0
    this.cancelIdleDisconnect()
    this.listeners.add(listener)
    this.attachWindowLifecycleListeners()
    if (!this.initialized) {
      this.initialized = true
      void this.bootstrap()
    } else {
      if (!this.ws) {
        this.connectWs()
      }
      // Refresh latest global/workspace config whenever returning to the workbench (e.g. from Settings page)
      if (wasIdle) {
        void this.refreshConfig()
      }
    }
    return () => {
      this.listeners.delete(listener)
      this.scheduleIdleDisconnectIfUnused()
    }
  }

  async refreshConfig(): Promise<void> {
    try {
      const cfgRes = await latexApi.getConfig(this.state.workspace)
      this.applyConfigSnapshot(cfgRes.config)
    } catch {
      // Ignore transient refresh failures.
    }
  }

  applyConfigSnapshot(nextConfig: LatexWorkshopConfig): void {
    const prevHtmlTrans = Boolean(this.state.config['html.translation.enabled'])
    const nextHtmlTrans = Boolean(nextConfig['html.translation.enabled'])
    this.setState(s => ({
      ...s,
      config: nextConfig,
      translationEnabled: prevHtmlTrans !== nextHtmlTrans
        ? nextHtmlTrans
        : (!this.hadSavedTranslationEnabled ? nextHtmlTrans : s.translationEnabled),
    }))
    const mode = nextConfig['dsh.editor.autoSave'] ?? 'afterDelay'
    if (mode !== 'afterDelay') {
      this.clearAllAutoSaveTimers()
    } else {
      for (const [filePath, buf] of Object.entries(this.state.buffers)) {
        if (buf.dirty && !buf.externalChanged && !buf.loading) {
          this.scheduleAutoSave(filePath)
        }
      }
    }
  }

  private attachWindowLifecycleListeners(): void {
    if (this.windowListenersAttached || typeof window === 'undefined') return
    this.windowListenersAttached = true
    window.addEventListener('focus', () => {
      void this.syncOpenBuffersFromDisk()
    })
    window.addEventListener('blur', () => {
      if ((this.state.config['dsh.editor.autoSave'] ?? 'afterDelay') === 'onFocusChange') {
        void this.flushAutoSave()
      }
    })
    const closeStandaloneSocket = (): void => {
      if (!(window as { __DSH_LATEX_STANDALONE_EXPORTS__?: unknown }).__DSH_LATEX_STANDALONE_EXPORTS__) return
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer)
        this.reconnectTimer = null
      }
      if (this.ws) {
        const socket = this.ws
        this.ws = null
        try { socket.close(1000, 'standalone-unload') } catch { /* ignore */ }
      }
    }
    window.addEventListener('pagehide', closeStandaloneSocket)
    window.addEventListener('beforeunload', closeStandaloneSocket)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          void this.syncOpenBuffersFromDisk()
        } else if ((this.state.config['dsh.editor.autoSave'] ?? 'afterDelay') === 'onFocusChange') {
          void this.flushAutoSave()
        }
      })
    }
  }

  subscribeNavigate = (listener: (payload: NavigateHighlightPayload) => void): (() => void) => {
    this.cancelIdleDisconnect()
    this.navigateListeners.add(listener)
    if (!this.ws) this.connectWs()
    return () => {
      this.navigateListeners.delete(listener)
      this.scheduleIdleDisconnectIfUnused()
    }
  }

  subscribeExternalQuote = (
    listener: (payload: {
      sessionId?: string
      target: 'composer' | 'sidechat'
      sideChatProvider?: SideChatProviderId
      quote: ExternalQuoteRelayPayload
    }) => void,
  ): (() => void) => {
    this.cancelIdleDisconnect()
    this.externalQuoteListeners.add(listener)
    if (!this.ws) this.connectWs()
    return () => {
      this.externalQuoteListeners.delete(listener)
      this.scheduleIdleDisconnectIfUnused()
    }
  }

  private cancelIdleDisconnect(): void {
    if (this.idleDisconnectTimer) {
      clearTimeout(this.idleDisconnectTimer)
      this.idleDisconnectTimer = null
    }
  }

  private scheduleIdleDisconnectIfUnused(): void {
    if (this.listeners.size > 0 || this.navigateListeners.size > 0 || this.externalQuoteListeners.size > 0) return
    this.cancelIdleDisconnect()
    this.idleDisconnectTimer = setTimeout(() => {
      this.idleDisconnectTimer = null
      if (this.listeners.size > 0 || this.navigateListeners.size > 0 || this.externalQuoteListeners.size > 0) return
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer)
        this.reconnectTimer = null
      }
      if (this.ws) {
        const socket = this.ws
        this.ws = null
        try { socket.close() } catch { /* ignore */ }
      }
    }, 15_000)
  }

  private emit(): void {
    for (const l of this.listeners) l()
  }

  private setState(updater: (prev: WorkspaceUiState) => WorkspaceUiState): void {
    this.state = updater(this.state)
    this.emit()
  }

  showToast(msg: string, ms = 2600): void {
    if (this.toastTimer) clearTimeout(this.toastTimer)
    this.setState(s => ({ ...s, toast: msg }))
    this.toastTimer = setTimeout(() => {
      this.setState(s => ({ ...s, toast: null }))
    }, ms)
  }

  async bootstrap(): Promise<void> {
    this.connectWs()
    try {
      const [cfgRes, snap, comps, annRes] = await Promise.all([
        latexApi.getConfig(this.state.workspace),
        latexApi.getProject(this.state.workspace),
        latexApi.getCompletions(this.state.workspace).catch(() => this.state.completions),
        latexApi.listAnnotations(this.state.workspace).catch(() => ({ annotations: [] as LatexAnnotation[] })),
      ])
      this.setState(s => ({
        ...s,
        config: cfgRes.config,
        previewTheme: this.hadSavedPreviewTheme
          ? s.previewTheme
          : (cfgRes.config['view.pdf.theme'] ?? 'auto'),
        translationEnabled: this.hadSavedTranslationEnabled
          ? s.translationEnabled
          : Boolean(cfgRes.config['html.translation.enabled']),
        snapshot: snap,
        logs: snap.recentLogs,
        completions: comps,
        annotations: annRes.annotations,
        loading: false,
      }))
      const editablePaths = new Set(snap.files.filter(f => isTexFamilyPath(f.path)).map(f => f.path))
      const validRestoredTabs = this.restoredOpenFiles.filter(f => editablePaths.has(f))
      const preferredActive = (this.state.activeFile && editablePaths.has(this.state.activeFile) ? this.state.activeFile : null)
        ?? (this.restoredActiveFile && editablePaths.has(this.restoredActiveFile) ? this.restoredActiveFile : null)
        ?? validRestoredTabs[0]
        ?? (snap.activeFile && editablePaths.has(snap.activeFile) ? snap.activeFile : null)
        ?? (snap.rootFile && editablePaths.has(snap.rootFile) ? snap.rootFile : null)
        ?? snap.files.find(f => isTexFamilyPath(f.path))?.path
        ?? null
      if (validRestoredTabs.length > 0 && this.state.openFiles.length === 0) {
        this.setState(s => ({
          ...s,
          openFiles: preferredActive && !validRestoredTabs.includes(preferredActive)
            ? [...validRestoredTabs, preferredActive]
            : validRestoredTabs,
        }))
      }
      if (preferredActive) {
        await this.openFile(preferredActive)
      }
    } catch (err) {
      this.setState(s => ({ ...s, loading: false }))
      this.showToast(err instanceof Error ? err.message : String(err), 4000)
    }
  }

  async openFile(filePath: string, jumpLine?: number, jumpCol = 0): Promise<void> {
    if (!filePath || isMediaVisiblePath(filePath)) {
      return
    }
    const prevActive = this.state.activeFile
    if (
      prevActive &&
      prevActive !== filePath &&
      (this.state.config['dsh.editor.autoSave'] ?? 'afterDelay') === 'onFocusChange'
    ) {
      void this.flushAutoSave(prevActive)
    }
    const existing = this.state.buffers[filePath]
    this.setState(s => {
      const openFiles = s.openFiles.includes(filePath) ? s.openFiles : [...s.openFiles, filePath]
      const jumpTarget = jumpLine ? { file: filePath, line: jumpLine, column: jumpCol, seq: ++this.seq } : s.jumpTarget
      return {
        ...s,
        openFiles,
        activeFile: filePath,
        jumpTarget,
        buffers: existing
          ? s.buffers
          : {
              ...s.buffers,
              [filePath]: {
                path: filePath,
                content: '',
                savedContent: '',
                mtimeMs: 0,
                dirty: false,
                externalChanged: false,
                loading: true,
              },
            },
      }
    })

    latexApi.setActiveFile(this.state.workspace, filePath)
      .then(snap => this.setState(s => ({ ...s, snapshot: snap })))
      .catch(() => {})
    this.persistLayout()

    if (!existing || existing.loading) {
      try {
        const res = await latexApi.readFile(this.state.workspace, filePath)
        this.setState(s => ({
          ...s,
          buffers: {
            ...s.buffers,
            [filePath]: {
              path: filePath,
              content: res.content,
              savedContent: res.content,
              mtimeMs: res.mtimeMs,
              dirty: false,
              externalChanged: false,
              loading: false,
            },
          },
        }))
      } catch (err) {
        this.showToast(err instanceof Error ? err.message : String(err), 3500)
      }
    } else if (!existing.dirty) {
      void this.syncBufferFromDisk(filePath)
    }
  }

  closeFile(filePath: string): void {
    this.clearAutoSaveTimer(filePath)
    this.setState(s => {
      const openFiles = s.openFiles.filter(f => f !== filePath)
      const nextActive = s.activeFile === filePath ? (openFiles[openFiles.length - 1] ?? null) : s.activeFile
      return { ...s, openFiles, activeFile: nextActive }
    })
    this.persistLayout()
  }

  remapOpenPath(oldPath: string, newPath: string): void {
    const remap = (p: string): string => {
      if (p === oldPath) return newPath
      if (p.startsWith(`${oldPath}/`)) return `${newPath}${p.slice(oldPath.length)}`
      return p
    }
    this.setState(s => {
      const openFiles = Array.from(new Set(s.openFiles.map(remap)))
      const activeFile = s.activeFile ? remap(s.activeFile) : null
      const buffers: Record<string, OpenFileBuffer> = {}
      for (const [k, v] of Object.entries(s.buffers)) {
        const nk = remap(k)
        buffers[nk] = nk === k ? v : { ...v, path: nk }
      }
      const editorViewStates: Record<string, EditorViewState> = {}
      for (const [k, v] of Object.entries(s.editorViewStates)) {
        editorViewStates[remap(k)] = v
      }
      return { ...s, openFiles, activeFile, buffers, editorViewStates }
    })
    this.persistLayout()
  }

  removeOpenPath(deletedPath: string): void {
    const isAffected = (p: string): boolean => p === deletedPath || p.startsWith(`${deletedPath}/`)
    for (const key of [...this.autoSaveTimers.keys()]) {
      if (isAffected(key)) this.clearAutoSaveTimer(key)
    }
    this.setState(s => {
      const openFiles = s.openFiles.filter(f => !isAffected(f))
      const activeFile = s.activeFile && isAffected(s.activeFile)
        ? (openFiles[openFiles.length - 1] ?? null)
        : s.activeFile
      const buffers: Record<string, OpenFileBuffer> = {}
      for (const [k, v] of Object.entries(s.buffers)) {
        if (!isAffected(k)) buffers[k] = v
      }
      const editorViewStates: Record<string, EditorViewState> = {}
      for (const [k, v] of Object.entries(s.editorViewStates)) {
        if (!isAffected(k)) editorViewStates[k] = v
      }
      return { ...s, openFiles, activeFile, buffers, editorViewStates }
    })
    this.persistLayout()
  }

  private clearAutoSaveTimer(filePath: string): void {
    const existing = this.autoSaveTimers.get(filePath)
    if (existing) {
      clearTimeout(existing)
      this.autoSaveTimers.delete(filePath)
    }
  }

  private clearAllAutoSaveTimers(): void {
    for (const timer of this.autoSaveTimers.values()) clearTimeout(timer)
    this.autoSaveTimers.clear()
  }

  private scheduleAutoSave(filePath: string): void {
    const mode = this.state.config['dsh.editor.autoSave'] ?? 'afterDelay'
    if (mode !== 'afterDelay') {
      this.clearAutoSaveTimer(filePath)
      return
    }
    const buf = this.state.buffers[filePath]
    if (!buf || !buf.dirty || buf.externalChanged || buf.loading) {
      this.clearAutoSaveTimer(filePath)
      return
    }
    this.clearAutoSaveTimer(filePath)
    const delay = clampAutoSaveDelay(this.state.config['dsh.editor.autoSaveDelay'])
    const timer = setTimeout(() => {
      this.autoSaveTimers.delete(filePath)
      void this.performAutoSave(filePath)
    }, delay)
    this.autoSaveTimers.set(filePath, timer)
  }

  private async performAutoSave(filePath: string): Promise<void> {
    const buf = this.state.buffers[filePath]
    if (!buf || !buf.dirty || buf.externalChanged || buf.loading) return
    if (this.savingFiles.has(filePath)) {
      if ((this.state.config['dsh.editor.autoSave'] ?? 'afterDelay') === 'afterDelay') {
        this.scheduleAutoSave(filePath)
      }
      return
    }
    await this.saveFile(filePath, false, { autoSave: true })
  }

  async handleEditorBlur(filePath: string): Promise<void> {
    const mode = this.state.config['dsh.editor.autoSave'] ?? 'afterDelay'
    if (mode === 'off') return
    if (mode === 'onFocusChange' || this.autoSaveTimers.has(filePath)) {
      await this.flushAutoSave(filePath)
    }
  }

  async flushAutoSave(filePath?: string): Promise<void> {
    const targets = filePath ? [filePath] : Object.keys(this.state.buffers)
    for (const f of targets) {
      this.clearAutoSaveTimer(f)
      const buf = this.state.buffers[f]
      if (!buf || !buf.dirty || buf.externalChanged || buf.loading) continue
      await this.saveFile(f, false, { autoSave: true })
    }
  }

  updateBufferContent(filePath: string, content: string): void {
    let nextDirty = false
    let hasConflict = false
    this.setState(s => {
      const cur = s.buffers[filePath]
      if (!cur) return s
      nextDirty = content !== cur.savedContent
      hasConflict = cur.externalChanged
      // Immediately clear stale compile diagnostics for this file once the user edits it
      let nextSnapshot = s.snapshot
      if (nextSnapshot && nextSnapshot.diagnostics.length > 0) {
        const isBuildSource = (src: LatexDiagnostic['source']): boolean =>
          src === 'LaTeX' || src === 'BibTeX' || src === 'Biber' || src === 'HTML'
        const remaining = nextSnapshot.diagnostics.filter(d => {
          if (!isBuildSource(d.source)) return true
          if (!d.file) return false
          return d.file !== filePath && !filePath.endsWith(d.file)
        })
        if (remaining.length !== nextSnapshot.diagnostics.length) {
          nextSnapshot = {
            ...nextSnapshot,
            diagnostics: remaining,
            files: nextSnapshot.files.map(f => {
              if (f.path !== filePath) return f
              const fileRemain = remaining.filter(d => d.file === filePath || filePath.endsWith(d.file))
              return {
                ...f,
                errorCount: fileRemain.filter(d => d.severity === 'error').length,
                warningCount: fileRemain.filter(d => d.severity === 'warning').length,
              }
            }),
          }
        }
      }
      return {
        ...s,
        snapshot: nextSnapshot,
        buffers: {
          ...s.buffers,
          [filePath]: {
            ...cur,
            content,
            dirty: nextDirty,
          },
        },
      }
    })
    if (nextDirty && !hasConflict) {
      this.scheduleAutoSave(filePath)
    } else {
      this.clearAutoSaveTimer(filePath)
    }
  }

  async saveFile(
    filePath: string,
    triggerBuild = false,
    options?: { autoSave?: boolean },
  ): Promise<boolean> {
    this.clearAutoSaveTimer(filePath)
    const buf = this.state.buffers[filePath]
    if (!buf) return false
    if (this.savingFiles.has(filePath)) return false
    const contentToSave = buf.content
    this.savingFiles.add(filePath)
    try {
      const res = await latexApi.writeFile(
        this.state.workspace,
        filePath,
        contentToSave,
        triggerBuild,
        Boolean(options?.autoSave),
      )
      let stillDirty = false
      this.setState(s => {
        const latest = s.buffers[filePath]
        if (!latest) return s
        stillDirty = latest.content !== contentToSave
        return {
          ...s,
          buffers: {
            ...s.buffers,
            [filePath]: {
              ...latest,
              savedContent: contentToSave,
              mtimeMs: res.mtimeMs,
              dirty: stillDirty,
              externalChanged: false,
            },
          },
        }
      })
      if (stillDirty && (this.state.config['dsh.editor.autoSave'] ?? 'afterDelay') === 'afterDelay') {
        this.scheduleAutoSave(filePath)
      }
      return true
    } catch (err) {
      if (!options?.autoSave) {
        this.showToast(err instanceof Error ? err.message : String(err), 3500)
      }
      return false
    } finally {
      this.savingFiles.delete(filePath)
    }
  }

  async reloadFileFromDisk(filePath: string): Promise<void> {
    this.clearAutoSaveTimer(filePath)
    try {
      const res = await latexApi.readFile(this.state.workspace, filePath)
      this.setState(s => ({
        ...s,
        inlineDiff:
          s.inlineDiff?.mode === 'external-conflict' && s.inlineDiff.file === filePath
            ? null
            : s.inlineDiff,
        buffers: {
          ...s.buffers,
          [filePath]: {
            path: filePath,
            content: res.content,
            savedContent: res.content,
            mtimeMs: res.mtimeMs,
            dirty: false,
            externalChanged: false,
            loading: false,
          },
        },
      }))
    } catch { /* ignore */ }
  }

  /**
   * Authoritatively sync a single open buffer against current disk content:
   * - Clean buffer with newer disk content -> seamlessly reloads in place.
   * - Dirty buffer with diverged disk content -> flags externalChanged & cancels pending auto-save.
   * - Identical content -> updates mtime/dirty quietly with zero flicker.
   */
  async syncBufferFromDisk(filePath: string): Promise<void> {
    const existing = this.state.buffers[filePath]
    if (!existing || existing.loading || this.savingFiles.has(filePath) || this.resyncInFlight.has(filePath)) {
      return
    }
    this.resyncInFlight.add(filePath)
    try {
      const res = await latexApi.readFile(this.state.workspace, filePath)
      const cur = this.state.buffers[filePath]
      if (!cur || cur.loading) return

      if (res.content === cur.content) {
        if (cur.mtimeMs !== res.mtimeMs || cur.dirty || cur.externalChanged) {
          this.setState(s => {
            const latest = s.buffers[filePath]
            if (!latest) return s
            return {
              ...s,
              buffers: {
                ...s.buffers,
                [filePath]: {
                  ...latest,
                  savedContent: res.content,
                  mtimeMs: res.mtimeMs,
                  dirty: false,
                  externalChanged: false,
                },
              },
            }
          })
        }
        return
      }

      if (!cur.dirty) {
        this.clearAutoSaveTimer(filePath)
        this.setState(s => {
          const latest = s.buffers[filePath]
          if (!latest || latest.dirty) return s
          return {
            ...s,
            buffers: {
              ...s.buffers,
              [filePath]: {
                ...latest,
                content: res.content,
                savedContent: res.content,
                mtimeMs: res.mtimeMs,
                dirty: false,
                externalChanged: false,
                loading: false,
              },
            },
          }
        })
      } else if (res.content !== cur.savedContent) {
        // Real external modification while local buffer has unsaved edits: cancel auto-save so we never clobber!
        this.clearAutoSaveTimer(filePath)
        this.setState(s => {
          const latest = s.buffers[filePath]
          if (!latest) return s
          return {
            ...s,
            buffers: {
              ...s.buffers,
              [filePath]: { ...latest, externalChanged: true },
            },
          }
        })
      }
    } catch {
      /* ignore transient read errors (e.g. mid-atomic-rename) */
    } finally {
      this.resyncInFlight.delete(filePath)
    }
  }

  async syncOpenBuffersFromDisk(): Promise<void> {
    const files = Object.keys(this.state.buffers)
    await Promise.all(files.map(f => this.syncBufferFromDisk(f)))
  }

  dismissExternalChange(filePath: string): void {
    this.setState(s => {
      const cur = s.buffers[filePath]
      if (!cur) return s
      return { ...s, buffers: { ...s.buffers, [filePath]: { ...cur, externalChanged: false } } }
    })
  }

  async build(
    target?: 'pdf' | 'html' | 'both',
    recipeName?: string,
  ): Promise<{ success: boolean; error?: string; durationMs?: number }> {
    if (this.state.config['dsh.editor.autoSaveOnBuild']) {
      for (const f of this.state.openFiles) {
        if (this.state.buffers[f]?.dirty) {
          await this.saveFile(f, false)
        }
      }
    }
    const wantPdf = target !== 'html'
    const wantHtml = target === 'html' || target === 'both'
      || (target === undefined && Boolean(this.state.config['htmlPdf.build.parallel.enabled']))

    // Optimistic building state so UI reacts immediately even before WS events arrive
    this.setState(s => ({
      ...s,
      snapshot: s.snapshot
        ? {
            ...s.snapshot,
            build: {
              ...s.snapshot.build,
              pdfBuilding: wantPdf ? true : s.snapshot.build.pdfBuilding,
              htmlBuilding: wantHtml ? true : s.snapshot.build.htmlBuilding,
              lastStatus: 'building',
              lastError: undefined,
            },
          }
        : s.snapshot,
    }))

    try {
      const res = await latexApi.build(this.state.workspace, { target, recipeName })
      const refreshed = await latexApi.getProject(this.state.workspace).catch(() => null)
      const flashSeq = ++this.seq
      this.setState(s => ({
        ...s,
        snapshot: refreshed ?? s.snapshot,
        logs: refreshed ? refreshed.recentLogs : s.logs,
        pdfRev: wantPdf ? s.pdfRev + 1 : s.pdfRev,
        htmlRev: wantHtml ? s.htmlRev + 1 : s.htmlRev,
        buildFlash: { kind: res.success ? 'success' : 'error', durationMs: res.durationMs, seq: flashSeq },
      }))
      if (this.buildFlashTimer) clearTimeout(this.buildFlashTimer)
      this.buildFlashTimer = setTimeout(() => {
        this.setState(s => (s.buildFlash?.seq === flashSeq ? { ...s, buildFlash: null } : s))
      }, res.success ? 2800 : 3600)
      return { success: res.success, error: res.error, durationMs: res.durationMs }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const refreshed = await latexApi.getProject(this.state.workspace).catch(() => null)
      const flashSeq = ++this.seq
      this.setState(s => ({
        ...s,
        snapshot: refreshed ?? (s.snapshot
          ? {
              ...s.snapshot,
              build: {
                ...s.snapshot.build,
                pdfBuilding: false,
                htmlBuilding: false,
                lastStatus: 'error',
                lastError: msg,
              },
            }
          : s.snapshot),
        logs: refreshed ? refreshed.recentLogs : s.logs,
        buildFlash: { kind: 'error', seq: flashSeq },
      }))
      if (this.buildFlashTimer) clearTimeout(this.buildFlashTimer)
      this.buildFlashTimer = setTimeout(() => {
        this.setState(s => (s.buildFlash?.seq === flashSeq ? { ...s, buildFlash: null } : s))
      }, 3600)
      return { success: false, error: msg }
    }
  }

  async stopBuild(): Promise<void> {
    await latexApi.stop(this.state.workspace).catch(() => {})
  }

  async setRootFile(rootFile: string | null, locked = true): Promise<void> {
    const snap = await latexApi.setRootFile(this.state.workspace, rootFile, locked)
    this.setState(s => ({ ...s, snapshot: snap }))
    if (rootFile) {
      await this.openFile(rootFile)
    }
  }

  async setPaperDir(paperDir: string): Promise<void> {
    const res = await latexApi.saveConfig({ 'dsh.paperDir': paperDir.trim() }, 'workspace', this.state.workspace)
    const snap = await latexApi.getProject(this.state.workspace)
    this.setState(s => ({ ...s, config: res.config, snapshot: snap }))
  }

  async formatFile(filePath: string): Promise<void> {
    const buf = this.state.buffers[filePath]
    if (!buf) return
    const res = await latexApi.format(this.state.workspace, filePath, buf.content)
    if (res.changed) {
      this.updateBufferContent(filePath, res.formatted)
      this.showToast(`Formatted via ${res.formatter}`)
    } else {
      this.showToast(`No changes (${res.formatter})`)
    }
  }

  async runClean(): Promise<void> {
    const res = await latexApi.clean(this.state.workspace)
    this.showToast(`Cleaned ${res.removed.length} file(s)`)
  }

  async runWordCount(): Promise<void> {
    const res = await latexApi.wordcount(this.state.workspace)
    this.setState(s => ({ ...s, wordcount: res }))
  }

  async runCheckCites(): Promise<void> {
    const res = await latexApi.checkcites(this.state.workspace)
    this.setState(s => ({ ...s, checkcites: res }))
  }

  async synctexForward(file: string, line: number, column = 0): Promise<void> {
    try {
      const target = await latexApi.synctexForward(this.state.workspace, file, line, column)
      this.setState(s => ({
        ...s,
        syncForward: { ...target, seq: ++this.seq },
      }))
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), 3000)
    }
  }

  togglePane(pane: keyof VisiblePanes): void {
    this.setState(s => {
      const next: VisiblePanes = { ...s.visiblePanes, [pane]: !s.visiblePanes[pane] }
      // Never allow all 3 panes to be hidden simultaneously
      if (!next.latex && !next.html && !next.pdf) {
        return s
      }
      return { ...s, visiblePanes: next }
    })
    this.persistLayout()
  }

  setVisiblePanes(visiblePanes: VisiblePanes): void {
    if (!visiblePanes.latex && !visiblePanes.html && !visiblePanes.pdf) return
    this.setState(s => ({ ...s, visiblePanes }))
    this.persistLayout()
  }

  setPaneWeights(paneWeights: PaneWeights): void {
    this.setState(s => ({ ...s, paneWeights: normalizePaneWeights(paneWeights) }))
    this.persistLayout()
  }

  resetPaneWeights(): void {
    this.setState(s => ({ ...s, paneWeights: { ...DEFAULT_PANE_WEIGHTS } }))
    this.persistLayout()
  }

  setSplitRatio(splitRatio: number): void {
    const clamped = Math.max(0.2, Math.min(0.8, splitRatio))
    this.setState(s => ({ ...s, splitRatio: clamped }))
    this.persistLayout()
  }

  setPreviewTheme(previewTheme: PreviewTheme): void {
    this.hadSavedPreviewTheme = true
    this.setState(s => ({ ...s, previewTheme }))
    this.persistLayout()
  }

  setTranslationEnabled(translationEnabled: boolean): void {
    this.hadSavedTranslationEnabled = true
    this.setState(s => ({ ...s, translationEnabled }))
    this.persistLayout()
  }

  toggleComposerVisible(): void {
    this.setState(s => ({ ...s, composerVisible: !s.composerVisible }))
  }

  setComposerVisible(composerVisible: boolean): void {
    if (this.state.composerVisible === composerVisible) return
    this.setState(s => ({ ...s, composerVisible }))
  }

  setRailOpen(railOpen: boolean): void {
    if (this.state.railOpen === railOpen) return
    this.setState(s => ({ ...s, railOpen }))
    this.persistLayout()
  }

  setActivityTab(activityTab: ActivityTabKey): void {
    if (this.state.activityTab === activityTab) return
    this.setState(s => ({ ...s, activityTab }))
    this.persistLayout()
  }

  setBottomToolTab(bottomToolTab: BottomToolTabKey): void {
    if (this.state.bottomToolTab === bottomToolTab) return
    this.setState(s => ({ ...s, bottomToolTab }))
    this.persistLayout()
  }

  setRailWidth(railWidth: number): void {
    const clamped = Math.max(168, Math.min(460, Math.round(railWidth)))
    if (this.state.railWidth === clamped) return
    this.setState(s => ({ ...s, railWidth: clamped }))
    this.schedulePersistLayout()
  }

  setRailSplitRatio(railSplitRatio: number): void {
    const clamped = Math.max(0.24, Math.min(0.82, railSplitRatio))
    if (Math.abs(this.state.railSplitRatio - clamped) < 0.002) return
    this.setState(s => ({ ...s, railSplitRatio: clamped }))
    this.schedulePersistLayout()
  }

  setExpandedDirs(updater: Record<string, boolean> | ((prev: Record<string, boolean>) => Record<string, boolean>)): void {
    this.setState(s => ({
      ...s,
      expandedDirs: typeof updater === 'function' ? updater(s.expandedDirs) : updater,
    }))
    this.persistLayout()
  }

  setSelectedRecipe(selectedRecipe: string): void {
    if (this.state.selectedRecipe === selectedRecipe) return
    this.setState(s => ({ ...s, selectedRecipe }))
    this.persistLayout()
  }

  setDrawerState(patch: { open?: boolean; tab?: DrawerTabKey }): void {
    this.setState(s => ({
      ...s,
      drawerOpen: patch.open !== undefined ? patch.open : s.drawerOpen,
      drawerTab: patch.tab !== undefined ? patch.tab : s.drawerTab,
    }))
    this.persistLayout()
  }

  setEditorViewState(filePath: string, viewState: EditorViewState): void {
    const prev = this.state.editorViewStates[filePath]
    if (
      prev &&
      prev.line === viewState.line &&
      prev.col === viewState.col &&
      prev.scrollTop === viewState.scrollTop &&
      prev.scrollLeft === viewState.scrollLeft
    ) {
      return
    }
    const nextMap = { ...this.state.editorViewStates, [filePath]: viewState }
    // Keep at most 40 file view states to keep localStorage tiny
    const keys = Object.keys(nextMap)
    if (keys.length > 40) {
      delete nextMap[keys[0]!]
    }
    this.state = { ...this.state, editorViewStates: nextMap }
    this.schedulePersistLayout()
  }

  publishPdfSyncState(next: Omit<SharedPdfSyncState, 'seq'>): void {
    this.setState(s => ({
      ...s,
      pdfSyncState: { ...next, seq: ++this.seq },
    }))
  }

  applySnapshot(snapshot: WorkspaceProjectSnapshot): void {
    this.setState(s => ({ ...s, snapshot, logs: snapshot.recentLogs }))
  }

  async refreshAnnotations(): Promise<void> {
    try {
      const res = await latexApi.listAnnotations(this.state.workspace)
      this.setState(s => ({ ...s, annotations: res.annotations }))
    } catch { /* ignore */ }
  }

  async addAnnotation(input: {
    file: string
    line: number
    endLine?: number
    anchorText?: string
    content: string
    author?: AnnotationAuthor
    category?: AnnotationCategory
    targetView?: 'latex' | 'pdf' | 'html'
    pdfPage?: number
  }): Promise<LatexAnnotation | null> {
    try {
      const res = await latexApi.addAnnotation(this.state.workspace, input)
      this.setState(s => ({ ...s, annotations: res.annotations }))
      return res.annotation
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), 3500)
      return null
    }
  }

  async resolveAnnotation(id: string, status: AnnotationStatus = 'resolved'): Promise<void> {
    try {
      const res = await latexApi.resolveAnnotation(this.state.workspace, id, status)
      this.setState(s => ({
        ...s,
        annotations: res.annotations,
        attentionHighlight:
          status === 'resolved' && s.attentionHighlight?.id === `note-${id}`
            ? null
            : s.attentionHighlight,
      }))
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), 3500)
    }
  }

  async deleteAnnotation(id: string): Promise<void> {
    try {
      const res = await latexApi.deleteAnnotation(this.state.workspace, id)
      this.setState(s => ({
        ...s,
        annotations: res.annotations,
        attentionHighlight:
          s.attentionHighlight?.id === `note-${id}` ? null : s.attentionHighlight,
      }))
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), 3500)
    }
  }

  triggerAttentionHighlight(payload: NavigateHighlightPayload): void {
    const view = payload.view ?? 'latex'
    const endLine = Math.max(payload.line, payload.endLine ?? payload.line)
    // Ensure target pane is visible
    if (!this.state.visiblePanes[view]) {
      this.setState(s => ({
        ...s,
        visiblePanes: { ...s.visiblePanes, [view]: true },
      }))
      this.persistLayout()
    }
    this.setState(s => ({
      ...s,
      attentionHighlight: {
        id: payload.id,
        file: payload.file,
        line: payload.line,
        endLine,
        message: payload.message,
        view,
        seq: ++this.seq,
      },
    }))
    if (payload.file) {
      void this.openFile(payload.file, payload.line, 0)
      if (view === 'pdf') {
        void this.synctexForward(payload.file, payload.line, 0)
      }
    }
  }

  dismissAttentionHighlight(): void {
    if (!this.state.attentionHighlight) return
    this.setState(s => ({ ...s, attentionHighlight: null }))
  }

  async openInlineDiff(entry: LatexHistoryEntry): Promise<void> {
    try {
      const diff = await latexApi.historyDiff(this.state.workspace, entry.id, 'current')
      if (!this.state.visiblePanes.latex) {
        this.setState(s => ({ ...s, visiblePanes: { ...s.visiblePanes, latex: true } }))
        this.persistLayout()
      }
      await this.openFile(entry.file)
      this.setState(s => ({
        ...s,
        inlineDiff: { entry, diff, file: entry.file, mode: 'history' },
      }))
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), 3500)
    }
  }

  async openExternalConflictDiff(filePath: string, lang: 'zh' | 'en' = 'zh'): Promise<void> {
    const buf = this.state.buffers[filePath]
    if (!buf) return
    try {
      const diskRes = await latexApi.readFile(this.state.workspace, filePath)
      const rel = this.state.snapshot?.files.find(f => f.path === filePath)?.relativePath
        ?? filePath.split(/[\\/]/).pop()
        ?? filePath
      const diff = buildExternalConflictDiff({
        file: filePath,
        relativePath: rel,
        diskContent: diskRes.content,
        editorContent: buf.content,
        diskTimestamp: diskRes.mtimeMs || Date.now(),
        baseLabel: lang === 'zh' ? '磁盘最新（外部/Agent）' : 'Disk (External/Agent)',
        targetLabel: lang === 'zh' ? '我的未保存编辑' : 'My Unsaved Edits',
      })
      if (diff.added === 0 && diff.removed === 0) {
        this.setState(s => {
          const cur = s.buffers[filePath]
          if (!cur) return s
          return {
            ...s,
            inlineDiff:
              s.inlineDiff?.mode === 'external-conflict' && s.inlineDiff.file === filePath
                ? null
                : s.inlineDiff,
            buffers: {
              ...s.buffers,
              [filePath]: {
                ...cur,
                savedContent: diskRes.content,
                mtimeMs: diskRes.mtimeMs,
                dirty: false,
                externalChanged: false,
              },
            },
          }
        })
        this.showToast(lang === 'zh' ? '当前内容已与磁盘文件一致' : 'Editor already matches disk file', 1800)
        return
      }
      const syntheticEntry: LatexHistoryEntry = {
        id: 'disk-latest',
        file: filePath,
        relativePath: rel,
        timestamp: diskRes.mtimeMs || Date.now(),
        source: 'ai-change',
        label: diff.baseLabel,
        hash: '',
        bytes: diskRes.content.length,
        added: diff.added,
        removed: diff.removed,
      }
      this.setState(s => ({
        ...s,
        inlineDiff: {
          entry: syntheticEntry,
          diff,
          file: filePath,
          mode: 'external-conflict',
        },
      }))
    } catch (err) {
      this.showToast(err instanceof Error ? err.message : String(err), 3500)
    }
  }

  async refreshInlineDiff(): Promise<void> {
    const active = this.state.inlineDiff
    if (!active) return
    if (active.mode === 'external-conflict') {
      const buf = this.state.buffers[active.file]
      if (!buf) return
      try {
        const diskRes = await latexApi.readFile(this.state.workspace, active.file)
        const diff = buildExternalConflictDiff({
          file: active.file,
          relativePath: active.diff.relativePath,
          diskContent: diskRes.content,
          editorContent: buf.content,
          baseLabel: active.diff.baseLabel,
          targetLabel: active.diff.targetLabel,
        })
        if (diff.added === 0 && diff.removed === 0) {
          this.setState(s => {
            const cur = s.buffers[active.file]
            return {
              ...s,
              inlineDiff: null,
              buffers: cur
                ? {
                    ...s.buffers,
                    [active.file]: {
                      ...cur,
                      savedContent: diskRes.content,
                      mtimeMs: diskRes.mtimeMs,
                      dirty: false,
                      externalChanged: false,
                    },
                  }
                : s.buffers,
            }
          })
          this.showToast('所有差异已合并，与磁盘一致', 1800)
          return
        }
        this.setState(s => (s.inlineDiff ? { ...s, inlineDiff: { ...s.inlineDiff, diff } } : s))
      } catch { /* ignore */ }
      return
    }
    try {
      const diff = await latexApi.historyDiff(this.state.workspace, active.entry.id, 'current')
      this.setState(s => (s.inlineDiff ? { ...s, inlineDiff: { ...s.inlineDiff, diff } } : s))
    } catch { /* ignore */ }
  }

  closeInlineDiff(): void {
    if (!this.state.inlineDiff) return
    this.setState(s => ({ ...s, inlineDiff: null }))
  }

  private schedulePersistLayout(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer)
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      this.persistLayout()
    }, 220)
  }

  private persistLayout(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    try {
      localStorage.setItem(layoutStorageKey(this.state.workspace), JSON.stringify({
        visiblePanes: this.state.visiblePanes,
        paneWeights: this.state.paneWeights,
        splitRatio: this.state.splitRatio,
        previewTheme: this.state.previewTheme,
        translationEnabled: this.state.translationEnabled,
        openFiles: this.state.openFiles,
        activeFile: this.state.activeFile,
        railOpen: this.state.railOpen,
        activityTab: this.state.activityTab,
        bottomToolTab: this.state.bottomToolTab,
        railWidth: this.state.railWidth,
        railSplitRatio: this.state.railSplitRatio,
        expandedDirs: this.state.expandedDirs,
        selectedRecipe: this.state.selectedRecipe,
        drawerOpen: this.state.drawerOpen,
        drawerTab: this.state.drawerTab,
        editorViewStates: this.state.editorViewStates,
      }))
    } catch { /* ignore */ }
  }

  private triggerStandaloneShutdown(reason: string): void {
    if (this.standaloneHostShutdown) return
    this.standaloneHostShutdown = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    const hooks = (globalThis as {
      __DSH_LATEX_STANDALONE_HOOKS__?: { onHostShutdown?: (reason?: string) => void }
    }).__DSH_LATEX_STANDALONE_HOOKS__
    try { hooks?.onHostShutdown?.(reason) } catch { /* ignore */ }
  }

  private async probeHostAliveForStandalone(): Promise<boolean> {
    if (typeof fetch === 'undefined') return false
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 1500)
    try {
      const resp = await fetch(API_ROUTES.hostCapabilities, {
        cache: 'no-store',
        signal: controller.signal,
      })
      return resp.ok
    } catch {
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  private connectWs(): void {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return
    if (this.standaloneHostShutdown) return
    try {
      const isStandalone = Boolean((window as { __DSH_LATEX_STANDALONE_EXPORTS__?: unknown }).__DSH_LATEX_STANDALONE_EXPORTS__)
      const qs = new URLSearchParams({ workspace: this.state.workspace })
      if (isStandalone) qs.set('surface', 'standalone')
      const url = `${resolveHostWebSocketUrl(WS_PATH)}?${qs.toString()}`
      const ws = new WebSocket(url)
      this.ws = ws

      ws.onopen = () => {
        this.standaloneDisconnectProbes = 0
        if (this.wsConnectedOnce) {
          void this.syncOpenBuffersFromDisk()
          void this.refreshConfig()
        }
        this.wsConnectedOnce = true
      }
      ws.onmessage = ev => {
        try {
          const msg = JSON.parse(String(ev.data)) as WsServerEvent
          this.handleWsEvent(msg)
        } catch { /* ignore */ }
      }
      ws.onerror = () => {
        try { ws.close() } catch { /* ignore */ }
      }
      ws.onclose = ev => {
        if (this.ws === ws) this.ws = null
        if (this.standaloneHostShutdown) return
        if (isStandalone && ev.code === 1001) {
          this.triggerStandaloneShutdown('dsh-exit')
          return
        }
        if (isStandalone && this.wsConnectedOnce) {
          this.standaloneDisconnectProbes++
          if (this.standaloneDisconnectProbes >= 3) {
            void this.probeHostAliveForStandalone().then(alive => {
              if (!alive) {
                this.triggerStandaloneShutdown('host-unreachable')
              } else if (!this.standaloneHostShutdown && !this.ws) {
                this.standaloneDisconnectProbes = 0
                this.connectWs()
              }
            })
            return
          }
          this.reconnectTimer = setTimeout(() => this.connectWs(), 1400)
          return
        }
        if (this.listeners.size > 0 || this.navigateListeners.size > 0 || this.externalQuoteListeners.size > 0) {
          this.reconnectTimer = setTimeout(() => this.connectWs(), 2500)
        }
      }
    } catch { /* ignore */ }
  }

  private handleWsEvent(msg: WsServerEvent): void {
    if (msg.type === 'snapshot') {
      this.setState(s => ({ ...s, snapshot: msg.snapshot, logs: msg.snapshot.recentLogs }))
      return
    }
    if (msg.type === 'log') {
      this.setState(s => ({ ...s, logs: [...s.logs.slice(-399), msg.line] }))
      return
    }
    if (msg.type === 'build-status') {
      this.setState(s => ({
        ...s,
        snapshot: s.snapshot ? { ...s.snapshot, build: msg.build } : s.snapshot,
      }))
      return
    }
    if (msg.type === 'pdf-updated') {
      this.setState(s => ({ ...s, pdfRev: s.pdfRev + 1 }))
      return
    }
    if (msg.type === 'html-updated') {
      this.setState(s => ({ ...s, htmlRev: s.htmlRev + 1 }))
      return
    }
    if (msg.type === 'file-changed') {
      if (this.state.buffers[msg.file]) {
        void this.syncBufferFromDisk(msg.file)
      }
      return
    }
    if (msg.type === 'synctex-forward') {
      this.setState(s => ({
        ...s,
        syncForward: { ...msg.target, seq: ++this.seq },
      }))
      return
    }
    if (msg.type === 'synctex-backward') {
      void this.openFile(msg.target.file, msg.target.line, msg.target.column)
      return
    }
    if (msg.type === 'config-updated') {
      this.applyConfigSnapshot(msg.config)
      if (!msg.workspace) {
        // Re-fetch merged workspace config in case `.dsh-latex.json` has workspace-specific overrides (e.g. paperDir)
        void this.refreshConfig()
      }
      return
    }
    if (msg.type === 'annotations-updated') {
      this.setState(s => {
        const curHl = s.attentionHighlight
        let nextHl = curHl
        if (curHl && curHl.id.startsWith('note-')) {
          const noteId = curHl.id.slice('note-'.length)
          const match = msg.annotations.find(a => a.id === noteId)
          if (!match || match.status !== 'open') {
            nextHl = null
          }
        }
        return { ...s, annotations: msg.annotations, attentionHighlight: nextHl }
      })
      return
    }
    if (msg.type === 'navigate-highlight') {
      this.triggerAttentionHighlight(msg.payload)
      for (const listener of this.navigateListeners) {
        try { listener(msg.payload) } catch { /* ignore */ }
      }
      return
    }
    if (msg.type === 'external-quote') {
      for (const listener of this.externalQuoteListeners) {
        try {
          listener({
            sessionId: msg.sessionId,
            target: msg.target,
            sideChatProvider: msg.sideChatProvider,
            quote: msg.quote,
          })
        } catch { /* ignore */ }
      }
      return
    }
    if (msg.type === 'host-theme') {
      const hooks = (globalThis as {
        __DSH_LATEX_STANDALONE_HOOKS__?: { onHostTheme?: (theme: HostThemeSnapshot) => void }
      }).__DSH_LATEX_STANDALONE_HOOKS__
      try { hooks?.onHostTheme?.(msg.theme) } catch { /* ignore */ }
      return
    }
    if (msg.type === 'host-capabilities') {
      const hooks = (globalThis as {
        __DSH_LATEX_STANDALONE_HOOKS__?: { onHostCapabilities?: (providers: SideChatProviderId[]) => void }
      }).__DSH_LATEX_STANDALONE_HOOKS__
      try { hooks?.onHostCapabilities?.(msg.sideChatProviders) } catch { /* ignore */ }
      return
    }
    if (msg.type === 'host-shutdown') {
      this.triggerStandaloneShutdown(msg.reason ?? 'dsh-exit')
      return
    }
    if (msg.type === 'focus-standalone') {
      const hooks = (globalThis as {
        __DSH_LATEX_STANDALONE_HOOKS__?: { onFocusStandalone?: (sessionId?: string) => void }
      }).__DSH_LATEX_STANDALONE_HOOKS__
      try { hooks?.onFocusStandalone?.(msg.sessionId) } catch { /* ignore */ }
      this.showToast('已聚焦当前独立窗口', 1600)
    }
  }
}

const stores = new Map<string, WorkspaceClientStore>()

function syncStoresAfterConfigSave(
  savedConfig: LatexWorkshopConfig,
  scope: 'global' | 'workspace',
  workspace?: string,
): void {
  const targetKey = workspace ? workspace.replace(/\/+$/, '') : null
  for (const [key, store] of stores) {
    if (scope === 'workspace' && targetKey && key !== targetKey) continue
    store.applyConfigSnapshot(savedConfig)
    if (scope === 'global') {
      void store.refreshConfig()
    }
  }
}

async function readNdjsonTranslationStream(
  url: string,
  payload: Record<string, unknown>,
  onChunk: (chunk: TranslationStreamChunk) => void,
  signal?: AbortSignal,
): Promise<TranslationStreamChunk> {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  })
  const contentType = resp.headers.get('content-type') ?? ''
  if (!resp.ok) {
    let errMsg = `HTTP ${resp.status}`
    try {
      const data = (await resp.json()) as { error?: string }
      if (data.error) errMsg = data.error
    } catch { /* ignore */ }
    throw new Error(errMsg)
  }
  if (!contentType.includes('application/x-ndjson') || !resp.body) {
    const data = (await resp.json()) as {
      error?: string
      engine?: TranslationEngineName
      targetLanguage?: string
      translatedParts?: string[]
      translatedLatex?: string
      translationText?: string
      cached?: boolean
      fallback?: boolean
      sourceFile?: string
      startLine?: number
      endLine?: number
    }
    if (data.error) throw new Error(data.error)
    const doneChunk: TranslationStreamChunk = {
      type: 'done',
      text: data.translatedLatex ?? data.translationText ?? data.translatedParts?.[0] ?? '',
      engine: data.engine,
      targetLanguage: data.targetLanguage,
      cached: data.cached,
      fallback: data.fallback,
      sourceFile: data.sourceFile,
      startLine: data.startLine,
      endLine: data.endLine,
    }
    onChunk(doneChunk)
    return doneChunk
  }

  const reader = resp.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let finalChunk: TranslationStreamChunk = { type: 'done', text: '' }
  try {
    while (true) {
      if (signal?.aborted) break
      const { done, value } = await reader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      let nl = buf.indexOf('\n')
      while (nl >= 0) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        nl = buf.indexOf('\n')
        if (!line) continue
        try {
          const parsed = JSON.parse(line) as TranslationStreamChunk
          onChunk(parsed)
          if (parsed.type === 'error') {
            throw new Error(parsed.error || 'Translation stream error')
          }
          if (parsed.type === 'done') {
            finalChunk = parsed
          } else if (parsed.type === 'delta' && typeof parsed.text === 'string') {
            finalChunk = { ...finalChunk, text: parsed.text, engine: parsed.engine ?? finalChunk.engine, fallback: parsed.fallback ?? finalChunk.fallback }
          }
        } catch (err) {
          if (err instanceof Error && !err.message.includes('JSON')) throw err
        }
      }
    }
    const tail = buf.trim()
    if (tail) {
      try {
        const parsed = JSON.parse(tail) as TranslationStreamChunk
        onChunk(parsed)
        if (parsed.type === 'error') throw new Error(parsed.error || 'Translation stream error')
        if (parsed.type === 'done') finalChunk = parsed
      } catch (err) {
        if (err instanceof Error && !err.message.includes('JSON')) throw err
      }
    }
  } finally {
    try { reader.releaseLock() } catch { /* ignore */ }
  }
  return finalChunk
}

export function connectDshHostBridge(handlers: {
  onOpen?: () => void
  onExternalQuote: (payload: {
    workspace: string
    sessionId?: string
    target: 'composer' | 'sidechat'
    sideChatProvider?: SideChatProviderId
    quote: ExternalQuoteRelayPayload
  }) => void
  onFocusDshSession: (payload: {
    workspace: string
    sessionId?: string
    target: 'composer' | 'sidechat'
    sideChatProvider?: SideChatProviderId
  }) => void
}): () => void {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return () => {}
  if ((window as { __DSH_LATEX_STANDALONE_EXPORTS__?: unknown }).__DSH_LATEX_STANDALONE_EXPORTS__) {
    return () => {}
  }
  let closed = false
  let ws: WebSocket | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null

  const open = (): void => {
    if (closed) return
    try {
      const url = `${resolveHostWebSocketUrl(WS_PATH)}?surface=dsh-host`
      const socket = new WebSocket(url)
      ws = socket
      socket.onopen = () => {
        try { handlers.onOpen?.() } catch { /* ignore */ }
      }
      socket.onmessage = ev => {
        try {
          const msg = JSON.parse(String(ev.data)) as WsServerEvent
          if (msg.type === 'external-quote') {
            handlers.onExternalQuote({
              workspace: msg.workspace,
              sessionId: msg.sessionId,
              target: msg.target,
              sideChatProvider: msg.sideChatProvider,
              quote: msg.quote,
            })
          } else if (msg.type === 'focus-dsh-session') {
            handlers.onFocusDshSession({
              workspace: msg.workspace,
              sessionId: msg.sessionId,
              target: msg.target,
              sideChatProvider: msg.sideChatProvider,
            })
          }
        } catch { /* ignore */ }
      }
      socket.onerror = () => {
        try { socket.close() } catch { /* ignore */ }
      }
      socket.onclose = () => {
        if (ws === socket) ws = null
        if (!closed) {
          reconnectTimer = setTimeout(open, 3000)
        }
      }
    } catch { /* ignore */ }
  }

  open()
  return () => {
    closed = true
    if (reconnectTimer) clearTimeout(reconnectTimer)
    if (ws) {
      const s = ws
      ws = null
      try { s.close() } catch { /* ignore */ }
    }
  }
}

export function getWorkspaceStore(workspace: string): WorkspaceClientStore {
  const key = workspace.replace(/\/+$/, '')
  let store = stores.get(key)
  if (!store) {
    store = new WorkspaceClientStore(key)
    stores.set(key, store)
  }
  return store
}

function layoutStorageKey(workspace: string): string {
  return `dsh-latex-workshop:layout:v2:${workspace}`
}

function normalizePaneWeights(raw?: Partial<PaneWeights>): PaneWeights {
  const clamp = (v: unknown): number => {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : 1
    return Math.max(0.2, Math.min(5, n))
  }
  return {
    latex: clamp(raw?.latex),
    html: clamp(raw?.html),
    pdf: clamp(raw?.pdf),
  }
}

function isValidActivityTab(v: unknown): v is ActivityTabKey {
  return v === 'files' || v === 'search' || v === 'todos' || v === 'notes'
}

function isValidBottomToolTab(v: unknown): v is BottomToolTabKey {
  return v === 'outline' || v === 'recipes' || v === 'snippets' || v === 'problems'
}

function isValidDrawerTab(v: unknown): v is DrawerTabKey {
  return v === 'log' || v === 'diagnostics' || v === 'tools'
}

function readPersistedLayout(workspace: string): Partial<{
  viewMode: ViewMode
  visiblePanes: VisiblePanes
  paneWeights: PaneWeights
  splitRatio: number
  previewTheme: PreviewTheme
  translationEnabled: boolean
  openFiles: string[]
  activeFile: string | null
  railOpen: boolean
  activityTab: ActivityTabKey
  bottomToolTab: BottomToolTabKey
  railWidth: number
  railSplitRatio: number
  expandedDirs: Record<string, boolean>
  selectedRecipe: string
  drawerOpen: boolean
  drawerTab: DrawerTabKey
  editorViewStates: Record<string, EditorViewState>
}> | null {
  try {
    const raw = localStorage.getItem(layoutStorageKey(workspace))
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}
