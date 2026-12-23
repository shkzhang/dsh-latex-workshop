import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { Context } from '@deepseek-ai/cordis'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { API_ROUTES, WS_PATH } from '../src/shared/routes.js'
import { CompletionCatalog } from '../src/engine/completion/catalog.js'
import { TranslationService } from '../src/engine/translate/translation.js'
import { WorkspaceManager } from '../src/engine/workspace-manager.js'
import { LatexConfigStore } from '../src/host/config-store.js'
import { registerLatexAgentTools } from '../src/host/agent-tools.js'
import type { WsServerEvent } from '../src/shared/types.js'
import { PreviewServer } from '../src/host/preview-server.js'
import {
  buildChromiumAppArgs,
  POPOUT_TOKEN_QUERY,
  PopoutAuthManager,
  PopoutBoundsStore,
  resolveChromiumAppBrowser,
  sanitizeStandaloneWindowBounds,
} from '../src/host/popout.js'
import { mountHostRoutes, type DshWebAuthPolicy, type DshWebAuthRequestLike } from '../src/host/routes.js'
import { detectHostDarkTheme, resolveHostWebSocketUrl, serializeHostThemeSnapshot } from '../src/client/api.js'
import { insertLatexQuoteIntoDshSideChat } from '../src/client/quote-bridge.js'
import { buildExternalConflictDiff } from '../src/shared/line-diff.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')

