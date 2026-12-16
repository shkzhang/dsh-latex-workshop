/**
 * Registers all `/dsh-latex-workshop/*` HTTP REST endpoints, static preview routes,
 * and the `/dsh-latex-workshop/ws` WebSocket upgrade route on DSH's `ctx.webServer`.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { spawn } from 'node:child_process'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import { INLINE_AFTER, INLINE_BEFORE, inlineCacheKey } from '../shared/inline-context.js'
import { API_ROUTES, ROUTE_PREFIX, WS_PATH } from '../shared/routes.js'
import { exportVsCodeSettings, mergeLatexConfig, redactConfigForClient } from '../shared/config-schema.js'
import { locateHtmlAnchorInFiles } from '../shared/html-sync.js'
import type {
  AnnotationAuthor,
  AnnotationCategory,
  AnnotationStatus,
  DictionaryWordEntry,
  DshModelGroup,
  ExternalQuoteRelayPayload,
  HostThemeSnapshot,
  HtmlSyncAnchor,
  LatexWorkshopConfig,
  PdfTranslationRequestPayload,
  SideChatProviderId,
  StandaloneWindowBounds,
  TranslationEngineName,
  TranslationRequestPayload,
  WsServerEvent,
} from '../shared/types.js'
import { setCustomToolPath } from '../engine/proc-env.js'
import type { BuildTarget } from '../engine/compile/builder.js'
import { getHtmlPath, getPdfPath } from '../engine/compile/recipe.js'
import { synctexBackward, synctexForward } from '../engine/locate/synctex.js'
import {
  extractLatexBlockFromFile,
  extractLatexSelectionFromFile,
  translateLatexBlock,
  translateLatexBlockStream,
} from '../engine/translate/pdf-translation.js'
import type { TranslationService } from '../engine/translate/translation.js'
import {
  checkEnvironmentToolchain,
  cleanAuxFiles,
  formatDocumentContent,
  runCheckCites,
  runTexdoc,
  runWordCount,
} from '../engine/extras/tools.js'
import { scanProjectTodos, searchProjectFiles } from '../engine/search.js'
import { inlinePrompt, sanitizeAiCompletion } from '../engine/completion/inline.js'
export { sanitizeAiCompletion } from '../engine/completion/inline.js'
import type { CompletionCatalog } from '../engine/completion/catalog.js'
import { WordDictionaryService, parseAiWordSuggestions } from '../engine/completion/dictionary.js'
import type { WorkspaceManager } from '../engine/workspace-manager.js'
import type { LatexConfigStore } from './config-store.js'
import type { PreviewServer } from './preview-server.js'
import {
  activateDshHostWindow,
  applyStandaloneWindowBoundsOnHost,
  closeStandaloneWindowsOnHost,
  focusExistingStandaloneWindow,
  launchStandaloneWorkbenchWindow,
  POPOUT_TOKEN_QUERY,
  PopoutAuthManager,
  PopoutBoundsStore,
  type StandaloneWindowTarget,
} from './popout.js'

export type DshWebAuthPolicy = 'anonymous' | 'required' | 'deny'

export interface DshWebAuthRequestLike {
  headers: Record<string, string | string[] | undefined> | Headers
  method?: string
  url: URL
  transport?: 'http' | 'upgrade'
}

export interface DshWebServerLike {
  register(route: {
    kind: 'exact' | 'prefix'
    path: string
    auth?: DshWebAuthPolicy | ((request: DshWebAuthRequestLike) => DshWebAuthPolicy)
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }): () => void
  registerUpgrade?(route: {
    path: string
    auth?: DshWebAuthPolicy | ((request: DshWebAuthRequestLike) => DshWebAuthPolicy)
    handler: (req: IncomingMessage, socket: Duplex, head: Buffer) => void | Promise<void>
  }): () => void
}

export interface DshLlmBridge {
  listProviders: (forceRefresh?: boolean) => Promise<{ providers: DshModelGroup[]; available: boolean }>
  runPrompt: (opts: {
    provider?: string
    model?: string
    system: string
    userText: string
    maxTokens?: number
    signal?: AbortSignal
  }) => Promise<{ text: string; provider: string; model: string }>
  streamPrompt?: (opts: {
    provider?: string
    model?: string
    system: string
    userText: string
    maxTokens?: number
    signal?: AbortSignal
  }) => AsyncIterable<{ delta: string; provider: string; model: string }>
}

export interface HostRouteDeps {
  webServer: DshWebServerLike
  workspaceManager: WorkspaceManager
  configStore: LatexConfigStore
  previewServer: PreviewServer
  translationService: TranslationService
  completionCatalog: CompletionCatalog
  dictionaryService?: WordDictionaryService
  dshLlm?: DshLlmBridge
  popoutLauncher?: typeof launchStandaloneWorkbenchWindow
}

const AI_CACHE_TTL_MS = 10 * 60_000
const MAX_WORD_AI_CACHE = 160
const MAX_INLINE_AI_CACHE = 120

export interface HostWordAiCacheEntry {
  modelKey: string
  lang: string
  beforeTail: string
  afterHead: string
  typedLower: string
  items: DictionaryWordEntry[]
  provider?: string
  model?: string
  at: number
}

export interface HostInlineAiCacheEntry {
  modelKey: string
  prefixTail: string
  suffixHead: string
  completion: string
  provider?: string
  model?: string
  at: number
}

function normalizeContextSlice(raw: string): string {
  return raw.replace(/\r\n/g, '\n')
}

export function lookupHostWordAiCache(
  cache: Map<string, HostWordAiCacheEntry>,
  query: { modelKey: string; lang: string; beforeTail: string; afterHead: string; typedLower: string },
  now = Date.now(),
): { items: DictionaryWordEntry[]; provider?: string; model?: string; kind: 'exact' | 'prefix' } | null {
  const exactKey = `${query.modelKey}|${query.lang}|${query.beforeTail}<<|>>${query.afterHead}|${query.typedLower}`
  const exact = cache.get(exactKey)
  if (exact) {
    if (now - exact.at <= AI_CACHE_TTL_MS) {
      return { items: exact.items, provider: exact.provider, model: exact.model, kind: 'exact' }
    }
    cache.delete(exactKey)
  }

  // Prefix-continuation match: same surrounding context, shorter cached prefix whose candidates still match typedLower
  let bestEntry: HostWordAiCacheEntry | null = null
  let bestMatches: DictionaryWordEntry[] = []
  for (const [k, entry] of cache) {
    if (now - entry.at > AI_CACHE_TTL_MS) {
      cache.delete(k)
      continue
    }
    if (
      entry.modelKey !== query.modelKey ||
      entry.lang !== query.lang ||
      entry.beforeTail !== query.beforeTail ||
      entry.afterHead !== query.afterHead
    ) {
      continue
    }
    if (query.typedLower.length > entry.typedLower.length && query.typedLower.startsWith(entry.typedLower)) {
      const matched = entry.items.filter(it => it.word.toLowerCase().startsWith(query.typedLower))
      if (matched.length > 0 && (!bestEntry || entry.typedLower.length > bestEntry.typedLower.length)) {
        bestEntry = entry
        bestMatches = matched
      }
    }
  }
  if (bestEntry && bestMatches.length > 0) {
    return {
      items: bestMatches,
      provider: bestEntry.provider,
      model: bestEntry.model,
      kind: 'prefix',
    }
  }
  return null
}

export function storeHostWordAiCache(
  cache: Map<string, HostWordAiCacheEntry>,
  entry: Omit<HostWordAiCacheEntry, 'at'>,
  now = Date.now(),
): void {
  const key = `${entry.modelKey}|${entry.lang}|${entry.beforeTail}<<|>>${entry.afterHead}|${entry.typedLower}`
  if (cache.has(key)) cache.delete(key)
  cache.set(key, { ...entry, at: now })
  while (cache.size > MAX_WORD_AI_CACHE) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
    else break
  }
}

export function lookupHostInlineAiCache(
  cache: Map<string, HostInlineAiCacheEntry>,
  query: { modelKey: string; prefix: string; suffix: string },
  now = Date.now(),
): {
  kind: 'exact' | 'continuation' | 'exhausted'
  completion: string
  provider?: string
  model?: string
} | null {
  const { prefixTail: prefixNorm, suffixHead, key: exactKey } = inlineCacheKey(query)
  const exact = cache.get(exactKey)
  if (exact) {
    if (now - exact.at <= AI_CACHE_TTL_MS) {
      return {
        kind: 'exact',
        completion: exact.completion,
        provider: exact.provider,
        model: exact.model,
      }
    }
    cache.delete(exactKey)
  }

  // Continuation match: user typed `delta` matching the beginning of a cached completion for the same suffix
  let best: { kind: 'continuation' | 'exhausted'; completion: string; provider?: string; model?: string; score: number } | null = null
  for (const [k, entry] of cache) {
    if (now - entry.at > AI_CACHE_TTL_MS) {
      cache.delete(k)
      continue
    }
    if (entry.modelKey !== query.modelKey || entry.suffixHead !== suffixHead || !entry.completion) {
      continue
    }
    const maxDelta = Math.min(entry.completion.length, prefixNorm.length)
    for (let deltaLen = 1; deltaLen <= maxDelta; deltaLen++) {
      const delta = prefixNorm.slice(prefixNorm.length - deltaLen)
      if (!entry.completion.startsWith(delta)) continue
      if ((entry.prefixTail + delta).slice(-INLINE_BEFORE) === prefixNorm) {
        const remaining = entry.completion.slice(deltaLen)
        const kind = remaining.length > 0 ? 'continuation' : 'exhausted'
        const score = entry.at + deltaLen * 10
        if (!best || score > best.score) {
          best = {
            kind,
            completion: remaining,
            provider: entry.provider,
            model: entry.model,
            score,
          }
        }
      }
    }
  }
  return best
    ? { kind: best.kind, completion: best.completion, provider: best.provider, model: best.model }
    : null
}

export function storeHostInlineAiCache(
  cache: Map<string, HostInlineAiCacheEntry>,
  entry: { modelKey: string; prefix: string; suffix: string; completion: string; provider?: string; model?: string },
  now = Date.now(),
): void {
  if (!entry.completion) return
  const { prefixTail, suffixHead, key } = inlineCacheKey(entry)
  if (cache.has(key)) cache.delete(key)
  cache.set(key, {
    modelKey: entry.modelKey,
    prefixTail,
    suffixHead,
    completion: entry.completion,
    provider: entry.provider,
    model: entry.model,
    at: now,
  })
  while (cache.size > MAX_INLINE_AI_CACHE) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
    else break
  }
}

interface HostAiCaches {
  wordAi: Map<string, HostWordAiCacheEntry>
  inlineAi: Map<string, HostInlineAiCacheEntry>
}

export function mountHostRoutes(deps: HostRouteDeps): {
  broadcast: (event: WsServerEvent) => void
  dispose: () => void
} {
  const disposers: Array<() => void> = []
  const resolvedDeps: HostRouteDeps & { dictionaryService: WordDictionaryService } = {
    ...deps,
    dictionaryService: deps.dictionaryService ?? new WordDictionaryService(process.env.DSH_HOME),
  }
  const aiCaches: HostAiCaches = {
    wordAi: new Map(),
    inlineAi: new Map(),
  }
  const wss = new WebSocketServer({ noServer: true })
  const clients = new Map<WebSocket, { workspace?: string; surface: 'default' | 'standalone' | 'dsh-host' }>()
  const popoutState = {
    lastHostTheme: null as HostThemeSnapshot | null,
    sideChatProviders: [] as SideChatProviderId[],
    browserByWorkspace: new Map<string, string>(),
    launchingUntilByWorkspace: new Map<string, number>(),
    pendingBoundsByWorkspace: new Map<string, StandaloneWindowBounds>(),
    boundsStore: new PopoutBoundsStore(process.env.DSH_HOME),
    auth: new PopoutAuthManager(),
    hasActiveStandalone: (workspaceAbs: string): boolean => {
      for (const [ws, meta] of clients) {
        if (ws.readyState === 1 && meta.surface === 'standalone' && meta.workspace === workspaceAbs) {
          return true
        }
      }
      const launchUntil = popoutState.launchingUntilByWorkspace.get(workspaceAbs)
      if (launchUntil && Date.now() < launchUntil) {
        return true
      }
      if (launchUntil) popoutState.launchingUntilByWorkspace.delete(workspaceAbs)
      return false
    },
  }

  const syncWorkspaceClientCounts = (): void => {
    const counts = new Map<string, number>()
    for (const [ws, meta] of clients) {
      if (ws.readyState !== 1 || !meta.workspace) continue
      counts.set(meta.workspace, (counts.get(meta.workspace) ?? 0) + 1)
    }
    for (const [wsDir, count] of counts) {
      deps.workspaceManager.setActiveClientCount(wsDir, count)
    }
  }

  const detachWsClient = (ws: WebSocket): void => {
    const meta = clients.get(ws)
    clients.delete(ws)
    if (meta?.workspace) {
      let remaining = 0
      for (const [otherWs, otherMeta] of clients) {
        if (otherWs.readyState === 1 && otherMeta.workspace === meta.workspace) remaining++
      }
      deps.workspaceManager.setActiveClientCount(meta.workspace, remaining)
    }
  }

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const workspace = url.searchParams.get('workspace') ?? undefined
    const rawSurface = url.searchParams.get('surface')
    const surface: 'default' | 'standalone' | 'dsh-host' =
      rawSurface === 'standalone'
        ? 'standalone'
        : rawSurface === 'dsh-host'
          ? 'dsh-host'
          : 'default'
    const resolvedWs = workspace ? path.resolve(workspace) : undefined
    clients.set(ws, { workspace: resolvedWs, surface })
    if (resolvedWs) syncWorkspaceClientCounts()
    if (surface === 'standalone' && resolvedWs) {
      popoutState.launchingUntilByWorkspace.delete(resolvedWs)
      const pendingBounds = popoutState.pendingBoundsByWorkspace.get(resolvedWs)
      if (pendingBounds) {
        popoutState.pendingBoundsByWorkspace.delete(resolvedWs)
        const folder = path.basename(resolvedWs)
        const knownBrowser = popoutState.browserByWorkspace.get(resolvedWs)
        void applyStandaloneWindowBoundsOnHost(`${folder} — DSH LaTeX Workshop`, pendingBounds, knownBrowser)
      }
    }
    if (surface === 'standalone' && popoutState.lastHostTheme) {
      try {
        ws.send(JSON.stringify({ type: 'host-theme', workspace: resolvedWs, theme: popoutState.lastHostTheme } satisfies WsServerEvent))
      } catch { /* ignore */ }
    }
    if (surface === 'standalone') {
      try {
        ws.send(JSON.stringify({ type: 'host-capabilities', sideChatProviders: popoutState.sideChatProviders } satisfies WsServerEvent))
      } catch { /* ignore */ }
    }

    ws.on('message', raw => {
      try {
        const msg = JSON.parse(raw.toString('utf-8')) as { type?: string; workspace?: string }
        if (msg.type === 'subscribe' && msg.workspace) {
          const abs = path.resolve(msg.workspace)
          clients.set(ws, { workspace: abs, surface })
          const proj = deps.workspaceManager.getOrCreate(abs)
          syncWorkspaceClientCounts()
          ws.send(JSON.stringify({ type: 'snapshot', workspace: abs, snapshot: proj.getSnapshot() } satisfies WsServerEvent))
        }
      } catch {
        // Ignore malformed client WS messages.
      }
    })

    ws.on('close', () => { detachWsClient(ws) })
    ws.on('error', () => { detachWsClient(ws) })
  })

  const broadcast = (event: WsServerEvent): number => {
    const payload = JSON.stringify(event)
    let sent = 0
    if (event.type === 'external-quote' || event.type === 'focus-dsh-session') {
      // Prefer top-level `dsh-host` global listeners so cross-conversation switching works even when DSH is on another chat
      let hasGlobalHost = false
      for (const [ws, meta] of clients) {
        if (ws.readyState === 1 && meta.surface === 'dsh-host') {
          hasGlobalHost = true
          try {
            ws.send(payload)
            sent++
          } catch { /* ignore */ }
        }
      }
      if (hasGlobalHost) return sent
      for (const [ws, meta] of clients) {
        if (ws.readyState !== 1 || meta.surface === 'standalone') continue
        if (event.workspace && meta.workspace && path.resolve(event.workspace) !== meta.workspace) continue
        try {
          ws.send(payload)
          sent++
        } catch { /* ignore */ }
      }
      return sent
    }
    if (event.type === 'focus-standalone') {
      for (const [ws, meta] of clients) {
        if (ws.readyState !== 1 || meta.surface !== 'standalone') continue
        if (event.workspace && meta.workspace && path.resolve(event.workspace) !== meta.workspace) continue
        try {
          ws.send(payload)
          sent++
        } catch { /* ignore */ }
      }
      return sent
    }
    if (event.type === 'host-theme' || event.type === 'host-capabilities' || event.type === 'host-shutdown') {
      for (const [ws, meta] of clients) {
        if (ws.readyState !== 1 || meta.surface !== 'standalone') continue
        try {
          ws.send(payload)
          sent++
        } catch { /* ignore */ }
      }
      return sent
    }
    for (const [ws, meta] of clients) {
      if (ws.readyState !== 1 || meta.surface === 'dsh-host') continue
      if (event.workspace && meta.workspace && path.resolve(event.workspace) !== meta.workspace) {
        continue
      }
      try {
        ws.send(payload)
        sent++
      } catch { /* ignore broken socket */ }
    }
    return sent
  }

  // Register WebSocket upgrade on DSH webServer
  if (typeof deps.webServer.registerUpgrade === 'function') {
    disposers.push(deps.webServer.registerUpgrade({
      path: WS_PATH,
      auth: request => (popoutState.auth.hasValidSessionCookie(request.headers) ? 'anonymous' : 'required'),
      handler: (req, socket, head) => {
        wss.handleUpgrade(req, socket, head, ws => {
          wss.emit('connection', ws, req)
        })
      },
    }))
  }

  // Register single prefix handler for all `/dsh-latex-workshop/*` HTTP requests
  disposers.push(deps.webServer.register({
    kind: 'prefix',
    path: ROUTE_PREFIX,
    auth: request => {
      const pathname = request.url.pathname
      // Pop-out minting always requires primary DSH host authentication
      if (pathname === API_ROUTES.popout) return 'required'
      if (popoutState.auth.hasValidSessionCookie(request.headers)) return 'anonymous'
      if (
        (request.method ?? 'GET').toUpperCase() === 'GET' &&
        pathname === API_ROUTES.standaloneHtml &&
        popoutState.auth.hasValidLaunchToken(request.url.searchParams.get(POPOUT_TOKEN_QUERY))
      ) {
        return 'anonymous'
      }
      return 'required'
    },
    handler: async (req, res) => {
      try {
        await handleHttp(req, res, resolvedDeps, broadcast, aiCaches, popoutState)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        sendJson(res, 500, { error: message })
      }
    },
  }))

  let standaloneShutdownTriggered = false
  const shutdownStandaloneWindows = (reason: string): void => {
    if (standaloneShutdownTriggered) return
    standaloneShutdownTriggered = true

    const targets: StandaloneWindowTarget[] = []
    const seenWorkspaces = new Set<string>()
    for (const [ws, meta] of clients) {
      if (meta.surface === 'standalone' && meta.workspace && !seenWorkspaces.has(meta.workspace)) {
        seenWorkspaces.add(meta.workspace)
        const folder = path.basename(meta.workspace)
        targets.push({
          titleNeedle: `${folder} — DSH LaTeX Workshop`,
          browserName: popoutState.browserByWorkspace.get(meta.workspace),
        })
      }
      if (meta.surface === 'standalone' && ws.readyState === 1) {
        try {
          ws.send(JSON.stringify({ type: 'host-shutdown', reason } satisfies WsServerEvent))
        } catch { /* ignore */ }
      }
    }
    const now = Date.now()
    for (const [wsAbs, until] of popoutState.launchingUntilByWorkspace) {
      if (now < until && !seenWorkspaces.has(wsAbs)) {
        seenWorkspaces.add(wsAbs)
        const folder = path.basename(wsAbs)
        targets.push({
          titleNeedle: `${folder} — DSH LaTeX Workshop`,
          browserName: popoutState.browserByWorkspace.get(wsAbs),
        })
      }
    }
    if (targets.length > 0) {
      closeStandaloneWindowsOnHost(targets)
    }
  }

  const onHostSigterm = (): void => { shutdownStandaloneWindows('sigterm') }
  const onHostSigint = (): void => { shutdownStandaloneWindows('sigint') }
  const onHostBeforeExit = (): void => { shutdownStandaloneWindows('before-exit') }
  process.on('SIGTERM', onHostSigterm)
  process.on('SIGINT', onHostSigint)
  process.on('beforeExit', onHostBeforeExit)

  return {
    broadcast,
    dispose: () => {
      process.off('SIGTERM', onHostSigterm)
      process.off('SIGINT', onHostSigint)
      process.off('beforeExit', onHostBeforeExit)
      shutdownStandaloneWindows('dsh-dispose')
      popoutState.auth.clear()
      for (const dispose of disposers) dispose()
      for (const [ws, meta] of clients) {
        try {
          if (meta.surface === 'standalone') {
            ws.close(1001, 'dsh-host-shutdown')
          } else {
            ws.close()
          }
        } catch { /* ignore */ }
      }
      clients.clear()
      wss.close()
    },
  }
}

