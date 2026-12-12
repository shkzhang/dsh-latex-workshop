import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { API_ROUTES } from '../src/shared/routes.js'
import type { ProjectFileEntry, ProjectSearchResponse, TodoCommentItem } from '../src/shared/types.js'
import { CompletionCatalog } from '../src/engine/completion/catalog.js'
import { scanProjectTodos, searchProjectFiles } from '../src/engine/search.js'
import { TranslationService } from '../src/engine/translate/translation.js'
import { WorkspaceManager } from '../src/engine/workspace-manager.js'
import { LatexConfigStore } from '../src/host/config-store.js'
import { PreviewServer, buildHtmlPreviewHead, buildPdfViewerBridgeScript } from '../src/host/preview-server.js'
import { mountHostRoutes } from '../src/host/routes.js'
import { formatSideChatQuoteBlock } from '../src/client/quote-bridge.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')

describe('Project Search, TODO scanner, SideChat quote formatting, and PDF/HTML bridge', () => {
  it('supports plain, case-sensitive, regex, whole-word, and buffer-override project search', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-search-'))
    try {
      const mainTex = path.join(tmpDir, 'main.tex')
      const bibFile = path.join(tmpDir, 'refs.bib')
      fs.writeFileSync(
        mainTex,
        [
          '\\section{Intro}',
          'Areas are compared carefully.',
          'These are clear results.',
        ].join('\n'),
      )
      fs.writeFileSync(bibFile, '@article{k1, title={Software Areas are Great}}\n')

      const entries: ProjectFileEntry[] = [
        { path: mainTex, relativePath: 'main.tex', name: 'main.tex', kind: 'tex', isCurrentRoot: true, isRootCandidate: true, errorCount: 0, warningCount: 0, mtimeMs: 1 },
        { path: bibFile, relativePath: 'refs.bib', name: 'refs.bib', kind: 'bib', isCurrentRoot: false, isRootCandidate: false, errorCount: 0, warningCount: 0, mtimeMs: 1 },
      ]

      // Case-insensitive substring: Areas, are, comp[are]d, c[are]fully, are, Softw[are], [Are]as, are => 8
      const sub = searchProjectFiles(entries, { query: 'are' })
      expect(sub.fileCount).toBe(2)
      expect(sub.totalMatches).toBe(8)

      // Whole-word
      const whole = searchProjectFiles(entries, { query: 'are', wholeWord: true })
      expect(whole.totalMatches).toBe(3)

      // Case-sensitive
      const cs = searchProjectFiles(entries, { query: 'Areas', caseSensitive: true })
      expect(cs.totalMatches).toBe(2)

      // Regex
      const re = searchProjectFiles(entries, { query: '\\\\section\\{[^}]+\\}', regex: true })
      expect(re.totalMatches).toBe(1)
      expect(re.files[0]!.matches[0]!.line).toBe(1)

      // Invalid regex returns graceful error
      const bad = searchProjectFiles(entries, { query: '[unclosed', regex: true })
      expect(bad.error).toBeTruthy()
      expect(bad.totalMatches).toBe(0)

      // Unsaved buffer override takes precedence over disk
      const override = searchProjectFiles(entries, {
        query: 'UNSAVED_TOKEN',
        bufferOverrides: { [mainTex]: 'Hello UNSAVED_TOKEN world' },
      })
      expect(override.totalMatches).toBe(1)
      expect(override.files[0]!.file).toBe(mainTex)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('scans % TODO / % FIXME / % NOTE comments and \\todo{} macros while ignoring escaped \\%', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-todo-'))
    try {
      const mainTex = path.join(tmpDir, 'main.tex')
      fs.writeFileSync(
        mainTex,
        [
          '\\section{Method}',
          '% TODO: polish theorem proof',
          'We achieve 95\\% TODO accuracy without warning.',
          'Some prose \\todo[inline]{add ablation table} here.',
          '% FIXME: check citation year',
          '% NOTE: keep camera-ready margin',
        ].join('\n'),
      )

      const entries: ProjectFileEntry[] = [
        { path: mainTex, relativePath: 'main.tex', name: 'main.tex', kind: 'tex', isCurrentRoot: true, isRootCandidate: true, errorCount: 0, warningCount: 0, mtimeMs: 1 },
      ]

      const items = scanProjectTodos(entries)
      expect(items.map(i => [i.line, i.kind, i.text])).toEqual([
        [2, 'TODO', 'polish theorem proof'],
        [4, 'LATEX_TODO', 'add ablation table'],
        [5, 'FIXME', 'check citation year'],
        [6, 'NOTE', 'keep camera-ready margin'],
      ])
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('formats SideChat quote blocks cleanly for LaTeX, PDF, and HTML selections', () => {
    const texQuote = formatSideChatQuoteBlock({
      sourceView: 'latex',
      displayName: 'main.tex',
      startLine: 10,
      endLine: 12,
      text: '\\section{Intro}\nHello world',
    })
    expect(texQuote).toBe('[引用 main.tex:L10-L12]\n> \\section{Intro}\n> Hello world')

    const pdfQuote = formatSideChatQuoteBlock({
      sourceView: 'pdf',
      displayName: 'main.pdf',
      page: 4,
      text: 'Selected abstract text',
    })
    expect(pdfQuote).toBe('[引用 main.pdf:P4]\n> Selected abstract text')

    const htmlQuote = formatSideChatQuoteBlock({
      sourceView: 'html',
      displayName: 'HTML',
      heading: 'Experiments',
      text: 'Table 1 results',
    })
    expect(htmlQuote).toBe('[引用 HTML·Experiments]\n> Table 1 results')
  })

  it('keeps PDF page jump, Finder reveal, and dual-chat quote messages syntactically valid in preview scripts', () => {
    const pdfScript = buildPdfViewerBridgeScript()
    expect(pdfScript).toContain('dsh-lw-pdf-page-info')
    expect(pdfScript).toContain('dsh-lw-pdf-goto-page')
    expect(pdfScript).toContain('dsh-lw-pdf-reveal')
    expect(pdfScript).toContain('dsh-lw-quote-sidechat')
    const pdfBody = pdfScript.replace(/^\s*import\s+[^;]+;\s*/m, '')
    expect(() => new Function(pdfBody)).not.toThrow()

    const htmlHead = buildHtmlPreviewHead('normal', false, '/tmp/ws', 'ctrl-click')
    const scripts = [...htmlHead.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    const htmlScript = scripts[scripts.length - 1]![1]!
    expect(htmlScript).toContain('dsh-lw-quote-sidechat')
    expect(() => new Function(htmlScript)).not.toThrow()
  })
})

describe('Host HTTP routes for /api/search and /api/todos', () => {
  let server: http.Server
  let baseUrl: string
  let tmpHome: string
  let tmpWs: string
  let prevDshHome: string | undefined
  let disposeRoutes: () => void
  let wsManager: WorkspaceManager

  beforeAll(async () => {
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-st-home-'))
    tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-st-ws-'))
    prevDshHome = process.env.DSH_HOME
    process.env.DSH_HOME = tmpHome
    fs.writeFileSync(
      path.join(tmpWs, 'main.tex'),
      [
        '\\documentclass{article}',
        '\\begin{document}',
        '% TODO: expand related work',
        'Active vision results are strong.',
        '\\end{document}',
      ].join('\n'),
    )

    const configStore = new LatexConfigStore(tmpHome)
    const previewServer = new PreviewServer(PLUGIN_ROOT)
    const completionCatalog = new CompletionCatalog(path.join(PLUGIN_ROOT, 'assets', 'data'))
    const translationService = new TranslationService()
    const prefixHandlers = new Map<string, (req: http.IncomingMessage, res: http.ServerResponse) => void | Promise<void>>()

    let broadcastFn: any = () => {}
    wsManager = new WorkspaceManager(ws => configStore.getConfig(ws), ev => broadcastFn(ev))
    const mounted = mountHostRoutes({
      webServer: {
        register: route => {
          prefixHandlers.set(route.path, route.handler)
          return () => { prefixHandlers.delete(route.path) }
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
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address() as { port: number }
    baseUrl = `http://127.0.0.1:${addr.port}`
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

  it('serves project search and TODO scans over HTTP', async () => {
    const searchRes = await fetch(`${baseUrl}${API_ROUTES.search}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspace: tmpWs, query: 'vision', wholeWord: true }),
    })
    expect(searchRes.status).toBe(200)
    const searchJson = await searchRes.json() as ProjectSearchResponse
    expect(searchJson.totalMatches).toBe(1)
    expect(searchJson.files[0]!.matches[0]!.line).toBe(4)

    const todoRes = await fetch(`${baseUrl}${API_ROUTES.todos}?workspace=${encodeURIComponent(tmpWs)}`)
    expect(todoRes.status).toBe(200)
    const todoJson = await todoRes.json() as { items: TodoCommentItem[] }
    expect(todoJson.items).toHaveLength(1)
    expect(todoJson.items[0]!.kind).toBe('TODO')
    expect(todoJson.items[0]!.line).toBe(3)
    expect(todoJson.items[0]!.text).toBe('expand related work')
  })
})