describe('Host HTTP & WebSocket routes end-to-end', () => {
  let server: http.Server
  let baseUrl: string
  let wsBaseUrl: string
  let tmpHome: string
  let tmpWs: string
  let prevDshHome: string | undefined
  let disposeRoutes: () => void
  let wsManager: WorkspaceManager
  let configStore: LatexConfigStore

  beforeAll(async () => {
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-home-'))
    tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-ws-'))
    prevDshHome = process.env.DSH_HOME
    process.env.DSH_HOME = tmpHome
    fs.writeFileSync(path.join(tmpWs, 'main.tex'), '\\documentclass{article}\n\\begin{document}\n\\section{Intro}\nHello\\label{sec:intro}\n\\end{document}\n')

    configStore = new LatexConfigStore(tmpHome)
    const previewServer = new PreviewServer(PLUGIN_ROOT)
    const completionCatalog = new CompletionCatalog(path.join(PLUGIN_ROOT, 'assets', 'data'))
    const translationService = new TranslationService()

    const prefixHandlers = new Map<string, (req: http.IncomingMessage, res: http.ServerResponse) => void | Promise<void>>()
    const upgradeHandlers = new Map<string, (req: http.IncomingMessage, socket: any, head: Buffer) => void | Promise<void>>()

    let broadcastFn: any = () => {}
    wsManager = new WorkspaceManager(ws => configStore.getConfig(ws), ev => broadcastFn(ev),
      (ws, patch) => configStore.saveWorkspaceConfig(ws, patch))

    const mounted = mountHostRoutes({
      webServer: {
        register: route => {
          prefixHandlers.set(route.path, route.handler)
          return () => { prefixHandlers.delete(route.path) }
        },
        registerUpgrade: route => {
          upgradeHandlers.set(route.path, route.handler)
          return () => { upgradeHandlers.delete(route.path) }
        },
      },
      workspaceManager: wsManager,
      configStore,
      previewServer,
      translationService,
      completionCatalog,
    })
    broadcastFn = mounted.broadcast
    disposeRoutes = mounted.dispose

    server = http.createServer(async (req, res) => {
      const p = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
      for (const [prefix, handler] of prefixHandlers) {
        if (p === prefix || p.startsWith(prefix + '/')) {
          await handler(req, res)
          return
        }
      }
      res.writeHead(404)
      res.end()
    })
    server.on('upgrade', (req, socket, head) => {
      const p = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
      const handler = upgradeHandlers.get(p)
      if (handler) void handler(req, socket, head)
      else socket.destroy()
    })

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address() as { port: number }
    baseUrl = `http://127.0.0.1:${addr.port}`
    wsBaseUrl = `ws://127.0.0.1:${addr.port}`
  })

  afterAll(async () => {
    disposeRoutes()
    wsManager.disposeAll()
    await new Promise<void>(resolve => server.close(() => resolve()))
    if (prevDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevDshHome
    fs.rmSync(tmpHome, { recursive: true, force: true })
    fs.rmSync(tmpWs, { recursive: true, force: true })
  })

  it('serves env check, config CRUD, project snapshot, file read/write, and completions', async () => {
    const envRes = await fetch(`${baseUrl}${API_ROUTES.envCheck}`).then(r => r.json()) as { tools: unknown[] }
    expect(envRes.tools.length).toBeGreaterThan(10)

    const projRes = await fetch(`${baseUrl}${API_ROUTES.project}?workspace=${encodeURIComponent(tmpWs)}`).then(r => r.json()) as { rootFile: string; outline: Array<{ label: string }> }
    expect(projRes.rootFile).toContain('main.tex')
    expect(projRes.outline[0]?.label).toBe('Intro')

    const readRes = await fetch(`${baseUrl}${API_ROUTES.fileRead}?workspace=${encodeURIComponent(tmpWs)}&file=${encodeURIComponent(path.join(tmpWs, 'main.tex'))}`).then(r => r.json()) as { content: string }
    expect(readRes.content).toContain('\\section{Intro}')

    const compRes = await fetch(`${baseUrl}${API_ROUTES.completions}?workspace=${encodeURIComponent(tmpWs)}`).then(r => r.json()) as { commands: unknown[]; references: Array<{ label: string }> }
    expect(compRes.commands.length).toBeGreaterThan(50)
    expect(compRes.references.some(r => r.label === 'sec:intro')).toBe(true)

    const saveCfg = await fetch(`${baseUrl}${API_ROUTES.config}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: 'global', patch: { 'dsh.sidebar.openMode': 'workbench-tabs' } }),
    }).then(r => r.json()) as { config: Record<string, unknown> }
    expect(saveCfg.config['dsh.sidebar.openMode']).toBe('workbench-tabs')
  })

  it('serves PDF.js viewer HTML, custom DSH bridge script, and pdf.mjs', async () => {
    const html = await fetch(`${baseUrl}${API_ROUTES.viewerHtml}`).then(r => r.text())
    expect(html).toContain('PDF.js viewer')
    const bridge = await fetch(`${baseUrl}/dsh-latex-workshop/viewer/out/viewer/latexworkshop.js`).then(r => r.text())
    expect(bridge).toContain('dsh-lw-reload-pdf')
    const pdfjs = await fetch(`${baseUrl}/dsh-latex-workshop/viewer/build/pdf.mjs`)
    expect(pdfjs.status).toBe(200)
  })

  it('streams initial workspace snapshot over WebSocket upgrade', async () => {
    const msg = await new Promise<any>((resolve, reject) => {
      const ws = new WebSocket(`${wsBaseUrl}${WS_PATH}?workspace=${encodeURIComponent(tmpWs)}`)
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'subscribe', workspace: tmpWs }))
      })
      ws.on('message', data => {
        ws.close()
        resolve(JSON.parse(data.toString('utf-8')))
      })
      ws.on('error', reject)
    })
    expect(msg.type).toBe('snapshot')
    expect(msg.snapshot.rootFile).toContain('main.tex')
  })

  it('shares persisted project bindings between Agent tools and workbench root selection', async () => {
    const workspace = path.join(tmpHome, 'binding-workspace')
    const paperDir = path.join(workspace, 'paper')
    const main = path.join(workspace, 'main.tex')
    const alternative = path.join(paperDir, 'other.tex')
    fs.mkdirSync(paperDir, { recursive: true })
    for (const file of [main, alternative]) {
      fs.writeFileSync(file, '\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}\n')
    }
    type ExecuteTool = (args: Record<string, unknown>, exec: { agent: { session: { header: { cwd: string } } } }) => Promise<unknown>
    const registered = new Map<string, ExecuteTool>()
    const guard = new Context()
    const provide = guard.provide('tools', {
      register(tool: { name: string; execute: ExecuteTool }) {
        registered.set(tool.name, tool.execute)
        return () => registered.delete(tool.name)
      },
    })
    const disposeTools = registerLatexAgentTools(guard, wsManager, configStore)
    const exec = { agent: { session: { header: { cwd: workspace } } } }
    const events: WsServerEvent[] = []
    const ws = new WebSocket(`${wsBaseUrl}${WS_PATH}?workspace=${encodeURIComponent(workspace)}`)
    ws.on('message', data => events.push(JSON.parse(data.toString('utf-8'))))
    try {
      await once(ws, 'open')
      ws.send(JSON.stringify({ type: 'subscribe', workspace }))
      await vi.waitFor(() => expect(events.some(e => e.type === 'snapshot' && e.snapshot.rootFile === main)).toBe(true))
      await vi.waitFor(() => expect(registered.has('latex_set_root')).toBe(true))
      const select = registered.get('latex_set_root')!
      const inspect = registered.get('latex_project_info')!

      expect(await select({ root_file: 'paper/other.tex', paper_dir: 'paper' }, exec)).toMatchObject({
        rootFile: alternative, rootLocked: true, paperDir,
      })
      await vi.waitFor(() => {
        expect(events.some(e => e.type === 'snapshot' && e.snapshot.rootFile === alternative)).toBe(true)
        expect(events.some(e => e.type === 'config-updated' && e.config['dsh.rootFile'] === 'paper/other.tex' && e.config['dsh.paperDir'] === 'paper')).toBe(true)
      })
      const configPath = path.join(workspace, '.dsh-latex.json')
      const savedConfig = fs.readFileSync(configPath, 'utf-8')
      expect(JSON.parse(savedConfig)).toMatchObject({ 'dsh.rootFile': 'paper/other.tex', 'dsh.rootLocked': true, 'dsh.paperDir': 'paper' })
      await expect(select({ root_file: 'missing.tex', paper_dir: '' }, exec)).rejects.toThrow('existing .tex file')
      await expect(select({ root_file: 'main.tex', paper_dir: 'missing' }, exec)).rejects.toThrow('existing directory')
      expect(fs.readFileSync(configPath, 'utf-8')).toBe(savedConfig)

      const freshStore = new LatexConfigStore(tmpHome)
      const freshManager = new WorkspaceManager(w => freshStore.getConfig(w), () => {})
      try {
        expect(freshManager.getOrCreate(workspace).getSnapshot()).toMatchObject({ rootFile: alternative, rootLocked: true, paperDir })
      } finally {
        freshManager.disposeAll()
      }

      expect(await select({ paper_dir: '' }, exec)).toMatchObject({ rootFile: alternative, rootLocked: true })
      const response = await fetch(`${baseUrl}${API_ROUTES.rootSet}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace, rootFile: main, locked: true }),
      })
      expect(response.status).toBe(200)
      expect(await inspect({}, exec)).toMatchObject({ rootFile: main, rootLocked: true, paperDir: workspace })
      expect(JSON.parse(fs.readFileSync(configPath, 'utf-8'))).toMatchObject({ 'dsh.rootFile': 'main.tex', 'dsh.rootLocked': true })
      expect(await select({ root_file: null }, exec)).toMatchObject({ rootFile: main, rootLocked: false })
      expect(JSON.parse(fs.readFileSync(configPath, 'utf-8'))).toMatchObject({ 'dsh.rootFile': '', 'dsh.rootLocked': false })

      await select({ root_file: 'paper/other.tex' }, exec)
      const project = wsManager.getOrCreate(workspace)
      const renamed = project.renameProjectEntry(alternative, 'renamed.tex').newPath
      expect(await inspect({}, exec)).toMatchObject({ rootFile: renamed, rootLocked: true })
      expect(JSON.parse(fs.readFileSync(configPath, 'utf-8'))).toMatchObject({ 'dsh.rootFile': 'paper/renamed.tex' })
      project.deleteProjectEntry(renamed)
      expect(await inspect({}, exec)).toMatchObject({ rootFile: main, rootLocked: false })
      expect(JSON.parse(fs.readFileSync(configPath, 'utf-8'))).toMatchObject({ 'dsh.rootFile': '', 'dsh.rootLocked': false })
    } finally {
      ws.close()
      disposeTools()
      await provide()
    }
  })

  it('serves PDF.js viewer bridge with valid relative import and CSP for worker/wasm', async () => {
    const htmlRes = await fetch(`${baseUrl}/dsh-latex-workshop/viewer/viewer.html`)
    expect(htmlRes.status).toBe(200)
    const html = await htmlRes.text()
    expect(html).toContain("worker-src 'self' blob:")
    expect(html).toContain("'wasm-unsafe-eval'")

    const bridgeRes = await fetch(`${baseUrl}/dsh-latex-workshop/viewer/out/viewer/latexworkshop.js`)
    expect(bridgeRes.status).toBe(200)
    const bridge = await bridgeRes.text()
    expect(bridge).toContain("import '../../viewer.mjs';")
    expect(bridge).not.toContain("import './viewer.mjs';")
    expect(bridge).toContain("PDFViewerApplicationOptions.set('workerSrc', './build/pdf.worker.mjs')")
  })

  it('resolves Desktop WebSocket URL via __DSH_TRANSPORT__.streamBaseUrl instead of dsh-app://app', async () => {
    const { resolveHostWebSocketUrl } = await import('../src/client/api.js')
    const g = globalThis as { __DSH_TRANSPORT__?: { streamBaseUrl?: string } }
    const prev = g.__DSH_TRANSPORT__
    try {
      g.__DSH_TRANSPORT__ = { streamBaseUrl: 'http://127.0.0.1:64318' }
      expect(resolveHostWebSocketUrl('/dsh-latex-workshop/ws')).toBe('ws://127.0.0.1:64318/dsh-latex-workshop/ws')
    } finally {
      if (prev === undefined) delete g.__DSH_TRANSPORT__
      else g.__DSH_TRANSPORT__ = prev
    }
  })

  it('serves standalone LaTeX history checkpoint, diff, and restore endpoints', async () => {
    const mainTex = path.join(tmpWs, 'main.tex')
    const cpRes = await fetch(`${baseUrl}/dsh-latex-workshop/api/history/checkpoint`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace: tmpWs, file: mainTex, label: 'before-edit' }),
    })
    expect(cpRes.status).toBe(200)
    const { entry } = (await cpRes.json()) as { entry: { id: string } }

    // Write modified version via API
    await fetch(`${baseUrl}/dsh-latex-workshop/api/file/write`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace: tmpWs,
        file: mainTex,
        content: '\\documentclass{article}\n\\begin{document}\nUpdated line\n\\end{document}\n',
      }),
    })

    const diffRes = await fetch(`${baseUrl}/dsh-latex-workshop/api/history/diff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace: tmpWs, baseId: entry.id, targetId: 'current' }),
    })
    expect(diffRes.status).toBe(200)
    const diff = (await diffRes.json()) as { added: number; removed: number }
    expect(diff.added).toBeGreaterThan(0)

    const restoreRes = await fetch(`${baseUrl}/dsh-latex-workshop/api/history/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace: tmpWs, entryId: entry.id }),
    })
    expect(restoreRes.status).toBe(200)
    const restored = (await restoreRes.json()) as { content: string }
    expect(restored.content).toContain('Hello')
  })

  it('serves annotations CRUD, navigate-highlight, and PDF auto-fit bridge hooks', async () => {
    const mainTex = path.join(tmpWs, 'main.tex')
    const addRes = await fetch(`${baseUrl}/dsh-latex-workshop/api/annotations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace: tmpWs,
        file: mainTex,
        line: 2,
        endLine: 3,
        content: 'Check formula alignment',
        author: 'ai',
      }),
    })
    expect(addRes.status).toBe(200)
    const { annotation } = (await addRes.json()) as { annotation: { id: string; status: string } }
    expect(annotation.status).toBe('open')

    const listRes = await fetch(`${baseUrl}/dsh-latex-workshop/api/annotations?workspace=${encodeURIComponent(tmpWs)}&status=open`)
    expect(listRes.status).toBe(200)
    const listed = (await listRes.json()) as { annotations: Array<{ id: string }> }
    expect(listed.annotations.some(a => a.id === annotation.id)).toBe(true)

    const resolveRes = await fetch(`${baseUrl}/dsh-latex-workshop/api/annotations/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace: tmpWs, id: annotation.id, status: 'resolved' }),
    })
    expect(resolveRes.status).toBe(200)

    const delRes = await fetch(`${baseUrl}/dsh-latex-workshop/api/annotations/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace: tmpWs, id: annotation.id }),
    })
    expect(delRes.status).toBe(200)

    const navRes = await fetch(`${baseUrl}/dsh-latex-workshop/api/navigate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace: tmpWs, file: mainTex, line: 2, endLine: 3, message: 'Look here' }),
    })
    expect(navRes.status).toBe(200)
    const navData = (await navRes.json()) as { ok: boolean; payload: { line: number; endLine: number } }
    expect(navData.ok).toBe(true)
    expect(navData.payload.line).toBe(2)

    const viewerHtmlRes = await fetch(`${baseUrl}/dsh-latex-workshop/viewer/viewer.html`)
    const viewerHtml = await viewerHtmlRes.text()
    expect(viewerHtml).toContain('window.viewerTrim = 0;')

    const bridgeRes = await fetch(`${baseUrl}/dsh-latex-workshop/viewer/out/viewer/latexworkshop.js`)
    const bridge = await bridgeRes.text()
    expect(bridge).toContain("params.get('fit') || 'page-fit'")
    expect(bridge).toContain('window.viewerTrim')
    expect(bridge).toContain('ResizeObserver')
    expect(bridge).toContain('dsh-lw-pdf-fit')
    expect(bridge).toContain('dsh-lw-pdf-view-state-changed')
    expect(bridge).toContain('dsh-lw-synctex-keybinding')
    expect(bridge).toContain('dsh-lw-annotate')
    expect(bridge).toContain("trBtn.textContent = '翻译'")

    // Verify HTML -> LaTeX source reverse sync endpoint (including unsaved buffer overrides)
    const syncRes = await fetch(`${baseUrl}/dsh-latex-workshop/api/sync/html-to-source`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace: tmpWs,
        anchor: {
          tagName: 'P',
          clickedSentence: 'Unsaved freshly edited verification sentence.',
          blockText: 'Unsaved freshly edited verification sentence.',
        },
        bufferOverrides: {
          [mainTex]: '\\documentclass{article}\n\\begin{document}\nUnsaved freshly edited verification sentence.\n\\end{document}\n',
        },
      }),
    })
    expect(syncRes.status).toBe(200)
    const syncData = (await syncRes.json()) as { file: string; line: number; matchedBy: string }
    expect(syncData.file).toBe(mainTex)
    expect(syncData.line).toBe(3)
    expect(syncData.matchedBy).toBe('text')
  })

  it('serves history storage stats, prunes automatic snapshots, and streams workspace media assets', async () => {
    const mainTex = path.join(tmpWs, 'main.tex')
    const figDir = path.join(tmpWs, 'figures')
    fs.mkdirSync(figDir, { recursive: true })
    const pngFile = path.join(figDir, 'arch.png')
    // Valid 1x1 PNG header bytes
    fs.writeFileSync(pngFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))

    // Record a manual checkpoint so prune can prove checkpoints are preserved
    const cpRes = await fetch(`${baseUrl}${API_ROUTES.historyCheckpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace: tmpWs, file: mainTex, label: 'keep-me' }),
    })
    expect(cpRes.status).toBe(200)

    const histRes = await fetch(`${baseUrl}${API_ROUTES.historyList}?workspace=${encodeURIComponent(tmpWs)}`)
    expect(histRes.status).toBe(200)
    const histData = (await histRes.json()) as {
      entries: Array<{ source: string; label?: string }>
      stats: { totalEntries: number; checkpointEntries: number; diskBytes: number; maxDiskBytes: number }
    }
    expect(histData.stats.totalEntries).toBeGreaterThanOrEqual(1)
    expect(histData.stats.checkpointEntries).toBeGreaterThanOrEqual(1)
    expect(histData.stats.diskBytes).toBeGreaterThan(0)
    expect(histData.stats.maxDiskBytes).toBeGreaterThan(0)

    const pruneRes = await fetch(`${baseUrl}${API_ROUTES.historyPrune}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace: tmpWs, keepLatestAuto: 0 }),
    })
    expect(pruneRes.status).toBe(200)
    const pruneData = (await pruneRes.json()) as {
      removedEntries: number
      stats: { autoEntries: number; checkpointEntries: number }
      entries: Array<{ source: string; label?: string }>
    }
    expect(pruneData.stats.autoEntries).toBe(0)
    expect(pruneData.stats.checkpointEntries).toBeGreaterThanOrEqual(1)
    expect(pruneData.entries.some(e => e.label === 'keep-me')).toBe(true)

    // Verify media asset endpoint streams image with correct MIME type
    const assetRes = await fetch(
      `${baseUrl}${API_ROUTES.fileAsset}?workspace=${encodeURIComponent(tmpWs)}&file=${encodeURIComponent(pngFile)}`,
    )
    expect(assetRes.status).toBe(200)
    expect(assetRes.headers.get('content-type')).toBe('image/png')
    const bytes = new Uint8Array(await assetRes.arrayBuffer())
    expect(bytes[0]).toBe(0x89)
    expect(bytes[1]).toBe(0x50)
  })

  it('serves standalone pop-out HTML shell, detects Chromium app browsers, and relays external quotes only to DSH host WS clients', async () => {
    const htmlRes = await fetch(
      `${baseUrl}${API_ROUTES.standaloneHtml}?workspace=${encodeURIComponent(tmpWs)}&theme=dark`,
    )
    expect(htmlRes.status).toBe(200)
    const html = await htmlRes.text()
    expect(html).toContain('id="dsh-latex-standalone-root"')
    expect(html).toContain(API_ROUTES.standaloneRuntimeJs)
    expect(html).toContain(API_ROUTES.standaloneClientJs)
    expect(html).toContain('data-ds-dark-theme="true"')

    // Chromium app browser resolver picks installed candidate cleanly
    const mockFound = resolveChromiumAppBrowser('darwin', {}, p => p.includes('Microsoft Edge'))
    expect(mockFound?.name).toBe('Microsoft Edge')
    expect(resolveChromiumAppBrowser('linux', {}, () => false)).toBeNull()

    // Connect 1 host DSH client + 1 standalone pop-out client to the same workspace WS
    const wsBase = baseUrl.replace(/^http:/, 'ws:')
    const dshWs = new WebSocket(`${wsBase}${WS_PATH}?workspace=${encodeURIComponent(tmpWs)}`)
    const popoutWs = new WebSocket(`${wsBase}${WS_PATH}?workspace=${encodeURIComponent(tmpWs)}&surface=standalone`)

    await Promise.all([
      new Promise<void>((resolve, reject) => {
        dshWs.once('open', () => resolve())
        dshWs.once('error', reject)
      }),
      new Promise<void>((resolve, reject) => {
        popoutWs.once('open', () => resolve())
        popoutWs.once('error', reject)
      }),
    ])

    const dshEvents: unknown[] = []
    const popoutEvents: unknown[] = []
    dshWs.on('message', raw => { dshEvents.push(JSON.parse(raw.toString('utf-8'))) })
    popoutWs.on('message', raw => { popoutEvents.push(JSON.parse(raw.toString('utf-8'))) })

    try {
      const relayRes = await fetch(`${baseUrl}${API_ROUTES.quoteRelay}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace: tmpWs,
          target: 'composer',
          quote: {
            sourceView: 'latex',
            workspace: tmpWs,
            file: path.join(tmpWs, 'main.tex'),
            startLine: 2,
            endLine: 3,
            displayName: 'main.tex',
            text: 'Sparse attention reduces complexity.',
          },
        }),
      })
      expect(relayRes.status).toBe(200)
      const relayData = (await relayRes.json()) as { ok: boolean; delivered: number }
      expect(relayData.ok).toBe(true)
      // Must deliver ONLY to the non-standalone DSH WS client (count = 1), never echo back to standalone
      expect(relayData.delivered).toBe(1)

      await new Promise(r => setTimeout(r, 80))
      expect(dshEvents.some(e => (e as { type?: string }).type === 'external-quote')).toBe(true)
      expect(popoutEvents.some(e => (e as { type?: string }).type === 'external-quote')).toBe(false)

      // Host theme sync broadcasts to standalone window AND embeds into /standalone HTML
      const themeRes = await fetch(`${baseUrl}${API_ROUTES.hostTheme}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace: tmpWs,
          theme: {
            dark: true,
            tokens: {
              '--dsw-alias-bg-base': '#1e1b18',
              '--dsw-alias-brand-primary': '#d97757',
            },
          },
        }),
      })
      expect(themeRes.status).toBe(200)
      const themeData = (await themeRes.json()) as { ok: boolean; delivered: number }
      expect(themeData.ok).toBe(true)
      expect(themeData.delivered).toBe(1)

      const themedHtml = await (await fetch(`${baseUrl}${API_ROUTES.standaloneHtml}?workspace=${encodeURIComponent(tmpWs)}&theme=dark`)).text()
      expect(themedHtml).toContain('--dsw-alias-bg-base: #1e1b18;')
      expect(themedHtml).toContain('--dsw-alias-brand-primary: #d97757;')

      // Deduplicate pop-out: since popoutWs is connected for tmpWs, POST /api/popout returns alreadyOpen=true & sends focus-standalone
      const dedupRes = await fetch(`${baseUrl}${API_ROUTES.popout}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: tmpWs, sessionId: 'sess-42', lang: 'zh', theme: 'dark' }),
      })
      expect(dedupRes.status).toBe(200)
      const dedupData = (await dedupRes.json()) as { ok: boolean; alreadyOpen?: boolean }
      expect(dedupData.ok).toBe(true)
      expect(dedupData.alreadyOpen).toBe(true)

      // Global `dsh-host` WS receives focus-dsh-session with sessionId regardless of active workspace
      const globalHostWs = new WebSocket(`${wsBase}${WS_PATH}?surface=dsh-host`)
      await new Promise<void>((resolve, reject) => {
        globalHostWs.once('open', () => resolve())
        globalHostWs.once('error', reject)
      })
      const globalEvents: unknown[] = []
      globalHostWs.on('message', raw => { globalEvents.push(JSON.parse(raw.toString('utf-8'))) })
      try {
        const focusRes = await fetch(`${baseUrl}${API_ROUTES.focusDsh}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workspace: tmpWs, sessionId: 'sess-42', target: 'composer' }),
        })
        expect(focusRes.status).toBe(200)
        const focusData = (await focusRes.json()) as { ok: boolean; delivered: number }
        expect(focusData.ok).toBe(true)
        expect(focusData.delivered).toBe(1)
        await new Promise(r => setTimeout(r, 80))
        expect(
          globalEvents.some(e => {
            const ev = e as { type?: string; sessionId?: string; target?: string }
            return ev.type === 'focus-dsh-session' && ev.sessionId === 'sess-42' && ev.target === 'composer'
          }),
        ).toBe(true)
        expect(
          popoutEvents.some(e => {
            const ev = e as { type?: string; sessionId?: string }
            return ev.type === 'focus-standalone' && ev.sessionId === 'sess-42'
          }),
        ).toBe(true)
        expect(
          popoutEvents.some(e => (e as { type?: string }).type === 'host-theme'),
        ).toBe(true)

        // Saving a file broadcasts `file-changed` immediately so standalone + sidebar/tab stay synced
        const syncFile = path.join(tmpWs, 'main.tex')
        const writeRes = await fetch(`${baseUrl}${API_ROUTES.fileWrite}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workspace: tmpWs,
            file: syncFile,
            content: '\\documentclass{article}\n\\begin{document}\nSynced across windows.\n\\end{document}\n',
            triggerBuild: false,
            recordHistory: false,
          }),
        })
        expect(writeRes.status).toBe(200)
        await new Promise(r => setTimeout(r, 80))
        expect(
          dshEvents.some(e => {
            const ev = e as { type?: string; file?: string }
            return ev.type === 'file-changed' && ev.file === syncFile
          }),
        ).toBe(true)
        expect(
          popoutEvents.some(e => {
            const ev = e as { type?: string; file?: string }
            return ev.type === 'file-changed' && ev.file === syncFile
          }),
        ).toBe(true)

        // Host capabilities sync + sideChatProvider forwarding in quote relay
        const capRes = await fetch(`${baseUrl}${API_ROUTES.hostCapabilities}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sideChatProviders: ['side-chat', 'better-sidebar'] }),
        })
        expect(capRes.status).toBe(200)
        const capGet = (await (await fetch(`${baseUrl}${API_ROUTES.hostCapabilities}`)).json()) as {
          sideChatProviders: string[]
        }
        expect(capGet.sideChatProviders).toEqual(['side-chat', 'better-sidebar'])

        const sideQuoteRes = await fetch(`${baseUrl}${API_ROUTES.quoteRelay}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workspace: tmpWs,
            sessionId: 'sess-42',
            target: 'sidechat',
            sideChatProvider: 'side-chat',
            quote: {
              sourceView: 'latex',
              workspace: tmpWs,
              file: syncFile,
              startLine: 2,
              endLine: 2,
              displayName: 'main.tex',
              text: 'Synced across windows.',
            },
          }),
        })
        expect(sideQuoteRes.status).toBe(200)
        await new Promise(r => setTimeout(r, 80))
        expect(
          popoutEvents.some(e => {
            const ev = e as { type?: string; sideChatProviders?: string[] }
            return ev.type === 'host-capabilities' && ev.sideChatProviders?.includes('side-chat')
          }),
        ).toBe(true)
        expect(
          globalEvents.some(e => {
            const ev = e as { type?: string; target?: string; sideChatProvider?: string }
            return ev.type === 'external-quote' && ev.target === 'sidechat' && ev.sideChatProvider === 'side-chat'
          }),
        ).toBe(true)
      } finally {
        globalHostWs.close()
      }
    } finally {
      dshWs.close()
      popoutWs.close()
    }
  })

  it('resolves WebSocket URLs accurately from standalone pages, proxied paths, and streamBaseUrl, and forwards quotes to dsh-side-chat', async () => {
    // Standalone page URL must strip `/dsh-latex-workshop/standalone` so WS hits `/dsh-latex-workshop/ws`
    expect(
      resolveHostWebSocketUrl(WS_PATH, 'http://127.0.0.1:60888/dsh-latex-workshop/standalone?workspace=%2Ftmp%2Fa'),
    ).toBe('ws://127.0.0.1:60888/dsh-latex-workshop/ws')
    // Reverse-proxied subpath standalone page keeps mount prefix
    expect(
      resolveHostWebSocketUrl(WS_PATH, 'https://example.com/dsh/dsh-latex-workshop/standalone?workspace=%2Ftmp%2Fa'),
    ).toBe('wss://example.com/dsh/dsh-latex-workshop/ws')
    // Explicit DSH Desktop streamBaseUrl resolves cleanly
    expect(
      resolveHostWebSocketUrl(WS_PATH, 'http://127.0.0.1:60888'),
    ).toBe('ws://127.0.0.1:60888/dsh-latex-workshop/ws')

    // dsh-side-chat quote adapter forwards quote text & parentSessionId to dshSideChat.insertQuote
    let received: { parentSessionId?: string; text?: string } | null = null
    const ok = await insertLatexQuoteIntoDshSideChat(
      {
        sourceView: 'latex',
        displayName: 'main.tex',
        startLine: 12,
        endLine: 14,
        text: 'Lemma 2 holds for all n >= 1.',
      },
      {
        version: 1,
        pluginId: 'dsh-side-chat',
        async insertQuote(opts) {
          received = { parentSessionId: opts.parentSessionId, text: opts.quote.text }
          return true
        },
      },
      'sess-main-7',
    )
    expect(ok).toBe(true)
    expect(received).toEqual({
      parentSessionId: 'sess-main-7',
      text: '[引用 main.tex:L12-L14]\n> Lemma 2 holds for all n >= 1.',
    })
  })

  it('broadcasts host-shutdown and closes standalone WS with code 1001 when host disposes', async () => {
    const tempServer = http.createServer()
    let upgradeHandler: ((req: http.IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => void) | null = null
    tempServer.on('upgrade', (req, socket, head) => {
      if (upgradeHandler && req.url?.startsWith(WS_PATH)) {
        upgradeHandler(req, socket, head)
      } else {
        socket.destroy()
      }
    })
    await new Promise<void>(resolve => tempServer.listen(0, '127.0.0.1', () => resolve()))
    const addr = tempServer.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0

    const cfgStore = new LatexConfigStore(tmpHome)
    const mgr = new WorkspaceManager(cfgStore)
    const mounted = mountHostRoutes({
      webServer: {
        register: () => () => {},
        registerUpgrade: route => {
          upgradeHandler = route.handler
          return () => { upgradeHandler = null }
        },
      },
      workspaceManager: mgr,
      configStore: cfgStore,
      previewServer: new PreviewServer(PLUGIN_ROOT),
      translationService: new TranslationService(cfgStore),
      completionCatalog: new CompletionCatalog(),
    })

    const standaloneWs = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}?workspace=${encodeURIComponent(tmpWs)}&surface=standalone`)
    const hostWs = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}?surface=dsh-host`)
    await Promise.all([
      new Promise<void>((resolve, reject) => { standaloneWs.once('open', () => resolve()); standaloneWs.once('error', reject) }),
      new Promise<void>((resolve, reject) => { hostWs.once('open', () => resolve()); hostWs.once('error', reject) }),
    ])

    const standaloneEvents: Array<{ type?: string; reason?: string }> = []
    const hostEvents: Array<{ type?: string }> = []
    standaloneWs.on('message', raw => standaloneEvents.push(JSON.parse(raw.toString('utf-8'))))
    hostWs.on('message', raw => hostEvents.push(JSON.parse(raw.toString('utf-8'))))

    const closeCodePromise = new Promise<number>(resolve => {
      standaloneWs.once('close', code => resolve(code))
    })

    mounted.dispose()
    const closeCode = await closeCodePromise
    await new Promise(r => setTimeout(r, 40))

    expect(standaloneEvents.some(e => e.type === 'host-shutdown' && e.reason === 'dsh-dispose')).toBe(true)
    expect(closeCode).toBe(1001)
    expect(hostEvents.some(e => e.type === 'host-shutdown')).toBe(false)

    mgr.disposeAll()
    await new Promise<void>(resolve => tempServer.close(() => resolve()))
  })

  it('persists standalone window bounds across restarts, builds Chromium args, and computes external conflict diffs', async () => {
    // Sanitize bounds: clamps minimum size, rejects OS-minimized sentinel coords
    expect(sanitizeStandaloneWindowBounds({ x: -32000, y: -32000, width: 1000, height: 800 })).toBeNull()
    expect(sanitizeStandaloneWindowBounds({ x: 100, y: 80, width: 200, height: 150 })).toBeNull()
    const clamped = sanitizeStandaloneWindowBounds({ x: -1200, y: 40, width: 500, height: 400 })
    expect(clamped?.x).toBe(-1200)
    expect(clamped?.width).toBe(640)
    expect(clamped?.height).toBe(480)

    // HTTP POST & GET /api/popout-bounds persist per workspace and fall back to global `last`
    const saveRes = await fetch(`${baseUrl}${API_ROUTES.popoutBounds}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace: tmpWs,
        bounds: { x: 180, y: 95, width: 1520, height: 940, screenWidth: 1920, screenHeight: 1080 },
      }),
    })
    expect(saveRes.status).toBe(200)
    const getRes = (await (await fetch(`${baseUrl}${API_ROUTES.popoutBounds}?workspace=${encodeURIComponent(tmpWs)}`)).json()) as {
      bounds: { x: number; y: number; width: number; height: number } | null
    }
    expect(getRes.bounds?.x).toBe(180)
    expect(getRes.bounds?.y).toBe(95)
    expect(getRes.bounds?.width).toBe(1520)
    expect(getRes.bounds?.height).toBe(940)

    // A fresh store instance reloads persisted bounds from disk (survives DSH restart & port change)
    const reloadedStore = new PopoutBoundsStore(tmpHome)
    const restored = reloadedStore.get(tmpWs)
    expect(restored?.width).toBe(1520)
    // Unseen workspace inherits `last`
    expect(reloadedStore.get('/nonexistent/other-paper')?.x).toBe(180)

    // Chromium launch args include saved --window-size and --window-position
    const args = buildChromiumAppArgs('http://127.0.0.1:55555/dsh-latex-workshop/standalone', restored)
    expect(args).toContain('--window-size=1520,940')
    expect(args).toContain('--window-position=180,95')

    // External conflict diff accurately compares disk (Agent) version vs unsaved editor edits
    const conflict = buildExternalConflictDiff({
      file: path.join(tmpWs, 'main.tex'),
      relativePath: 'main.tex',
      diskContent: 'line1\nAgent updated line2\nline3\nAgent added line4',
      editorContent: 'line1\nMy edited line2\nline3',
    })
    expect(conflict.added).toBe(1)
    expect(conflict.removed).toBe(2)
    expect(conflict.lines.some(l => l.type === 'del' && l.text === 'Agent updated line2')).toBe(true)
    expect(conflict.lines.some(l => l.type === 'add' && l.text === 'My edited line2')).toBe(true)
  })

  it('discovers Chromium browsers on external macOS volumes, user ~/Applications, and env overrides, falling back to default browser when absent', () => {
    const extChrome = '/Volumes/MacExtData/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    const foundExt = resolveChromiumAppBrowser(
      'darwin',
      { HOME: '/Users/jiahangli' },
      p => p === extChrome,
      ['/Volumes/MacExtData/Applications'],
    )
    expect(foundExt).toEqual({ name: 'Google Chrome', bin: extChrome })

    // User ~/Applications discovery
    const userEdge = '/Users/jiahangli/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
    const foundUser = resolveChromiumAppBrowser(
      'darwin',
      { HOME: '/Users/jiahangli' },
      p => p === userEdge,
      [],
    )
    expect(foundUser).toEqual({ name: 'Microsoft Edge', bin: userEdge })

    // Explicit env override (.app bundle path auto-resolves Contents/MacOS/<name>)
    const customChrome = '/Custom/Apps/Google Chrome.app/Contents/MacOS/Google Chrome'
    const foundEnv = resolveChromiumAppBrowser(
      'darwin',
      { HOME: '/Users/jiahangli', DSH_LATEX_POPOUT_BROWSER: '/Custom/Apps/Google Chrome.app' },
      p => p === customChrome,
      [],
    )
    expect(foundEnv).toEqual({ name: 'Google Chrome', bin: customChrome })

    // Returns null (triggers OS default browser fallback) when no Chromium browser exists anywhere
    const notFound = resolveChromiumAppBrowser(
      'darwin',
      { HOME: '/Users/jiahangli' },
      () => false,
      ['/Volumes/MacExtData/Applications'],
    )
    expect(notFound).toBeNull()
  })

  it('authenticates popped-out standalone windows via one-time token -> HttpOnly cookie for DSH 0.3 webServer auth gates', async () => {
    const authMgr = new PopoutAuthManager(5000)
    const t0 = 1_700_000_000_000
    const tok = authMgr.mintLaunchToken(tmpWs, t0)
    expect(authMgr.hasValidLaunchToken(tok, t0 + 1000)).toBe(true)
    expect(authMgr.hasValidLaunchToken(tok, t0 + 6000)).toBe(false)

    // Single-use redemption mints a host-scoped session cookie secret
    const tok2 = authMgr.mintLaunchToken(tmpWs, t0)
    const secret = authMgr.redeemLaunchToken(tok2, t0 + 100)
    expect(secret).toBeTruthy()
    expect(authMgr.redeemLaunchToken(tok2, t0 + 200)).toBeNull()

    const cookieA = authMgr.buildSetCookieHeader('127.0.0.1:61655', secret!, false)
    expect(cookieA).toContain('HttpOnly')
    expect(cookieA).toContain('Path=/dsh-latex-workshop')
    expect(cookieA).toContain('SameSite=Strict')
    expect(cookieA).not.toContain('Secure')

    const cookiePair = cookieA.split(';', 1)[0]!
    expect(authMgr.hasValidSessionCookie({ host: '127.0.0.1:61655', cookie: cookiePair })).toBe(true)
    // Scoped per port/authority so multiple DSH instances on loopback do not collide
    expect(authMgr.hasValidSessionCookie({ host: '127.0.0.1:57544', cookie: cookiePair })).toBe(false)

    authMgr.clear()
    expect(authMgr.hasValidSessionCookie({ host: '127.0.0.1:61655', cookie: cookiePair })).toBe(false)

    // End-to-end DSH 0.3 webServer auth gate simulation (default auth='required', rejects unauthenticated with 401 'unauthorized')
    const configStore = new LatexConfigStore(tmpHome)
    const previewServer = new PreviewServer(PLUGIN_ROOT)
    const completionCatalog = new CompletionCatalog(path.join(PLUGIN_ROOT, 'assets', 'data'))
    const translationService = new TranslationService()
    const localWsManager = new WorkspaceManager(ws => configStore.getConfig(ws), () => {})

    type RegisteredHttp = {
      path: string
      auth?: DshWebAuthPolicy | ((req: DshWebAuthRequestLike) => DshWebAuthPolicy)
      handler: (req: http.IncomingMessage, res: http.ServerResponse) => void | Promise<void>
    }
    type RegisteredUpgrade = {
      path: string
      auth?: DshWebAuthPolicy | ((req: DshWebAuthRequestLike) => DshWebAuthPolicy)
      handler: (req: http.IncomingMessage, socket: any, head: Buffer) => void | Promise<void>
    }
    let httpRoute: RegisteredHttp | undefined
    let upgradeRoute: RegisteredUpgrade | undefined
    let capturedLaunchUrl = ''

    const mounted = mountHostRoutes({
      webServer: {
        register: r => {
          httpRoute = r
          return () => { httpRoute = undefined }
        },
        registerUpgrade: r => {
          upgradeRoute = r
          return () => { upgradeRoute = undefined }
        },
      },
      workspaceManager: localWsManager,
      configStore,
      previewServer,
      translationService,
      completionCatalog,
      popoutLauncher: async url => {
        capturedLaunchUrl = url
        return { ok: true, mode: 'app-window', browserName: 'Google Chrome', url }
      },
    })

    const DESKTOP_COOKIE = 'dsh-desktop-session=test-owner-secret'
    const evaluateAuth = (
      policyOrFn: DshWebAuthPolicy | ((req: DshWebAuthRequestLike) => DshWebAuthPolicy) | undefined,
      req: http.IncomingMessage,
      target: URL,
      transport: 'http' | 'upgrade',
    ): boolean => {
      const policy = typeof policyOrFn === 'function'
        ? policyOrFn({ headers: req.headers, method: req.method, url: target, transport })
        : (policyOrFn ?? 'required')
      if (policy === 'anonymous') return true
      if (policy === 'deny') return false
      return String(req.headers.cookie ?? '').includes(DESKTOP_COOKIE)
    }

    const gatedServer = http.createServer(async (req, res) => {
      const target = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (httpRoute && (target.pathname === httpRoute.path || target.pathname.startsWith(httpRoute.path + '/'))) {
        if (!evaluateAuth(httpRoute.auth, req, target, 'http')) {
          res.writeHead(401, { 'Cache-Control': 'no-store' })
          res.end('unauthorized')
          return
        }
        await httpRoute.handler(req, res)
        return
      }
      res.writeHead(404)
      res.end()
    })
    gatedServer.on('upgrade', (req, socket, head) => {
      const target = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (upgradeRoute && target.pathname === upgradeRoute.path) {
        if (!evaluateAuth(upgradeRoute.auth, req, target, 'upgrade')) {
          socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 12\r\n\r\nunauthorized')
          return
        }
        void upgradeRoute.handler(req, socket, head)
        return
      }
      socket.destroy()
    })

    await new Promise<void>(resolve => gatedServer.listen(0, '127.0.0.1', () => resolve()))
    const addr = gatedServer.address() as { port: number }
    const gatedOrigin = `http://127.0.0.1:${addr.port}`
    const gatedHost = `127.0.0.1:${addr.port}`
    try {
      // 1. Unauthenticated standalone request is blocked with 401 unauthorized (exact DSH 0.3 behavior)
      const unauthStandalone = await fetch(`${gatedOrigin}${API_ROUTES.standaloneHtml}?workspace=${encodeURIComponent(tmpWs)}`)
      expect(unauthStandalone.status).toBe(401)
      expect(await unauthStandalone.text()).toBe('unauthorized')

      // 2. Unauthenticated API request is blocked with 401
      const unauthProject = await fetch(`${gatedOrigin}${API_ROUTES.project}?workspace=${encodeURIComponent(tmpWs)}`)
      expect(unauthProject.status).toBe(401)

      // 3. Unauthenticated POST /api/popout is rejected (cannot mint popout token)
      const unauthPopout = await fetch(`${gatedOrigin}${API_ROUTES.popout}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: tmpWs }),
      })
      expect(unauthPopout.status).toBe(401)

      // 4. Authenticated DSH Desktop calls POST /api/popout -> mints one-time popout_token for external browser
      const popoutRes = await fetch(`${gatedOrigin}${API_ROUTES.popout}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: DESKTOP_COOKIE },
        body: JSON.stringify({ workspace: tmpWs, lang: 'zh', theme: 'light' }),
      })
      expect(popoutRes.status).toBe(200)
      const popoutBody = (await popoutRes.json()) as { ok: boolean; url: string; mode: string }
      expect(popoutBody.ok).toBe(true)
      // Returned JSON URL never leaks the one-time token; launched URL carries it
      expect(popoutBody.url).not.toContain(POPOUT_TOKEN_QUERY)
      expect(capturedLaunchUrl).toContain(`${POPOUT_TOKEN_QUERY}=`)

      // 5. External browser opens launchUrl -> 303 redirect strips token & sets HttpOnly popout cookie
      const exchangeRes = await fetch(capturedLaunchUrl, { redirect: 'manual' })
      expect(exchangeRes.status).toBe(303)
      const location = exchangeRes.headers.get('location') ?? ''
      expect(location).toContain(API_ROUTES.standaloneHtml)
      expect(location).not.toContain(POPOUT_TOKEN_QUERY)
      const setCookie = exchangeRes.headers.get('set-cookie') ?? ''
      expect(setCookie).toContain('HttpOnly')
      expect(setCookie).toContain('SameSite=Strict')
      expect(setCookie).toContain('Path=/dsh-latex-workshop')
      const popoutCookie = setCookie.split(';', 1)[0]!

      // 6. Replaying the consumed launch token WITHOUT the cookie fails (401); WITH the cookie redirects cleanly (303)
      const replayNoCookie = await fetch(capturedLaunchUrl, { redirect: 'manual' })
      expect(replayNoCookie.status).toBe(401)
      const replayWithCookie = await fetch(capturedLaunchUrl, {
        redirect: 'manual',
        headers: { cookie: popoutCookie },
      })
      expect(replayWithCookie.status).toBe(303)

      // 7. Subsequent standalone HTML, API requests, and WebSocket upgrade succeed with the popout cookie
      const standaloneHtmlRes = await fetch(`${gatedOrigin}${location}`, {
        headers: { cookie: popoutCookie },
      })
      expect(standaloneHtmlRes.status).toBe(200)
      expect(await standaloneHtmlRes.text()).toContain('dsh-latex-standalone-root')

      const projectWithPopoutCookie = await fetch(
        `${gatedOrigin}${API_ROUTES.project}?workspace=${encodeURIComponent(tmpWs)}`,
        { headers: { cookie: popoutCookie } },
      )
      expect(projectWithPopoutCookie.status).toBe(200)

      // Popout cookie CANNOT re-mint popouts via POST /api/popout (always requires primary DSH auth)
      const popoutFromStandalone = await fetch(`${gatedOrigin}${API_ROUTES.popout}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: popoutCookie },
        body: JSON.stringify({ workspace: tmpWs }),
      })
      expect(popoutFromStandalone.status).toBe(401)

      // WebSocket upgrade succeeds with popout cookie and is rejected without it
      const gatedWsOrigin = gatedOrigin.replace(/^http:/, 'ws:')
      await expect(
        new Promise<void>((resolve, reject) => {
          const ws = new WebSocket(`${gatedWsOrigin}${WS_PATH}?workspace=${encodeURIComponent(tmpWs)}&surface=standalone`)
          ws.once('open', () => { ws.close(); resolve() })
          ws.once('error', reject)
        }),
      ).rejects.toThrow()

      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${gatedWsOrigin}${WS_PATH}?workspace=${encodeURIComponent(tmpWs)}&surface=standalone`, {
          headers: { cookie: popoutCookie },
        })
        ws.once('open', () => { ws.close(); resolve() })
        ws.once('error', reject)
      })
      expect(gatedHost).toContain('127.0.0.1:')

      // Trigger token redemption end-to-end by calling POST /api/popout with invalid/valid? No — test full HTTP exchange using a dedicated PopoutAuthManager-backed route via a fresh mount? Better: invoke GET /standalone?popout_token=bad -> 401
      const badTokenRes = await fetch(
        `${gatedOrigin}${API_ROUTES.standaloneHtml}?workspace=${encodeURIComponent(tmpWs)}&${POPOUT_TOKEN_QUERY}=not-a-valid-token`,
        { redirect: 'manual' },
      )
      expect(badTokenRes.status).toBe(401)

      // Authenticated DSH Desktop session can still load /standalone directly (e.g. iframe / Electron)
      const desktopRes = await fetch(`${gatedOrigin}${API_ROUTES.standaloneHtml}?workspace=${encodeURIComponent(tmpWs)}`, {
        headers: { cookie: DESKTOP_COOKIE },
      })
      expect(desktopRes.status).toBe(200)
      expect(await desktopRes.text()).toContain('dsh-latex-standalone-root')
    } finally {
      mounted.dispose()
      localWsManager.disposeAll()
      await new Promise<void>(resolve => gatedServer.close(() => resolve()))
    }
  })

  it('serves live host theme via GET /api/host-theme, prefers live theme over stale standalone URL query, and detects DSH light mode even when OS prefers dark', async () => {
    // 1. Update host theme to dark, then verify GET /api/host-theme & standalone SSR
    const postDark = await fetch(`${baseUrl}${API_ROUTES.hostTheme}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        theme: {
          dark: true,
          tokens: { '--dsw-alias-bg-base': '#12141a', '--dsw-alias-label-primary': '#f4f4f5' },
        },
      }),
    })
    expect(postDark.status).toBe(200)

    const gotDark = (await (await fetch(`${baseUrl}${API_ROUTES.hostTheme}`)).json()) as {
      theme: { dark: boolean; tokens: Record<string, string> } | null
    }
    expect(gotDark.theme?.dark).toBe(true)
    expect(gotDark.theme?.tokens['--dsw-alias-bg-base']).toBe('#12141a')

    // Reloading standalone URL with stale `?theme=light` still renders the live dark theme!
    const htmlDark = await (await fetch(`${baseUrl}${API_ROUTES.standaloneHtml}?workspace=${encodeURIComponent(tmpWs)}&theme=light`)).text()
    expect(htmlDark).toContain('data-theme="dark"')
    expect(htmlDark).toContain('color-scheme: dark;')
    expect(htmlDark).toContain('data-ds-dark-theme="true"')
    expect(htmlDark).toContain('background: var(--dsw-alias-bg-base, #12141a)')

    // Flip host theme back to light -> GET /api/host-theme and standalone SSR flip to light
    await fetch(`${baseUrl}${API_ROUTES.hostTheme}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        theme: {
          dark: false,
          tokens: { '--dsw-alias-bg-base': '#ffffff', '--dsw-alias-label-primary': '#111827' },
        },
      }),
    })
    const htmlLight = await (await fetch(`${baseUrl}${API_ROUTES.standaloneHtml}?workspace=${encodeURIComponent(tmpWs)}&theme=dark`)).text()
    expect(htmlLight).toContain('data-theme="light"')
    expect(htmlLight).toContain('color-scheme: light;')
    expect(htmlLight).not.toContain('data-ds-dark-theme="true"')

    // 2. Verify detectHostDarkTheme handles DSH ThemePresenter & standalone light DOM even when OS prefers dark
    const origDoc = (globalThis as { document?: unknown }).document
    const origWin = (globalThis as { window?: unknown }).window
    const makeEl = (attrs: Record<string, string> = {}, classes: string[] = [], colorScheme = '') => ({
      getAttribute: (k: string) => (k in attrs ? attrs[k]! : null),
      hasAttribute: (k: string) => k in attrs,
      classList: { contains: (c: string) => classes.includes(c) },
      style: { colorScheme },
    })
    try {
      ;(globalThis as { window?: unknown }).window = {
        matchMedia: () => ({ matches: true }),
      }
      // DSH ThemePresenter light mode: body has no data-ds-dark-theme, html.style.colorScheme = 'light'
      ;(globalThis as { document?: unknown }).document = {
        documentElement: makeEl({ 'data-ds-theme-source': 'system' }, [], 'light'),
        body: makeEl({}, []),
      }
      expect(detectHostDarkTheme()).toBe(false)

      // DSH ThemePresenter dark mode: body has data-ds-dark-theme="" (empty string!)
      ;(globalThis as { document?: unknown }).document = {
        documentElement: makeEl({ 'data-ds-theme-source': 'system' }, [], 'dark'),
        body: makeEl({ 'data-ds-dark-theme': '' }, []),
      }
      expect(detectHostDarkTheme()).toBe(true)

      // Explicit data-ds-dark-theme="false" must be treated as light, never dark
      ;(globalThis as { document?: unknown }).document = {
        documentElement: makeEl({ 'data-ds-dark-theme': 'false' }, []),
        body: makeEl({}, []),
      }
      expect(detectHostDarkTheme()).toBe(false)

      // Standalone light mode sets data-theme="light" -> stays light even when OS prefers dark
      ;(globalThis as { document?: unknown }).document = {
        documentElement: makeEl({ 'data-theme': 'light' }, [], 'light'),
        body: makeEl({ 'data-theme': 'light' }, []),
      }
      expect(detectHostDarkTheme()).toBe(false)
    } finally {
      ;(globalThis as { document?: unknown }).document = origDoc
      ;(globalThis as { window?: unknown }).window = origWin
    }

    // 3. serializeHostThemeSnapshot produces stable keys regardless of token insertion order
    expect(
      serializeHostThemeSnapshot({ dark: true, tokens: { '--b': '2', '--a': '1' } }),
    ).toBe(
      serializeHostThemeSnapshot({ dark: true, tokens: { '--a': '1', '--b': '2' } }),
    )
  })

  it('auto-starts inline HTML bilingual translation when enabled and respects explicit translate=0/1 query params', async () => {
    const outDir = path.join(tmpWs, '.output')
    fs.mkdirSync(outDir, { recursive: true })
    const htmlFile = path.join(outDir, 'main.html')
    fs.writeFileSync(
      htmlFile,
      '<!doctype html><html><head><title>Paper</title></head><body><h1>Introduction</h1><p>This is a bilingual test paragraph.</p></body></html>',
      'utf-8',
    )

    // Enable html.translation.enabled in config
    const cfgSave = await fetch(`${baseUrl}${API_ROUTES.config}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scope: 'workspace',
        workspace: tmpWs,
        patch: { 'html.translation.enabled': true },
      }),
    })
    expect(cfgSave.status).toBe(200)

    // 1. Omitted translate param inherits config html.translation.enabled=true
    const htmlDefault = await (
      await fetch(`${baseUrl}${API_ROUTES.htmlPreview}?workspace=${encodeURIComponent(tmpWs)}&file=${encodeURIComponent(htmlFile)}`)
    ).text()
    expect(htmlDefault).toContain('let translationActive = true;')
    expect(htmlDefault).toContain('if (translationActive) void runTranslation();')

    // 2. Explicit translate=0 turns off translation even when config default is true
    const htmlOff = await (
      await fetch(`${baseUrl}${API_ROUTES.htmlPreview}?workspace=${encodeURIComponent(tmpWs)}&file=${encodeURIComponent(htmlFile)}&translate=0`)
    ).text()
    expect(htmlOff).toContain('let translationActive = false;')

    // 3. Explicit translate=1 turns on translation
    const htmlOn = await (
      await fetch(`${baseUrl}${API_ROUTES.htmlPreview}?workspace=${encodeURIComponent(tmpWs)}&file=${encodeURIComponent(htmlFile)}&translate=1`)
    ).text()
    expect(htmlOn).toContain('let translationActive = true;')
  })
})
