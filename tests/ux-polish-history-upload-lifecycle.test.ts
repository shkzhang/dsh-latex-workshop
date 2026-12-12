import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '../src/shared/defaults.js'
import { mergeLatexConfig } from '../src/shared/config-schema.js'
import { API_ROUTES } from '../src/shared/routes.js'
import {
  hasStructuralLatexChange,
  LatexHistoryStore,
  shouldRecordVersionSnapshot,
} from '../src/engine/history.js'
import { WorkspaceManager } from '../src/engine/workspace-manager.js'
import { CompletionCatalog } from '../src/engine/completion/catalog.js'
import { TranslationService } from '../src/engine/translate/translation.js'
import { LatexConfigStore } from '../src/host/config-store.js'
import { buildPdfViewerBridgeScript, PreviewServer } from '../src/host/preview-server.js'
import { mountHostRoutes, type DshWebServerLike } from '../src/host/routes.js'
import { LATEX_WORKSHOP_CSS } from '../src/client/styles.js'
import {
  loadPersistedPdfViewState,
  savePersistedPdfViewState,
} from '../src/client/preview/PdfPreviewPane.js'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!
    try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ }
  }
})

describe('structural LaTeX history milestones & revision labeling', () => {
  it('detects structural section/environment changes and records milestone checkpoints even below line threshold', () => {
    const before = '\\documentclass{article}\n\\begin{document}\n\\section{Intro}\nHello world.\n\\end{document}\n'
    const minorEdit = before.replace('Hello world.', 'Hello world!')
    const sectionAdded = before.replace('\\end{document}', '\\section{Method}\nDetails.\n\\end{document}')

    expect(hasStructuralLatexChange(before, minorEdit)).toBe(false)
    expect(hasStructuralLatexChange(before, sectionAdded)).toBe(true)
    expect(shouldRecordVersionSnapshot({
      source: 'save',
      autoSave: true,
      hasPrevious: true,
      sameHash: false,
      structuralChange: true,
      addedLines: 2,
      removedLines: 0,
      charDelta: 25,
      elapsedMs: 5_000,
    })).toBe(true)

    const tmp = makeTempDir('dsh-lw-struct-hist-')
    const ws = path.join(tmp, 'paper')
    const fakeHome = path.join(tmp, 'home')
    fs.mkdirSync(ws, { recursive: true })
    const file = path.join(ws, 'main.tex')

    const store = new LatexHistoryStore(ws, fakeHome)
    const t0 = 1_750_000_000_000
    const base = store.record(file, before, 'save', undefined, { autoSave: true, now: t0 })
    expect(base).not.toBeNull()
    expect(store.record(file, minorEdit, 'save', undefined, { autoSave: true, now: t0 + 5_000 })).toBeNull()

    const milestone = store.record(file, sectionAdded, 'save', undefined, { autoSave: true, now: t0 + 8_000 })
    expect(milestone).not.toBeNull()

    // Labeling an automatic entry protects it from auto-pruning
    const labeled = store.labelEntry(milestone!.id, 'Method section draft')
    expect(labeled.label).toBe('Method section draft')

    const pruned = store.prune({ keepLatestAuto: 0, now: t0 + 20_000 })
    expect(pruned.removedEntries).toBe(1) // unlabeled base removed
    const remaining = store.list(file)
    expect(remaining.length).toBe(1)
    expect(remaining[0]!.id).toBe(milestone!.id)
    expect(remaining[0]!.label).toBe('Method section draft')
  })
})

