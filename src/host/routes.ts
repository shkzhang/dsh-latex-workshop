/**
 * Registers all `/dsh-latex-workshop/*` HTTP REST endpoints, static preview routes,
 * and the `/dsh-latex-workshop/ws` WebSocket upgrade route on DSH's `ctx.webServer`.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import { API_ROUTES, ROUTE_PREFIX, WS_PATH } from '../shared/routes.js'
import { exportVsCodeSettings, mergeLatexConfig, redactConfigForClient } from '../shared/config-schema.js'
import { locateHtmlAnchorInFiles } from '../shared/html-sync.js'
import type {
  AnnotationAuthor,
  AnnotationCategory,
  AnnotationStatus,
  HtmlSyncAnchor,
  LatexWorkshopConfig,
  PdfTranslationRequestPayload,
  TranslationEngineName,
  TranslationRequestPayload,
  WsServerEvent,
} from '../shared/types.js'
import type { BuildTarget } from '../engine/compile/builder.js'
import { getHtmlPath, getPdfPath } from '../engine/compile/recipe.js'
import { synctexBackward, synctexForward } from '../engine/locate/synctex.js'
import {
  extractLatexBlockFromFile,
  extractLatexSelectionFromFile,
  translateLatexBlock,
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
import type { CompletionCatalog } from '../engine/completion/catalog.js'
import type { WorkspaceManager } from '../engine/workspace-manager.js'
import type { LatexConfigStore } from './config-store.js'
import type { PreviewServer } from './preview-server.js'

export interface DshWebServerLike {
  register(route: {
    kind: 'exact' | 'prefix'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }): () => void
  registerUpgrade?(route: {
    path: string
    handler: (req: IncomingMessage, socket: Duplex, head: Buffer) => void | Promise<void>
  }): () => void
}

export interface HostRouteDeps {
  webServer: DshWebServerLike
  workspaceManager: WorkspaceManager
  configStore: LatexConfigStore
  previewServer: PreviewServer
  translationService: TranslationService
  completionCatalog: CompletionCatalog
}

export function mountHostRoutes(deps: HostRouteDeps): {
  broadcast: (event: WsServerEvent) => void
  dispose: () => void
} {
  const disposers: Array<() => void> = []
  const wss = new WebSocketServer({ noServer: true })
  const clients = new Map<WebSocket, { workspace?: string }>()

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const workspace = url.searchParams.get('workspace') ?? undefined
    clients.set(ws, { workspace: workspace ? path.resolve(workspace) : undefined })

    ws.on('message', raw => {
      try {
        const msg = JSON.parse(raw.toString('utf-8')) as { type?: string; workspace?: string }
        if (msg.type === 'subscribe' && msg.workspace) {
          const abs = path.resolve(msg.workspace)
          clients.set(ws, { workspace: abs })
          const proj = deps.workspaceManager.getOrCreate(abs)
          ws.send(JSON.stringify({ type: 'snapshot', workspace: abs, snapshot: proj.getSnapshot() } satisfies WsServerEvent))
        }
      } catch {
        // Ignore malformed client WS messages.
      }
    })

    ws.on('close', () => { clients.delete(ws) })
    ws.on('error', () => { clients.delete(ws) })
  })

  const broadcast = (event: WsServerEvent): void => {
    const payload = JSON.stringify(event)
    for (const [ws, meta] of clients) {
      if (ws.readyState !== 1) continue
      if (event.workspace && meta.workspace && path.resolve(event.workspace) !== meta.workspace) {
        continue
      }
      try { ws.send(payload) } catch { /* ignore broken socket */ }
    }
  }

  // Register WebSocket upgrade on DSH webServer
  if (typeof deps.webServer.registerUpgrade === 'function') {
    disposers.push(deps.webServer.registerUpgrade({
      path: WS_PATH,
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
    handler: async (req, res) => {
      try {
        await handleHttp(req, res, deps, broadcast)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        sendJson(res, 500, { error: message })
      }
    },
  }))

  return {
    broadcast,
    dispose: () => {
      for (const dispose of disposers) dispose()
      for (const ws of clients.keys()) {
        try { ws.close() } catch { /* ignore */ }
      }
      clients.clear()
      wss.close()
    },
  }
}

async function handleHttp(
  req: IncomingMessage,
  res: ServerResponse,
  deps: HostRouteDeps,
  broadcast: (event: WsServerEvent) => void,
): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const pathname = url.pathname
  const method = (req.method ?? 'GET').toUpperCase()

  // Static PDF.js, viewer, and KaTeX assets
  if (
    pathname.startsWith(API_ROUTES.viewerAssets) ||
    pathname.startsWith(API_ROUTES.pdfjsAssets) ||
    pathname.startsWith(API_ROUTES.katexAssets)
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
    const translate = url.searchParams.get('translate') === '1' || cfg['html.translation.enabled']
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

  // Completions (static + dynamic workspace \label / \cite / \input)
  if (pathname === API_ROUTES.completions && method === 'GET') {
    const workspace = url.searchParams.get('workspace')
    const staticCat = deps.completionCatalog.getStaticCatalog()
    if (!workspace) {
      return sendJson(res, 200, { ...staticCat, references: [], citations: [], files: [] })
    }
    const proj = deps.workspaceManager.getOrCreate(workspace)
    const dynamicCat = deps.completionCatalog.getWorkspaceDynamicCompletions(proj.getRootFile(), proj.workspace)
    return sendJson(res, 200, { ...staticCat, ...dynamicCat })
  }

  // Translation: HTML / Generic text
  if (pathname === API_ROUTES.translate && method === 'POST') {
    const body = await readJsonBody<TranslationRequestPayload>(req)
    const cfg = deps.configStore.getConfig(body.workspace)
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

  if (pathname === API_ROUTES.historyDiff && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; baseId: string; targetId?: string | 'current' }>(req)
    if (!body.workspace || !body.baseId) return sendJson(res, 400, { error: 'workspace and baseId are required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const diff = proj.diffHistory(body.baseId, body.targetId ?? 'current')
    return sendJson(res, 200, diff)
  }

  if (pathname === API_ROUTES.historyRestore && method === 'POST') {
    const body = await readJsonBody<{ workspace: string; entryId: string }>(req)
    if (!body.workspace || !body.entryId) return sendJson(res, 400, { error: 'workspace and entryId are required' })
    const proj = deps.workspaceManager.getOrCreate(body.workspace)
    const restored = proj.restoreHistory(body.entryId)
    return sendJson(res, 200, restored)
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
    return sendJson(res, 200, { tools: checkEnvironmentToolchain() })
  }

  sendJson(res, 404, { error: `Unknown endpoint: ${pathname}` })
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string)
    total += buf.length
    if (total > 12 * 1024 * 1024) {
      throw new Error('Request payload exceeds 12MB limit')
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