interface HostPopoutState {
  lastHostTheme: HostThemeSnapshot | null
  sideChatProviders: SideChatProviderId[]
  browserByWorkspace: Map<string, string>
  launchingUntilByWorkspace: Map<string, number>
  pendingBoundsByWorkspace: Map<string, StandaloneWindowBounds>
  boundsStore: PopoutBoundsStore
  auth: PopoutAuthManager
  hasActiveStandalone: (workspaceAbs: string) => boolean
}

function normalizeSideChatProviders(raw: unknown): SideChatProviderId[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<SideChatProviderId>()
  for (const item of raw) {
    if (item === 'side-chat' || item === 'better-sidebar') {
      seen.add(item)
    }
  }
  return [...seen]
}

async function handleHttp(
  req: IncomingMessage,
  res: ServerResponse,
  deps: HostRouteDeps,
  broadcast: (event: WsServerEvent) => number,
  aiCaches: HostAiCaches,
  popoutState: HostPopoutState,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const pathname = url.pathname
  const method = (req.method ?? 'GET').toUpperCase()

  // Static PDF.js, viewer, and KaTeX assets
  if (
    pathname.startsWith(API_ROUTES.viewerAssets) ||
    pathname.startsWith(API_ROUTES.pdfjsAssets) ||
    pathname.startsWith(API_ROUTES.katexAssets) ||
    pathname.startsWith(`${ROUTE_PREFIX}/cmaps/`) ||
    pathname.startsWith(`${ROUTE_PREFIX}/standard_fonts/`) ||
    pathname.startsWith(`${ROUTE_PREFIX}/wasm/`)
  ) {
    if (deps.previewServer.serveViewerAsset(pathname, res)) return
  }

  // PDF stream with Range support
  if (pathname === API_ROUTES.pdfStream && method === 'GET') {
    const file = url.searchParams.get('file')
    const workspace = url.searchParams.get('workspace')
    if (!file || !workspace) {
      sendJson(res, 400, { error: 'workspace and file query parameters are required' })
      return
    }
    const proj = deps.workspaceManager.getOrCreate(workspace)
    const safePath = proj.assertInsideWorkspace(file)
    deps.previewServer.servePdfStream(req, res, safePath)
    return
  }

  // Workspace media asset stream (images / PDFs visible in the paper file tree)
  if (pathname === API_ROUTES.fileAsset && method === 'GET') {
    const file = url.searchParams.get('file')
    const workspace = url.searchParams.get('workspace')
    if (!file || !workspace) {
      sendJson(res, 400, { error: 'workspace and file query parameters are required' })
      return
    }
    const proj = deps.workspaceManager.getOrCreate(workspace)
    const safePath = proj.assertInsideWorkspace(file)
    deps.previewServer.serveWorkspaceAsset(req, res, safePath)
    return
  }

  // HTML preview & assets
  if (pathname === API_ROUTES.htmlPreview && method === 'GET') {
    const workspace = url.searchParams.get('workspace')
    if (!workspace) {
      sendJson(res, 400, { error: 'workspace is required' })
      return
    }
    const proj = deps.workspaceManager.getOrCreate(workspace)
    const cfg = deps.configStore.getConfig(workspace)
    const rootFile = proj.getRootFile()
    const fileParam = url.searchParams.get('file')
    const htmlPath = fileParam
      ? proj.assertInsideWorkspace(fileParam)
      : (rootFile ? getHtmlPath(rootFile, cfg, workspace) : '')
    const theme = url.searchParams.get('theme') ?? cfg['html.theme'] ?? 'normal'
    const translateParam = url.searchParams.get('translate')
    const translate = translateParam === '1'
      ? true
      : translateParam === '0'
        ? false
        : Boolean(cfg['html.translation.enabled'])
    const synctexKeybinding = (url.searchParams.get('synctex') === 'double-click'
      ? 'double-click'
      : url.searchParams.get('synctex') === 'ctrl-click'
        ? 'ctrl-click'
        : cfg['view.pdf.synctex.keybinding']) ?? 'ctrl-click'
    deps.previewServer.serveHtmlPreview(res, {
      htmlPath,
      workspace,
      rootDir: rootFile ? path.dirname(rootFile) : workspace,
      theme,
      translationEnabled: translate,
      synctexKeybinding,
    })
    return
  }

  if (pathname === API_ROUTES.htmlAsset && method === 'GET') {
    deps.previewServer.serveHtmlAsset(res, url.searchParams)
    return
  }

  // Standalone Pop-Out Workbench Shell & Bundles
  if (pathname === API_ROUTES.standaloneHtml && method === 'GET') {
    const incomingToken = url.searchParams.get(POPOUT_TOKEN_QUERY)
    if (incomingToken !== null) {
      const hostHeader = typeof req.headers.host === 'string' ? req.headers.host : undefined
      const cleanParams = new URLSearchParams(url.searchParams)
      cleanParams.delete(POPOUT_TOKEN_QUERY)
      const cleanLocation = cleanParams.toString()
        ? `${API_ROUTES.standaloneHtml}?${cleanParams.toString()}`
        : API_ROUTES.standaloneHtml
      const sessionSecret = popoutState.auth.redeemLaunchToken(incomingToken)
      if (sessionSecret) {
        const isSecure = Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted)
          || String(req.headers['x-forwarded-proto'] ?? '').toLowerCase() === 'https'
        res.writeHead(303, {
          Location: cleanLocation,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'Set-Cookie': popoutState.auth.buildSetCookieHeader(hostHeader, sessionSecret, isSecure),
        })
        res.end()
        return
      }
      if (popoutState.auth.hasValidSessionCookie(req.headers)) {
        res.writeHead(303, {
          Location: cleanLocation,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        })
        res.end()
        return
      }
      res.writeHead(401, {
        'Cache-Control': 'no-store',
        'Content-Type': 'text/plain; charset=utf-8',
      })
      res.end('unauthorized')
      return
    }
    const workspace = url.searchParams.get('workspace') ?? ''
    const themeParam = url.searchParams.get('theme')
    const effectiveTheme: 'dark' | 'light' = popoutState.lastHostTheme
      ? (popoutState.lastHostTheme.dark ? 'dark' : 'light')
      : (themeParam === 'light' || themeParam === 'dark' ? themeParam : 'light')
    const folder = workspace ? path.basename(path.resolve(workspace)) : 'LaTeX'
    const matchingTokens = popoutState.lastHostTheme && (popoutState.lastHostTheme.dark === (effectiveTheme === 'dark'))
      ? popoutState.lastHostTheme.tokens
      : undefined
    deps.previewServer.serveStandaloneHtml(res, {
      title: `${folder} — DSH LaTeX Workshop`,
      theme: effectiveTheme,
      themeTokens: matchingTokens,
    })
    return
  }

  if (pathname === API_ROUTES.standaloneRuntimeJs && method === 'GET') {
    deps.previewServer.serveStandaloneBundle('runtime', res)
    return
  }

  if (pathname === API_ROUTES.standaloneClientJs && method === 'GET') {
    deps.previewServer.serveStandaloneBundle('client', res)
    return
  }

  if (pathname === API_ROUTES.hostTheme) {
    if (method === 'GET') {
      return sendJson(res, 200, { theme: popoutState.lastHostTheme })
    }
    if (method === 'POST') {
      const body = await readJsonBody<{ workspace?: string; theme: HostThemeSnapshot }>(req)
      if (!body.theme || typeof body.theme.dark !== 'boolean') {
        return sendJson(res, 400, { error: 'theme snapshot is required' })
      }
      popoutState.lastHostTheme = {
        dark: body.theme.dark,
        tokens: body.theme.tokens && typeof body.theme.tokens === 'object' ? body.theme.tokens : {},
      }
      const delivered = broadcast({
        type: 'host-theme',
        workspace: body.workspace ? path.resolve(body.workspace) : undefined,
        theme: popoutState.lastHostTheme,
      })
      return sendJson(res, 200, { ok: true, delivered })
    }
  }

  if (pathname === API_ROUTES.hostCapabilities) {
    if (method === 'GET') {
      return sendJson(res, 200, { sideChatProviders: popoutState.sideChatProviders })
    }
    if (method === 'POST') {
      const body = await readJsonBody<{ sideChatProviders?: SideChatProviderId[] }>(req)
      const normalized = normalizeSideChatProviders(body.sideChatProviders)
      popoutState.sideChatProviders = normalized
      const delivered = broadcast({
        type: 'host-capabilities',
        sideChatProviders: normalized,
      })
      return sendJson(res, 200, { ok: true, sideChatProviders: normalized, delivered })
    }
  }

  if (pathname === API_ROUTES.popoutBounds) {
    if (method === 'GET') {
      const workspace = url.searchParams.get('workspace') ?? undefined
      const bounds = popoutState.boundsStore.get(workspace)
      return sendJson(res, 200, { bounds })
    }
    if (method === 'POST') {
      const body = await readJsonBody<{ workspace?: string; bounds?: StandaloneWindowBounds }>(req)
      const saved = popoutState.boundsStore.save(body.workspace, body.bounds)
      if (!saved) return sendJson(res, 400, { error: 'valid window bounds are required' })
      return sendJson(res, 200, { ok: true, bounds: saved })
    }
  }

  if (pathname === API_ROUTES.popout && method === 'POST') {
    const body = await readJsonBody<{
      workspace: string
      sessionId?: string
      lang?: 'zh' | 'en'
      theme?: 'dark' | 'light'
      themeSnapshot?: HostThemeSnapshot
      sideChatProviders?: SideChatProviderId[]
      origin?: string
    }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    if (body.themeSnapshot && typeof body.themeSnapshot.dark === 'boolean') {
      popoutState.lastHostTheme = body.themeSnapshot
      broadcast({ type: 'host-theme', workspace: proj.workspace, theme: body.themeSnapshot })
    }
    if (Array.isArray(body.sideChatProviders)) {
      popoutState.sideChatProviders = normalizeSideChatProviders(body.sideChatProviders)
      broadcast({ type: 'host-capabilities', sideChatProviders: popoutState.sideChatProviders })
    }
    const hostHeader = typeof req.headers.host === 'string' && req.headers.host.trim()
      ? req.headers.host.trim()
      : ''
    const isSecureReq = Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted)
      || String(req.headers['x-forwarded-proto'] ?? '').toLowerCase() === 'https'
    const baseOrigin = hostHeader
      ? `${isSecureReq ? 'https' : 'http'}://${hostHeader}`
      : (body.origin && /^https?:\/\//i.test(body.origin) ? body.origin.replace(/\/+$/, '') : 'http://127.0.0.1')
    const resolvedTheme = body.themeSnapshot
      ? (body.themeSnapshot.dark ? 'dark' : 'light')
      : (body.theme === 'light' ? 'light' : 'dark')
    const qs = new URLSearchParams({
      workspace: proj.workspace,
      lang: body.lang === 'en' ? 'en' : 'zh',
      theme: resolvedTheme,
    })
    if (body.sessionId) qs.set('sessionId', body.sessionId)
    const standaloneUrl = `${baseOrigin}${API_ROUTES.standaloneHtml}?${qs.toString()}`
    const folder = path.basename(proj.workspace)

    // Deduplicate per DSH project: if a standalone window is already connected for this workspace, focus it instead of spawning another
    if (popoutState.hasActiveStandalone(proj.workspace)) {
      broadcast({
        type: 'focus-standalone',
        workspace: proj.workspace,
        sessionId: body.sessionId,
      })
      const knownBrowser = popoutState.browserByWorkspace.get(proj.workspace)
      const focused = await focusExistingStandaloneWindow(`${folder} — DSH LaTeX Workshop`, knownBrowser)
      return sendJson(res, 200, {
        ok: true,
        alreadyOpen: true,
        focused,
        mode: knownBrowser && knownBrowser !== 'Default Browser' ? 'app-window' : 'browser',
        browserName: knownBrowser ?? 'Standalone Window',
        url: standaloneUrl,
      })
    }

    const savedBounds = popoutState.boundsStore.get(proj.workspace)
    popoutState.launchingUntilByWorkspace.set(proj.workspace, Date.now() + 5000)
    if (savedBounds) {
      popoutState.pendingBoundsByWorkspace.set(proj.workspace, savedBounds)
    }
    const launchQs = new URLSearchParams(qs)
    launchQs.set(POPOUT_TOKEN_QUERY, popoutState.auth.mintLaunchToken(proj.workspace))
    const launchUrl = `${baseOrigin}${API_ROUTES.standaloneHtml}?${launchQs.toString()}`
    const launcher = deps.popoutLauncher ?? launchStandaloneWorkbenchWindow
    try {
      const result = await launcher(launchUrl, savedBounds)
      popoutState.browserByWorkspace.set(proj.workspace, result.browserName)
      return sendJson(res, 200, { ...result, url: standaloneUrl, alreadyOpen: false, bounds: savedBounds ?? undefined })
    } catch (err) {
      popoutState.launchingUntilByWorkspace.delete(proj.workspace)
      popoutState.pendingBoundsByWorkspace.delete(proj.workspace)
      throw err
    }
  }

  if (pathname === API_ROUTES.focusDsh && method === 'POST') {
    const body = await readJsonBody<{
      workspace: string
      sessionId?: string
      target?: 'composer' | 'sidechat'
      sideChatProvider?: SideChatProviderId
    }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const target: 'composer' | 'sidechat' = body.target === 'sidechat' ? 'sidechat' : 'composer'
    const sideChatProvider = body.sideChatProvider === 'side-chat' || body.sideChatProvider === 'better-sidebar'
      ? body.sideChatProvider
      : undefined
    const delivered = broadcast({
      type: 'focus-dsh-session',
      workspace: path.resolve(body.workspace),
      sessionId: body.sessionId,
      target,
      sideChatProvider,
    })
    const activated = await activateDshHostWindow()
    return sendJson(res, 200, { ok: true, delivered, activated })
  }

  if (pathname === API_ROUTES.quoteRelay && method === 'POST') {
    const body = await readJsonBody<{
      workspace: string
      sessionId?: string
      target: 'composer' | 'sidechat'
      sideChatProvider?: SideChatProviderId
      quote: ExternalQuoteRelayPayload
    }>(req)
    if (!body.workspace || !body.quote?.text) {
      return sendJson(res, 400, { error: 'workspace and quote.text are required' })
    }
    const target: 'composer' | 'sidechat' = body.target === 'sidechat' ? 'sidechat' : 'composer'
    const sideChatProvider = body.sideChatProvider === 'side-chat' || body.sideChatProvider === 'better-sidebar'
      ? body.sideChatProvider
      : undefined
    const delivered = broadcast({
      type: 'external-quote',
      workspace: path.resolve(body.workspace),
      sessionId: body.sessionId,
      target,
      sideChatProvider,
      quote: body.quote,
    })
    const activated = delivered > 0 ? await activateDshHostWindow() : false
    return sendJson(res, 200, { ok: true, delivered, activated })
  }

  // Project snapshot & active file switch
  if (pathname === API_ROUTES.project) {
    if (method === 'GET') {
      const workspace = url.searchParams.get('workspace')
      if (!workspace) return sendJson(res, 400, { error: 'workspace is required' })
      const proj = deps.workspaceManager.getOrCreate(workspace)
      const active = url.searchParams.get('activeFile')
      if (active) {
        return sendJson(res, 200, proj.setActiveFile(active))
      }
      return sendJson(res, 200, proj.getSnapshot())
    }
    if (method === 'POST') {
      const body = await readJsonBody<{ workspace: string; activeFile?: string }>(req)
      if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
      const proj = deps.workspaceManager.getOrCreate(body.workspace)
      const snap = body.activeFile ? proj.setActiveFile(body.activeFile) : proj.getSnapshot()
      return sendJson(res, 200, snap)
    }
  }

  // Set / unlock Root File
  if (pathname === API_ROUTES.rootSet && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; rootFile: string | null; locked?: boolean }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const snap = proj.setRootFile(body.rootFile, body.locked ?? body.rootFile !== null)
    return sendJson(res, 200, snap)
  }

  // File read / write
  if (pathname === API_ROUTES.fileRead && method === 'GET') {
    const workspace = url.searchParams.get('workspace')
    const file = url.searchParams.get('file')
    if (!workspace || !file) return sendJson(res, 400, { error: 'workspace and file are required' })
    const proj = deps.workspaceManager.getOrCreate(workspace)
    return sendJson(res, 200, proj.readFile(file))
  }

  if (pathname === API_ROUTES.fileWrite && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; file: string; content: string; build?: boolean; autoSave?: boolean }>(req)
    if (!body.workspace || !body.file || typeof body.content !== 'string') {
      return sendJson(res, 400, { error: 'workspace, file, and content are required' })
    }
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    return sendJson(res, 200, proj.writeFile(body.file, body.content, Boolean(body.build), { autoSave: Boolean(body.autoSave) }))
  }

  if (pathname === API_ROUTES.fileUpload && method === 'POST') {
    const body = await readJsonBody<{
      workspace: string
      targetDir?: string
      files: Array<{ name: string; contentBase64: string; overwrite?: boolean }>
    }>(req, 50 * 1024 * 1024)
    if (!body.workspace || !Array.isArray(body.files) || body.files.length === 0) {
      return sendJson(res, 400, { error: 'workspace and files array are required' })
    }
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const uploaded = proj.uploadFiles(body.targetDir, body.files)
    return sendJson(res, 200, { uploaded, snapshot: proj.getSnapshot() })
  }

  if (pathname === API_ROUTES.fileCreate && method === 'POST') {
    const body = await readJsonBody<{
      workspace: string
      targetDir?: string
      name: string
      kind: 'file' | 'dir'
      content?: string
    }>(req)
    if (!body.workspace || !body.name?.trim()) {
      return sendJson(res, 400, { error: 'workspace and name are required' })
    }
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const created = proj.createProjectEntry(body.targetDir, body.name, body.kind === 'dir' ? 'dir' : 'file', body.content ?? '')
    return sendJson(res, 200, { created, snapshot: proj.getSnapshot() })
  }

  if (pathname === API_ROUTES.fileRename && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; path: string; newName: string }>(req)
    if (!body.workspace || !body.path || !body.newName?.trim()) {
      return sendJson(res, 400, { error: 'workspace, path, and newName are required' })
    }
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const renamed = proj.renameProjectEntry(body.path, body.newName)
    return sendJson(res, 200, { renamed, snapshot: proj.getSnapshot() })
  }

  if (pathname === API_ROUTES.fileMove && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; sourcePath: string; targetDir?: string }>(req)
    if (!body.workspace || !body.sourcePath) {
      return sendJson(res, 400, { error: 'workspace and sourcePath are required' })
    }
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const moved = proj.moveProjectEntry(body.sourcePath, body.targetDir)
    return sendJson(res, 200, { moved, snapshot: proj.getSnapshot() })
  }

  if (pathname === API_ROUTES.fileCopy && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; sourcePath: string; targetDir?: string }>(req)
    if (!body.workspace || !body.sourcePath) {
      return sendJson(res, 400, { error: 'workspace and sourcePath are required' })
    }
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const copied = proj.copyProjectEntry(body.sourcePath, body.targetDir)
    return sendJson(res, 200, { copied, snapshot: proj.getSnapshot() })
  }

  if (pathname === API_ROUTES.fileDelete && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; path: string }>(req)
    if (!body.workspace || !body.path) {
      return sendJson(res, 400, { error: 'workspace and path are required' })
    }
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const deleted = proj.deleteProjectEntry(body.path)
    return sendJson(res, 200, { deleted, snapshot: proj.getSnapshot() })
  }

  if (pathname === API_ROUTES.fileReveal && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; path: string }>(req)
    if (!body.workspace || !body.path) {
      return sendJson(res, 400, { error: 'workspace and path are required' })
    }
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const safePath = proj.assertInsideWorkspace(body.path)
    if (!fs.existsSync(safePath)) {
      return sendJson(res, 404, { error: 'Path does not exist' })
    }
    try {
      if (process.platform === 'darwin') {
        spawn('open', ['-R', safePath], { detached: true, stdio: 'ignore' }).unref()
      } else if (process.platform === 'win32') {
        spawn('explorer', [`/select,${safePath}`], { detached: true, stdio: 'ignore' }).unref()
      } else {
        const dir = fs.statSync(safePath).isDirectory() ? safePath : path.dirname(safePath)
        spawn('xdg-open', [dir], { detached: true, stdio: 'ignore' }).unref()
      }
      return sendJson(res, 200, { ok: true, path: safePath })
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) })
    }
  }

  // Build / Stop / Clean
  if (pathname === API_ROUTES.build && method === 'POST') {
    const body = await readJsonBody<{
      workspace: string
      target?: BuildTarget
      recipeName?: string
      htmlRecipeName?: string
      rootFile?: string
    }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const result = await proj.build({
      target: body.target,
      recipeName: body.recipeName,
      htmlRecipeName: body.htmlRecipeName,
      rootFile: body.rootFile,
    })
    return sendJson(res, 200, result)
  }

  if (pathname === API_ROUTES.stop && method === 'POST') {
    const body = await readJsonBody<{ workspace: string }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    deps.workspaceManager.getOrCreate(body.workspace).stopBuild()
    return sendJson(res, 200, { ok: true })
  }

  if (pathname === API_ROUTES.clean && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; rootFile?: string }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const rootFile = body.rootFile ? proj.assertInsideWorkspace(body.rootFile) : proj.getRootFile()
    if (!rootFile) return sendJson(res, 400, { error: 'No root LaTeX file found' })
    const cfg = deps.configStore.getConfig(body.workspace)
    return sendJson(res, 200, cleanAuxFiles(rootFile, cfg, body.workspace))
  }

  // Lint / Format / Wordcount / CheckCites / TeXdoc
  if (pathname === API_ROUTES.lint && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; file?: string }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    return sendJson(res, 200, { diagnostics: proj.runLintNow(body.file) })
  }

  if (pathname === API_ROUTES.format && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; file: string; content?: string }>(req)
    if (!body.workspace || !body.file) return sendJson(res, 400, { error: 'workspace and file are required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const abs = proj.assertInsideWorkspace(body.file)
    const content = typeof body.content === 'string' ? body.content : fs.readFileSync(abs, 'utf-8')
    const cfg = deps.configStore.getConfig(body.workspace)
    return sendJson(res, 200, formatDocumentContent(abs, content, cfg))
  }

  if (pathname === API_ROUTES.wordcount && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; rootFile?: string }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const rootFile = body.rootFile ? proj.assertInsideWorkspace(body.rootFile) : proj.getRootFile()
    if (!rootFile) return sendJson(res, 400, { error: 'No root LaTeX file found' })
    const cfg = deps.configStore.getConfig(body.workspace)
    return sendJson(res, 200, runWordCount(rootFile, cfg))
  }

  if (pathname === API_ROUTES.checkcites && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; rootFile?: string }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const rootFile = body.rootFile ? proj.assertInsideWorkspace(body.rootFile) : proj.getRootFile()
    if (!rootFile) return sendJson(res, 400, { error: 'No root LaTeX file found' })
    const cfg = deps.configStore.getConfig(body.workspace)
    return sendJson(res, 200, runCheckCites(rootFile, cfg, body.workspace))
  }

  if (pathname === API_ROUTES.texdoc && method === 'GET') {
    const pkg = url.searchParams.get('pkg') ?? ''
    return sendJson(res, 200, runTexdoc(pkg))
  }

  // SyncTeX Forward & Backward
  if (pathname === API_ROUTES.synctexForward && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; file: string; line: number; column?: number }>(req)
    if (!body.workspace || !body.file) return sendJson(res, 400, { error: 'workspace and file are required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const abs = proj.assertInsideWorkspace(body.file)
    const rootFile = proj.getRootFile()
    if (!rootFile) return sendJson(res, 400, { error: 'No root LaTeX file found' })
    const cfg = deps.configStore.getConfig(body.workspace)
    const pdfFile = getPdfPath(rootFile, cfg, body.workspace)
    const result = synctexForward(abs, body.line, body.column ?? 0, pdfFile, cfg['synctex.path'])
    if (!result) return sendJson(res, 404, { error: 'SyncTeX forward lookup returned no result' })
    broadcast({ type: 'synctex-forward', workspace: proj.workspace, target: result })
    return sendJson(res, 200, result)
  }

  if (pathname === API_ROUTES.synctexBackward && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; pdfFile?: string; page: number; x: number; y: number }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const cfg = deps.configStore.getConfig(body.workspace)
    const rootFile = proj.getRootFile()
    const pdfFile = body.pdfFile
      ? proj.assertInsideWorkspace(body.pdfFile)
      : (rootFile ? getPdfPath(rootFile, cfg, body.workspace) : '')
    if (!pdfFile) return sendJson(res, 400, { error: 'PDF path unavailable' })
    const result = synctexBackward(pdfFile, body.page, body.x, body.y, cfg['synctex.path'])
    if (!result) return sendJson(res, 404, { error: 'SyncTeX backward lookup returned no result' })
    broadcast({ type: 'synctex-backward', workspace: proj.workspace, target: result })
    return sendJson(res, 200, result)
  }

  // HTML -> LaTeX source reverse synchronization (supports multi-file projects & unsaved buffer overrides)
  if (pathname === API_ROUTES.syncHtmlToSource && method === 'POST') {
    const body = await readJsonBody<{
      workspace: string
      anchor: HtmlSyncAnchor
      bufferOverrides?: Record<string, string>
    }>(req)
    if (!body.workspace || !body.anchor) {
      return sendJson(res, 400, { error: 'workspace and anchor are required' })
    }
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const snap = proj.getSnapshot()
    const overrides = body.bufferOverrides ?? {}
    const texCandidates = snap.files
      .filter(f => /\.(?:tex|ltx|rtex)$/i.test(f.path))
      .sort((a, b) => (a.isCurrentRoot ? -1 : b.isCurrentRoot ? 1 : a.relativePath.localeCompare(b.relativePath)))
    const loadedFiles: Array<{ file: string; content: string }> = []
    for (const f of texCandidates) {
      try {
        const content = typeof overrides[f.path] === 'string'
          ? overrides[f.path]!
          : fs.readFileSync(f.path, 'utf-8')
        loadedFiles.push({ file: f.path, content })
      } catch {
        // Ignore unreadable file entries.
      }
    }
    const result = locateHtmlAnchorInFiles(body.anchor, loadedFiles, snap.outline)
    if (!result) return sendJson(res, 404, { error: 'HTML source location lookup returned no result' })
    return sendJson(res, 200, result)
  }

  // Completions (static + dynamic workspace \label / \cite / \input / \usepackage / \newcommand)
  if (pathname === API_ROUTES.completions && method === 'GET') {
    const workspace = url.searchParams.get('workspace')
    const staticCat = deps.completionCatalog.getStaticCatalog()
    if (!workspace) {
      return sendJson(res, 200, { ...staticCat, references: [], citations: [], files: [] })
    }
    const proj = deps.workspaceManager.getOrCreate(workspace)
    const dynamicCat = deps.completionCatalog.getWorkspaceDynamicCompletions(proj.getRootFile(), proj.workspace)
    const cmdLabels = new Set(staticCat.commands.map(c => c.label))
    const envLabels = new Set(staticCat.environments.map(e => e.label))
    const commands = [
      ...staticCat.commands,
      ...dynamicCat.extraCommands.filter(c => !cmdLabels.has(c.label)),
    ]
    const environments = [
      ...staticCat.environments,
      ...dynamicCat.extraEnvironments.filter(e => !envLabels.has(e.label)),
    ]
    return sendJson(res, 200, {
      ...staticCat,
      commands,
      environments,
      references: dynamicCat.references,
      citations: dynamicCat.citations,
      files: dynamicCat.files,
    })
  }

  // DSH available LLM providers & models catalog (for AI inline completion settings)
  if (pathname === API_ROUTES.dshModels && method === 'GET') {
    const refresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true'
    if (!deps.dshLlm) {
      return sendJson(res, 200, { providers: [], available: false })
    }
    try {
      const result = await deps.dshLlm.listProviders(refresh)
      return sendJson(res, 200, result)
    } catch (err) {
      return sendJson(res, 200, {
        providers: [],
        available: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  // English Word Dictionary: status, open-source ECDICT download/delete, fast prefix lookup & AI word suggest
  if (pathname === API_ROUTES.dictionaryStatus && method === 'GET') {
    const dict = deps.dictionaryService ?? new WordDictionaryService(process.env.DSH_HOME)
    return sendJson(res, 200, dict.getStatus())
  }

  if (pathname === API_ROUTES.dictionaryDownload && method === 'POST') {
    const body = await readJsonBody<{ url?: string; wait?: boolean }>(req)
    const dict = deps.dictionaryService ?? new WordDictionaryService(process.env.DSH_HOME)
    const status = body.wait
      ? await dict.downloadAndIndexNow(body.url)
      : dict.startDownload(body.url)
    return sendJson(res, 200, status)
  }

  if (pathname === API_ROUTES.dictionaryDelete && method === 'POST') {
    const dict = deps.dictionaryService ?? new WordDictionaryService(process.env.DSH_HOME)
    return sendJson(res, 200, dict.deleteDownloaded())
  }

  if (pathname === API_ROUTES.dictionaryLookup && method === 'GET') {
    const q = url.searchParams.get('q') ?? ''
    const limitRaw = Number.parseInt(url.searchParams.get('limit') ?? '25', 10)
    const limit = Number.isFinite(limitRaw) ? limitRaw : 25
    const dict = deps.dictionaryService ?? new WordDictionaryService(process.env.DSH_HOME)
    return sendJson(res, 200, dict.lookup(q, limit))
  }

  if (pathname === API_ROUTES.dictionaryRecordUsage && method === 'POST') {
    const body = await readJsonBody<{ word?: string; weight?: number }>(req)
    if (body.word && body.word.trim().length >= 2) {
      const dict = deps.dictionaryService ?? new WordDictionaryService(process.env.DSH_HOME)
      dict.recordWordUsage(body.word, body.weight)
    }
    return sendJson(res, 200, { ok: true })
  }

  if (pathname === API_ROUTES.dictionaryAiSuggest && method === 'POST') {
    const body = await readJsonBody<{
      workspace?: string
      prefix?: string
      context?: string
      beforeContext?: string
      afterContext?: string
      lang?: string
      limit?: number
    }>(req)
    const typed = (body.prefix ?? '').trim()
    if (typed.length < 2) {
      return sendJson(res, 200, { items: [], source: 'ai' })
    }
    const cfg = deps.configStore.getConfig(body.workspace)
    if (!deps.dshLlm) {
      return sendJson(res, 200, { items: [], source: 'ai', unavailable: true })
    }
    const maxItems = Math.max(3, Math.min(10, body.limit ?? 7))
    const langKey = body.lang === 'en' ? 'en' : 'zh'
    const isEn = langKey === 'en'

    // Separate model config for Word Completion AI (falls back to Tab AI model if unset, then Auto)
    const configuredProvider =
      cfg['dsh.completion.dictionary.ai.provider'] ||
      cfg['dsh.completion.ai.provider'] ||
      ''
    const configuredModel =
      cfg['dsh.completion.dictionary.ai.model'] ||
      cfg['dsh.completion.ai.model'] ||
      ''
    const modelKey = `${configuredProvider}::${configuredModel}`

    const beforeTail = normalizeContextSlice(
      typeof body.beforeContext === 'string'
        ? body.beforeContext
        : (body.context ?? ''),
    ).slice(-180)
    const afterHead = normalizeContextSlice(
      typeof body.afterContext === 'string' ? body.afterContext : '',
    ).slice(0, 80)
    const typedLower = typed.toLowerCase()

    const cached = lookupHostWordAiCache(aiCaches.wordAi, {
      modelKey,
      lang: langKey,
      beforeTail,
      afterHead,
      typedLower,
    })
    if (cached) {
      return sendJson(res, 200, {
        items: cached.items.slice(0, maxItems),
        source: 'ai',
        provider: cached.provider,
        model: cached.model,
        cached: true,
      })
    }

    const contextSnippet = (
      typeof body.context === 'string' && body.context.trim()
        ? body.context
        : `${beforeTail}[${typed}]${afterHead}`
    ).slice(-320).trim()
    const system = isEn
      ? [
          'You are a fast academic writing word-completion assistant.',
          'Given surrounding context and the partial or possibly misspelled letters the author is typing, provide 5-7 best candidate English words with concise meanings.',
          'Output ONLY a compact JSON array with no markdown fences or extra text:',
          '[{"word":"however","phonetic":"haʊˈevər","translation":"adv. nevertheless; on the other hand"}]',
        ].join('\n')
      : [
          '你是一个补全助手，你需要协助作者快速写作。',
          '你当前的任务是根据上下文给出用户正在输入的单词备选补全，用户可能输入了单词的一个部分，也可能有错误的字母，你需要提供 5-7 个备选英文单词并附上简明音标与中文释义。',
          '严格只输出紧凑 JSON 数组，不要输出多余说明或代码块标记，格式如下：',
          '[{"word":"however","phonetic":"haʊˈevər","translation":"adv. 然而；但是"}]',
        ].join('\n')
    const userText = [
      `用户输入附近的上下文【${contextSnippet || '(无)'}】`,
      `用户正在输入的字母【${typed}】`,
    ].join('\n')

    const ac = new AbortController()
    const onClose = () => ac.abort()
    req.on('close', onClose)
    const timer = setTimeout(() => ac.abort(), 16000)
    try {
      const resp = await deps.dshLlm.runPrompt({
        provider: configuredProvider || undefined,
        model: configuredModel || undefined,
        system,
        userText,
        maxTokens: 700,
        signal: ac.signal,
      })
      const items = parseAiWordSuggestions(resp.text, maxItems)
      if (items.length > 0) {
        storeHostWordAiCache(aiCaches.wordAi, {
          modelKey,
          lang: langKey,
          beforeTail,
          afterHead,
          typedLower,
          items,
          provider: resp.provider,
          model: resp.model,
        })
      }
      return sendJson(res, 200, {
        items,
        source: 'ai',
        provider: resp.provider,
        model: resp.model,
        cached: false,
      })
    } catch (err) {
      if (ac.signal.aborted) {
        return sendJson(res, 200, { items: [], source: 'ai', aborted: true })
      }
      return sendJson(res, 200, {
        items: [],
        source: 'ai',
        error: err instanceof Error ? err.message : String(err),
      })
    } finally {
      clearTimeout(timer)
      req.off('close', onClose)
    }
  }

  // AI-driven contextual LaTeX inline ghost-text completion (Fill-in-the-Middle, supports streaming NDJSON)
  if (pathname === API_ROUTES.aiComplete && method === 'POST') {
    const body = await readJsonBody<{
      workspace?: string
      file?: string
      prefix?: string
      suffix?: string
      line?: number
      column?: number
      stream?: boolean
      immediate?: boolean
    }>(req)
    const cfg = deps.configStore.getConfig(body.workspace)
    if (!cfg['dsh.completion.ai.enabled']) {
      return sendJson(res, 200, { completion: '', disabled: true })
    }
    const rawPrefix = typeof body.prefix === 'string' ? body.prefix : ''
    const rawSuffix = typeof body.suffix === 'string' ? body.suffix : ''
    if (!rawPrefix.trim()) {
      return sendJson(res, 200, { completion: '' })
    }
    const prefix = rawPrefix.slice(-INLINE_BEFORE)
    const suffix = rawSuffix.slice(0, INLINE_AFTER)
    const configuredProvider = cfg['dsh.completion.ai.provider'] || ''
    const configuredModel = cfg['dsh.completion.ai.model'] || ''
    const modelKey = `${configuredProvider}::${configuredModel}`

    const plan = inlinePrompt(prefix, suffix)
    if (!deps.dshLlm || (plan.figure && !plan.figure.generateCaption)) {
      const completion = plan.figure ? sanitizeAiCompletion('', prefix, suffix, false, plan) : ''
      return sendJson(res, 200, { completion, done: true, unavailable: !deps.dshLlm && !completion })
    }

    // Host-side context cache lookup (exact hit, prefix-continuation slice, or exact-match suppression)
    const cachedInline = lookupHostInlineAiCache(aiCaches.inlineAi, { modelKey, prefix, suffix })
    if (cachedInline) {
      if (cachedInline.kind === 'exhausted' && !body.immediate) {
        if (body.stream) {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' })
          res.end(`${JSON.stringify({ completion: '', provider: cachedInline.provider, model: cachedInline.model, cached: true, matchedExact: true, done: true })}\n`)
          return
        }
        return sendJson(res, 200, {
          completion: '',
          provider: cachedInline.provider,
          model: cachedInline.model,
          cached: true,
          matchedExact: true,
        })
      }
      if (cachedInline.completion) {
        if (body.stream) {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' })
          res.end(`${JSON.stringify({ completion: cachedInline.completion, provider: cachedInline.provider, model: cachedInline.model, cached: true, done: true })}\n`)
          return
        }
        return sendJson(res, 200, {
          completion: cachedInline.completion,
          provider: cachedInline.provider,
          model: cachedInline.model,
          cached: true,
        })
      }
    }

    const ac = new AbortController()
    const onClose = () => ac.abort()
    res.on('close', onClose)
    const timer = setTimeout(onClose, 18000)
    const options = {
      provider: configuredProvider || undefined,
      model: configuredModel || undefined,
      system: plan.system,
      userText: plan.userText,
      maxTokens: 180,
      signal: ac.signal,
    }
    let provider = configuredProvider
    let model = configuredModel
    let raw = ''
    const finish = (completion: string, error?: string) => {
      if (res.destroyed || res.writableEnded) return
      const result = { completion, provider, model, cached: false, error, aborted: ac.signal.aborted }
      if (res.headersSent) res.end(`${JSON.stringify({ ...result, done: true })}\n`)
      else sendJson(res, 200, result)
    }
    try {
      if (deps.dshLlm.streamPrompt) {
        if (body.stream) res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Accel-Buffering': 'no',
        })
        let lastSent = ''
        for await (const chunk of deps.dshLlm.streamPrompt(options)) {
          if (ac.signal.aborted) break
          raw += chunk.delta
          provider = chunk.provider || provider
          model = chunk.model || model
          if (!body.stream) continue
          const completion = sanitizeAiCompletion(raw, prefix, suffix, true, plan)
          if (completion !== lastSent) {
            lastSent = completion
            res.write(`${JSON.stringify({ completion, provider, model, done: false })}\n`)
          }
        }
      } else {
        const result = await deps.dshLlm.runPrompt(options)
        raw = result.text
        provider = result.provider
        model = result.model
      }
      if (ac.signal.aborted) return finish(sanitizeAiCompletion('', prefix, suffix, false, plan))
      const completion = sanitizeAiCompletion(raw, prefix, suffix, false, plan)
      if (completion && completion !== plan.figure?.template) storeHostInlineAiCache(aiCaches.inlineAi, { modelKey, prefix, suffix, completion, provider, model })
      return finish(completion)
    } catch (err) {
      if (plan.figure && !res.destroyed) return finish(sanitizeAiCompletion('', prefix, suffix, false, plan))
      return finish('', ac.signal.aborted ? undefined : err instanceof Error ? err.message : String(err))
    } finally {
      clearTimeout(timer)
      res.off('close', onClose)
    }
  }

  // Translation: HTML / Generic text (supports NDJSON streaming when body.stream === true)
  if (pathname === API_ROUTES.translate && method === 'POST') {
    const body = await readJsonBody<TranslationRequestPayload>(req)
    const cfg = deps.configStore.getConfig(body.workspace)
    if (body.stream) {
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      })
      const ac = new AbortController()
      const onClose = () => ac.abort()
      res.on('close', onClose)
      const writeChunk = (obj: Record<string, unknown>) => {
        if (!res.destroyed && !res.writableEnded) {
          res.write(`${JSON.stringify(obj)}\n`)
        }
      }
      try {
        const rawSource = body.parts.join('\n\n')
        const result = await deps.translationService.translateSingleStream(rawSource, cfg, {
          engine: body.engine,
          sourceLanguage: body.sourceLanguage,
          targetLanguage: body.targetLanguage,
          signal: ac.signal,
          onDelta: (text, info) => {
            writeChunk({ type: 'delta', text, engine: info.engine, fallback: info.fallback })
          },
        })
        writeChunk({
          type: 'done',
          text: result.text,
          engine: result.engine,
          targetLanguage: result.targetLanguage,
          cached: result.cached,
          fallback: result.fallback,
        })
      } catch (err) {
        if (!ac.signal.aborted) {
          writeChunk({ type: 'error', error: err instanceof Error ? err.message : String(err) })
        }
      } finally {
        res.off('close', onClose)
        if (!res.destroyed && !res.writableEnded) res.end()
      }
      return
    }
    const result = await deps.translationService.translate(body, cfg)
    return sendJson(res, 200, result)
  }

  if (pathname === API_ROUTES.translateTest && method === 'POST') {
    const body = await readJsonBody<{
      engine: TranslationEngineName
      workspace?: string
      isFallback?: boolean
      configOverride?: Partial<LatexWorkshopConfig>
    }>(req)
    const baseCfg = deps.configStore.getConfig(body.workspace)
    const effectiveCfg = body.configOverride ? mergeLatexConfig(baseCfg, body.configOverride) : baseCfg
    const result = await deps.translationService.testConnection(body.engine, effectiveCfg, Boolean(body.isFallback))
    return sendJson(res, 200, result)
  }

  // Translation: PDF overlay (SyncTeX backward -> extract LaTeX block -> math-preserving translate)
  if (pathname === API_ROUTES.translatePdf && method === 'POST') {
    const body = await readJsonBody<PdfTranslationRequestPayload>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const cfg = deps.configStore.getConfig(body.workspace)
    const rootFile = proj.getRootFile()
    const pdfFile = body.pdfFile
      ? proj.assertInsideWorkspace(body.pdfFile)
      : (rootFile ? getPdfPath(rootFile, cfg, body.workspace) : '')

    let sourceFile = rootFile ?? ''
    let startLine = 1
    let endLine = 1
    const explicitSelection = body.selectedText?.trim() ?? ''
    let sourceLatex = explicitSelection

    if (pdfFile && fs.existsSync(pdfFile)) {
      const loc = synctexBackward(pdfFile, body.page, body.x, body.y, cfg['synctex.path'])
      const endLoc = (
        typeof body.endPage === 'number' &&
        typeof body.endX === 'number' &&
        typeof body.endY === 'number' &&
        (body.endPage !== body.page || Math.abs(body.endX - body.x) > 4 || Math.abs(body.endY - body.y) > 4)
      )
        ? synctexBackward(pdfFile, body.endPage, body.endX, body.endY, cfg['synctex.path'])
        : null
      if (loc && fs.existsSync(loc.file)) {
        sourceFile = loc.file
        startLine = loc.line
        endLine = endLoc && endLoc.file === loc.file ? Math.max(loc.line, endLoc.line) : loc.line
        if (explicitSelection) {
          const matched = extractLatexSelectionFromFile(
            loc.file,
            Math.min(loc.line, endLoc && endLoc.file === loc.file ? endLoc.line : loc.line),
            Math.max(loc.line, endLoc && endLoc.file === loc.file ? endLoc.line : loc.line),
            explicitSelection,
          )
          if (matched) {
            sourceLatex = matched.source
            startLine = matched.startLine
            endLine = matched.endLine
          }
        } else {
          const block = extractLatexBlockFromFile(loc.file, loc.line)
          if (block) {
            sourceLatex = block.source
            startLine = block.startLine
            endLine = block.endLine
          }
        }
      }
    }

    if (!sourceLatex) {
      return sendJson(res, 404, { error: 'Unable to locate source LaTeX block at clicked PDF position.' })
    }

    if (body.stream) {
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      })
      const ac = new AbortController()
      const onClose = () => ac.abort()
      res.on('close', onClose)
      const writeChunk = (obj: Record<string, unknown>) => {
        if (!res.destroyed && !res.writableEnded) {
          res.write(`${JSON.stringify(obj)}\n`)
        }
      }
      // Compute PDF highlight boxes for the resolved source block so the PDF immediately highlights the translated block
      let highlightBoxes: Array<{ page: number; h: number; v: number; width: number; height: number }> | undefined
      let highlightPage = body.page
      if (!explicitSelection && pdfFile && sourceFile && fs.existsSync(pdfFile) && fs.existsSync(sourceFile)) {
        const boxMap = new Map<string, { page: number; h: number; v: number; width: number; height: number }>()
        const span = Math.max(1, endLine - startLine + 1)
        const step = span > 12 ? Math.ceil(span / 10) : 1
        const sampleLines = new Set<number>([startLine, endLine])
        for (let ln = startLine; ln <= endLine; ln += step) sampleLines.add(ln)
        for (const ln of sampleLines) {
          const fwd = synctexForward(sourceFile, ln, 0, pdfFile, cfg['synctex.path'])
          if (!fwd) continue
          const fwdBoxes = fwd.boxes && fwd.boxes.length > 0
            ? fwd.boxes
            : (typeof fwd.h === 'number' && typeof fwd.v === 'number' && (fwd.width ?? 0) > 0
              ? [{ page: fwd.page, h: fwd.h, v: fwd.v, width: fwd.width!, height: fwd.height ?? 11 }]
              : [])
          for (const b of fwdBoxes) {
            if (b.page !== body.page) continue
            const key = `${b.page}:${Math.round(b.h)}:${Math.round(b.v)}:${Math.round(b.width)}`
            if (!boxMap.has(key)) boxMap.set(key, b)
          }
        }
        if (boxMap.size > 0) {
          highlightBoxes = Array.from(boxMap.values())
          highlightPage = body.page
        }
      }

      writeChunk({
        type: 'meta',
        sourceFile,
        startLine,
        endLine,
        sourceLatex,
        highlightPage,
        boxes: highlightBoxes,
      })

      try {
        const translated = await translateLatexBlockStream(sourceLatex, deps.translationService, cfg, {
          sourceLanguage: body.sourceLanguage,
          targetLanguage: body.targetLanguage,
          signal: ac.signal,
          onDelta: (text, info) => {
            writeChunk({ type: 'delta', text, engine: info.engine, fallback: info.fallback })
          },
        })
        writeChunk({
          type: 'done',
          sourceFile,
          startLine,
          endLine,
          sourceLatex,
          text: translated.translatedLatex,
          engine: translated.engine,
          cached: translated.cached,
          fallback: translated.fallback,
        })
      } catch (err) {
        if (!ac.signal.aborted) {
          writeChunk({ type: 'error', error: err instanceof Error ? err.message : String(err) })
        }
      } finally {
        res.off('close', onClose)
        if (!res.destroyed && !res.writableEnded) res.end()
      }
      return
    }

    const translated = await translateLatexBlock(sourceLatex, deps.translationService, cfg, {
      sourceLanguage: body.sourceLanguage,
      targetLanguage: body.targetLanguage,
    })
    return sendJson(res, 200, {
      sourceFile,
      startLine,
      endLine,
      sourceLatex,
      ...translated,
    })
  }

  // Config CRUD & VS Code Import/Export
  if (pathname === API_ROUTES.config) {
    const workspace = url.searchParams.get('workspace') ?? undefined
    if (method === 'GET') {
      const cfg = deps.configStore.getConfig(workspace)
      const exportFormat = url.searchParams.get('format')
      if (exportFormat === 'vscode') {
        return sendJson(res, 200, exportVsCodeSettings(cfg))
      }
      return sendJson(res, 200, {
        config: redactConfigForClient(cfg),
        scope: workspace ? 'workspace' : 'global',
      })
    }
    if (method === 'POST') {
      const body = await readJsonBody<{
        scope?: 'global' | 'workspace'
        workspace?: string
        patch: Partial<LatexWorkshopConfig>
      }>(req)
      const saved = body.scope === 'workspace' && body.workspace
        ? deps.configStore.saveWorkspaceConfig(body.workspace, body.patch)
        : deps.configStore.saveGlobalConfig(body.patch)
      setCustomToolPath(deps.configStore.getConfig(body.workspace)['latex.env.path'])
      deps.workspaceManager.onConfigUpdated(body.workspace)
      const redacted = redactConfigForClient(saved)
      broadcast({ type: 'config-updated', workspace: body.workspace, config: redacted })
      return sendJson(res, 200, { config: redacted })
    }
  }

  if (pathname === API_ROUTES.configImport && method === 'POST') {
    const body = await readJsonBody<{
      settings: Record<string, unknown>
      workspace?: string
    }>(req)
    const { config, importedKeys } = deps.configStore.importFromVsCode(body.settings ?? {}, body.workspace)
    setCustomToolPath(deps.configStore.getConfig(body.workspace)['latex.env.path'])
    const redacted = redactConfigForClient(config)
    broadcast({ type: 'config-updated', workspace: body.workspace, config: redacted })
    return sendJson(res, 200, { config: redacted, importedKeys })
  }

  // Standalone LaTeX History & Diff
  if (pathname === API_ROUTES.historyList && method === 'GET') {
    const workspace = url.searchParams.get('workspace')
    if (!workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const file = url.searchParams.get('file') ?? undefined
    const proj = deps.workspaceManager.getOrCreate(workspace)
    return sendJson(res, 200, {
      entries: proj.listHistory(file),
      stats: proj.getHistoryStats(),
    })
  }

  if (pathname === API_ROUTES.historyCheckpoint && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; file?: string; label?: string }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const entry = proj.createHistoryCheckpoint(body.file, body.label)
    return sendJson(res, 200, { entry, stats: proj.getHistoryStats() })
  }

  if (pathname === API_ROUTES.historyLabel && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; entryId: string; label: string }>(req)
    if (!body.workspace || !body.entryId) return sendJson(res, 400, { error: 'workspace and entryId are required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const entry = proj.labelHistoryEntry(body.entryId, body.label ?? '')
    return sendJson(res, 200, { entry, stats: proj.getHistoryStats() })
  }

  if (pathname === API_ROUTES.historyDiff && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; baseId: string; targetId?: string | 'current'; relativePath?: string }>(req)
    if (!body.workspace || !body.baseId) return sendJson(res, 400, { error: 'workspace and baseId are required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const diff = proj.diffHistory(body.baseId, body.targetId ?? 'current', body.relativePath)
    return sendJson(res, 200, diff)
  }

  if (pathname === API_ROUTES.historyRestore && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; entryId: string; relativePath?: string; restoreAll?: boolean }>(req)
    if (!body.workspace || !body.entryId) return sendJson(res, 400, { error: 'workspace and entryId are required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const restored = proj.restoreHistory(body.entryId, {
      relativePath: body.relativePath,
      restoreAll: Boolean(body.restoreAll),
    })
    return sendJson(res, 200, restored)
  }

  if (pathname === API_ROUTES.historyBlob && method === 'GET') {
    const workspace = url.searchParams.get('workspace')
    const hash = url.searchParams.get('hash')
    const ext = (url.searchParams.get('ext') ?? '').toLowerCase()
    if (!workspace || !hash) return sendJson(res, 400, { error: 'workspace and hash are required' })
    const proj = deps.workspaceManager.getOrCreate(workspace)
    const buf = proj.readHistoryBlob(hash)
    if (!buf) {
      res.writeHead(404)
      res.end('History blob not found')
      return
    }
    const mimeByExt: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.bmp': 'image/bmp',
      '.pdf': 'application/pdf',
    }
    res.writeHead(200, {
      'Content-Type': mimeByExt[ext] ?? 'application/octet-stream',
      'Content-Length': String(buf.length),
      'Cache-Control': 'public, max-age=3600',
    })
    res.end(buf)
    return
  }

  if (pathname === API_ROUTES.historyPrune && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; keepLatestAuto?: number; maxAgeDays?: number; file?: string }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const result = proj.pruneHistory({
      keepLatestAuto: body.keepLatestAuto,
      maxAgeDays: body.maxAgeDays,
    })
    return sendJson(res, 200, {
      ...result,
      entries: proj.listHistory(body.file),
    })
  }

  // Bidirectional Review Annotations (Plugin-only, survives small edits & compiles)
  if (pathname === API_ROUTES.annotations) {
    if (method === 'GET') {
      const workspace = url.searchParams.get('workspace')
      if (!workspace) return sendJson(res, 400, { error: 'workspace is required' })
      const file = url.searchParams.get('file') ?? undefined
      const author = (url.searchParams.get('author') as AnnotationAuthor | null) ?? undefined
      const status = (url.searchParams.get('status') as AnnotationStatus | null) ?? undefined
      const proj = deps.workspaceManager.getOrCreate(workspace)
      return sendJson(res, 200, { annotations: proj.listAnnotations({ file, author, status }) })
    }
    if (method === 'POST') {
      const body = await readJsonBody<{
        workspace: string
        file?: string
        line: number
        endLine?: number
        anchorText?: string
        targetView?: 'latex' | 'pdf' | 'html'
        pdfPage?: number
        author?: AnnotationAuthor
        content: string
        category?: AnnotationCategory
      }>(req)
      if (!body.workspace || !body.content?.trim()) {
        return sendJson(res, 400, { error: 'workspace and content are required' })
      }
      const proj = deps.workspaceManager.getOrCreate(body.workspace)
      const created = proj.addAnnotation({
        file: body.file,
        line: body.line ?? 1,
        endLine: body.endLine,
        anchorText: body.anchorText,
        targetView: body.targetView ?? 'latex',
        pdfPage: body.pdfPage,
        author: body.author ?? 'user',
        content: body.content,
        category: body.category ?? 'comment',
      })
      return sendJson(res, 200, { annotation: created, annotations: proj.listAnnotations() })
    }
  }

  if (pathname === API_ROUTES.annotationResolve && method === 'POST') {
    const body = await readJsonBody<{
      workspace: string
      id: string
      status?: AnnotationStatus
      resolutionNote?: string
    }>(req)
    if (!body.workspace || !body.id) return sendJson(res, 400, { error: 'workspace and id are required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const updated = proj.resolveAnnotation(body.id, body.status ?? 'resolved', body.resolutionNote)
    return sendJson(res, 200, { annotation: updated, annotations: proj.listAnnotations() })
  }

  if (pathname === API_ROUTES.annotationDelete && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; id: string }>(req)
    if (!body.workspace || !body.id) return sendJson(res, 400, { error: 'workspace and id are required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    return sendJson(res, 200, { ok: proj.deleteAnnotation(body.id), annotations: proj.listAnnotations() })
  }

  // Project-wide full-text search (caseSensitive / regex / wholeWord)
  if (pathname === API_ROUTES.search && method === 'POST') {
    const body = await readJsonBody<{
      workspace: string
      query: string
      caseSensitive?: boolean
      regex?: boolean
      wholeWord?: boolean
      maxMatches?: number
      bufferOverrides?: Record<string, string>
    }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const snap = proj.getSnapshot()
    const result = searchProjectFiles(snap.files, {
      query: body.query ?? '',
      caseSensitive: Boolean(body.caseSensitive),
      regex: Boolean(body.regex),
      wholeWord: Boolean(body.wholeWord),
      maxMatches: body.maxMatches,
      bufferOverrides: body.bufferOverrides,
    })
    return sendJson(res, 200, result)
  }

  // Project-wide TODO comment & \todo{} scanner
  if (pathname === API_ROUTES.todos) {
    if (method === 'GET') {
      const workspace = url.searchParams.get('workspace')
      if (!workspace) return sendJson(res, 400, { error: 'workspace is required' })
      const proj = deps.workspaceManager.getOrCreate(workspace)
      const snap = proj.getSnapshot()
      return sendJson(res, 200, { items: scanProjectTodos(snap.files) })
    }
    if (method === 'POST') {
      const body = await readJsonBody<{
        workspace: string
        bufferOverrides?: Record<string, string>
      }>(req)
      if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
      const proj = deps.workspaceManager.getOrCreate(body.workspace)
      const snap = proj.getSnapshot()
      return sendJson(res, 200, { items: scanProjectTodos(snap.files, body.bufferOverrides) })
    }
  }

  if (pathname === API_ROUTES.navigate && method === 'POST') {
    const body = await readJsonBody<{
      workspace: string
      file?: string
      line: number
      endLine?: number
      view?: 'latex' | 'pdf' | 'html'
      message?: string
      openTab?: boolean
    }>(req)
    if (!body.workspace) return sendJson(res, 400, { error: 'workspace is required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const payload = proj.navigateHighlight({
      file: body.file,
      line: body.line ?? 1,
      endLine: body.endLine,
      view: body.view,
      message: body.message,
      openTab: body.openTab,
    })
    return sendJson(res, 200, { ok: true, payload })
  }

  // Toolchain environment health check
  if (pathname === API_ROUTES.envCheck && method === 'GET') {
    const workspace = url.searchParams.get('workspace') ?? undefined
    const cfg = deps.configStore.getConfig(workspace)
    setCustomToolPath(cfg['latex.env.path'])
    return sendJson(res, 200, { tools: checkEnvironmentToolchain() })
  }

  sendJson(res, 404, { error: `Unknown endpoint: ${pathname}` })
}

async function readJsonBody<T>(req: IncomingMessage, maxBytes = 12 * 1024 * 1024): Promise<T> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string)
    total += buf.length
    if (total > maxBytes) {
      throw new Error(`Request payload exceeds ${Math.round(maxBytes / (1024 * 1024))}MB limit`)
    }
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim()
  if (!raw) return {} as T
  return JSON.parse(raw) as T
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}