describe('file upload, create, history label routes & idle watcher lifecycle', () => {
  it('uploads binary files safely inside paperDir, creates files/dirs, labels history, and sleeps idle watchers', async () => {
    const tmp = makeTempDir('dsh-lw-routes-v2-')
    const ws = path.join(tmp, 'ws')
    const paperDir = path.join(ws, 'paper')
    fs.mkdirSync(path.join(paperDir, 'figures'), { recursive: true })
    const mainTex = path.join(paperDir, 'main.tex')
    fs.writeFileSync(mainTex, '\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n', 'utf-8')

    const prevDshHome = process.env.DSH_HOME
    process.env.DSH_HOME = path.join(tmp, '.dsh-home')

    const routes: Array<{ kind: 'exact' | 'prefix'; path: string; handler: (req: http.IncomingMessage, res: http.ServerResponse) => void | Promise<void> }> = []
    const webServer: DshWebServerLike = {
      register: r => {
        routes.push(r)
        return () => {}
      },
    }
    const configStore = new LatexConfigStore(path.join(tmp, 'config.json'))
    const workspaceManager = new WorkspaceManager(w => configStore.getConfig(w), () => {})
    const previewServer = new PreviewServer(path.resolve(__dirname, '..'))
    const translationService = new TranslationService()
    const completionCatalog = new CompletionCatalog()
    const mounted = mountHostRoutes({
      webServer,
      workspaceManager,
      configStore,
      previewServer,
      translationService,
      completionCatalog,
    })

    const server = http.createServer((req, res) => {
      const reqUrl = req.url ?? '/'
      const match = routes.find(r => (r.kind === 'prefix' ? reqUrl.startsWith(r.path) : reqUrl === r.path))
      if (!match) {
        res.writeHead(404)
        res.end('Not Found')
        return
      }
      void Promise.resolve(match.handler(req, res))
    })

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address() as { port: number }
    const baseUrl = `http://127.0.0.1:${addr.port}`

    try {
      // 1. Upload file into figures/ and test auto-dedupe on duplicate filename
      const pngStub = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64')
      const up1 = await fetch(`${baseUrl}${API_ROUTES.fileUpload}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace: ws,
          targetDir: 'figures',
          files: [{ name: '../evil/arch.png', contentBase64: pngStub }],
        }),
      }).then(r => r.json() as Promise<{ uploaded: Array<{ path: string; relativePath: string; bytes: number }> }>)

      expect(up1.uploaded).toHaveLength(1)
      expect(up1.uploaded[0]!.relativePath).toBe('figures/arch.png')
      expect(up1.uploaded[0]!.bytes).toBe(8)
      expect(fs.existsSync(path.join(paperDir, 'figures', 'arch.png'))).toBe(true)

      const up2 = await fetch(`${baseUrl}${API_ROUTES.fileUpload}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspace: ws,
          targetDir: 'figures',
          files: [{ name: 'arch.png', contentBase64: pngStub }],
        }),
      }).then(r => r.json() as Promise<{ uploaded: Array<{ relativePath: string }> }>)
      expect(up2.uploaded[0]!.relativePath).toBe('figures/arch-1.png')

      // 2. Create a new subfolder and .tex file
      const mkDir = await fetch(`${baseUrl}${API_ROUTES.fileCreate}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: ws, name: 'sections', kind: 'dir' }),
      }).then(r => r.json() as Promise<{ created: { relativePath: string; kind: string } }>)
      expect(mkDir.created.relativePath).toBe('sections')

      const mkFile = await fetch(`${baseUrl}${API_ROUTES.fileCreate}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: ws, targetDir: 'sections', name: 'intro.tex', kind: 'file', content: '\\section{Intro}\n' }),
      }).then(r => r.json() as Promise<{ created: { relativePath: string; path: string } }>)
      expect(mkFile.created.relativePath).toBe('sections/intro.tex')
      expect(fs.readFileSync(mkFile.created.path, 'utf-8')).toBe('\\section{Intro}\n')

      // 3. Create checkpoint and rename/label it via POST /api/history/label
      const cp = await fetch(`${baseUrl}${API_ROUTES.historyCheckpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: ws, file: mainTex, label: 'v1' }),
      }).then(r => r.json() as Promise<{ entry: { id: string; label?: string } }>)
      expect(cp.entry.label).toBe('v1')

      const relabeled = await fetch(`${baseUrl}${API_ROUTES.historyLabel}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: ws, entryId: cp.entry.id, label: 'Camera Ready' }),
      }).then(r => r.json() as Promise<{ entry: { id: string; label?: string } }>)
      expect(relabeled.entry.label).toBe('Camera Ready')

      // 4. Idle watcher suspension & transparent wake-up
      const proj = workspaceManager.getOrCreate(ws)
      expect(proj.isWatchersSleeping()).toBe(false)
      const slept = workspaceManager.suspendIdleProjects(1000, Date.now() + 10_000)
      expect(slept).toBe(1)
      expect(proj.isWatchersSleeping()).toBe(true)

      // Next access automatically wakes watchers
      workspaceManager.getOrCreate(ws)
      expect(proj.isWatchersSleeping()).toBe(false)
    } finally {
      mounted.dispose()
      workspaceManager.disposeAll()
      await new Promise<void>(resolve => server.close(() => resolve()))
      if (prevDshHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = prevDshHome
    }
  })
})

describe('editor fontFamily config, PDF page/scroll persistence, bridge syntax & responsive CSS', () => {
  it('merges custom dsh.editor.fontFamily cleanly', () => {
    expect(DEFAULT_CONFIG['dsh.editor.fontFamily']).toBe('')
    const merged = mergeLatexConfig(DEFAULT_CONFIG, {
      'dsh.editor.fontFamily': "'JetBrains Mono', monospace",
    })
    expect(merged['dsh.editor.fontFamily']).toBe("'JetBrains Mono', monospace")
  })

  it('persists and restores PDF page and scrollTop alongside zoom/layout state', () => {
    const store = new Map<string, string>()
    const orig = (globalThis as { localStorage?: Storage }).localStorage
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v) },
        removeItem: (k: string) => { store.delete(k) },
        clear: () => { store.clear() },
      },
    })
    try {
      savePersistedPdfViewState('/tmp/paper-a', {
        fitMode: 'manual',
        scaleValue: '1.35',
        scrollMode: 0,
        spreadMode: 1,
        rotation: 90,
        page: 7,
        scrollTop: 1420,
      })
      const loaded = loadPersistedPdfViewState('/tmp/paper-a')
      expect(loaded.fitMode).toBe('manual')
      expect(loaded.scaleValue).toBe('1.35')
      expect(loaded.page).toBe(7)
      expect(loaded.scrollTop).toBe(1420)
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: orig })
    }
  })

  it('generates syntactically valid PDF viewer bridge script with page/scroll restoration', () => {
    const script = buildPdfViewerBridgeScript()
    const body = script.replace(/^\s*import\s+['"][^'"]+['"];\s*/, '')
    expect(() => new Function(body)).not.toThrow()
    expect(script).toContain('pendingRestorePage')
    expect(script).toContain('pendingRestoreScrollTop')
    expect(script).toContain('dsh-lw-pdf-sync-state')
  })

  it('includes narrow-screen pill wrapping, viewport-fixed quote bar, Overleaf history, tooltips, and reduced-motion CSS', () => {
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-notes-filter {\n  display: flex;\n  flex-wrap: wrap;')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-quote-bar {\n  position: fixed;\n  z-index: 10050;')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-note-hover-card {\n  position: fixed;\n  z-index: 10045;')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-floating-tip')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-ov-history-modal')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-rail-root-footer')
    expect(LATEX_WORKSHOP_CSS).toContain('@media (prefers-reduced-motion: reduce)')
  })
})
