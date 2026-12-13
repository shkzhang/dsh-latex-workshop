import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { API_ROUTES } from '../src/shared/routes.js'
import { CompletionCatalog } from '../src/engine/completion/catalog.js'
import { parseSyncTexViewOutput } from '../src/engine/locate/synctex.js'
import { buildProjectOutline } from '../src/engine/parse/outline.js'
import { cleanChildEnv, parseCustomPathEntries, setCustomToolPath } from '../src/engine/proc-env.js'
import { TranslationService } from '../src/engine/translate/translation.js'
import { WorkspaceManager } from '../src/engine/workspace-manager.js'
import { LatexConfigStore } from '../src/host/config-store.js'
import { PreviewServer, buildHtmlPreviewHead, buildPdfViewerBridgeScript } from '../src/host/preview-server.js'
import { mountHostRoutes, sanitizeAiCompletion, type DshLlmBridge } from '../src/host/routes.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')

describe('SyncTeX multi-box parsing, Outline numbering, Custom PATH & Path completions', () => {
  it('parses all SyncTeX h/v/W/H boxes on the target page for accurate highlighting', () => {
    const raw = [
      'SyncTeX result begin',
      'Output:/tmp/paper/main.pdf',
      'Page:1',
      'x:512.4',
      'y:410.2',
      'h:310.0',
      'v:402.0',
      'W:210.5',
      'H:11.8',
      'before:',
      'offset:0',
      'middle:',
      'after:',
      'Page:1',
      'x:490.0',
      'y:424.0',
      'h:310.0',
      'v:416.0',
      'W:180.0',
      'H:11.8',
      'Page:2',
      'x:100.0',
      'y:100.0',
      'h:72.0',
      'v:90.0',
      'W:200.0',
      'H:12.0',
      'SyncTeX result end',
    ].join('\n')

    const parsed = parseSyncTexViewOutput(raw, '/tmp/paper/main.pdf')
    expect(parsed).not.toBeNull()
    expect(parsed!.page).toBe(1)
    expect(parsed!.h).toBeCloseTo(310.0)
    expect(parsed!.v).toBeCloseTo(402.0)
    expect(parsed!.width).toBeCloseTo(210.5)
    expect(parsed!.height).toBeCloseTo(11.8)
    expect(parsed!.boxes).toHaveLength(2)
    expect(parsed!.boxes![1]!.v).toBeCloseTo(416.0)
  })

  it('assigns hierarchical 1 / 1.1 / 1.1.1, Appendix A / A.1, and Fig./Tab. numbers in Outline', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-outline-'))
    try {
      const mainTex = path.join(tmpDir, 'main.tex')
      fs.writeFileSync(
        mainTex,
        [
          '\\documentclass{article}',
          '\\begin{document}',
          '\\section*{Abstract}',
          '\\section{Introduction}',
          '\\subsection{Motivation}',
          '\\subsubsection{Key Insight}',
          '\\begin{figure}\\caption{System overview}\\end{figure}',
          '\\section{Method}',
          '\\begin{table}\\caption{Main results}\\end{table}',
          '\\appendix',
          '\\section{Proofs}',
          '\\subsection{Lemma 1}',
          '\\end{document}',
        ].join('\n'),
      )

      const nodes = buildProjectOutline(mainTex, { includeFloats: true })
      expect(nodes.map(n => [n.number, n.label])).toEqual([
        [undefined, 'Abstract'],
        ['1', 'Introduction'],
        ['2', 'Method'],
        ['A', 'Proofs'],
      ])
      expect(nodes[1]!.children.map(n => [n.number, n.label])).toEqual([
        ['1.1', 'Motivation'],
      ])
      expect(nodes[1]!.children[0]!.children.map(n => [n.number, n.label])).toEqual([
        ['1.1.1', 'Key Insight'],
      ])
      expect(nodes[1]!.children[0]!.children[0]!.children.map(n => [n.number, n.label])).toEqual([
        ['Fig.1', 'System overview'],
      ])
      expect(nodes[2]!.children.map(n => [n.number, n.label])).toEqual([
        ['Tab.1', 'Main results'],
      ])
      expect(nodes[3]!.children.map(n => [n.number, n.label])).toEqual([
        ['A.1', 'Lemma 1'],
      ])
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('parses cross-OS custom PATH entries and prepends them in cleanChildEnv', () => {
    expect(parseCustomPathEntries('/opt/tex/bin:/usr/local/texlive/bin\n/custom/bin')).toEqual([
      '/opt/tex/bin',
      '/usr/local/texlive/bin',
      '/custom/bin',
    ])
    expect(parseCustomPathEntries('C:\\texlive\\2025\\bin\\windows;D:\\MiKTeX\\miktex\\bin\\x64')).toEqual([
      'C:\\texlive\\2025\\bin\\windows',
      'D:\\MiKTeX\\miktex\\bin\\x64',
    ])

    try {
      setCustomToolPath('/my/custom/texbin:/another/texbin')
      const env = cleanChildEnv()
      const pathVal = env.PATH ?? env.Path ?? ''
      const sep = process.platform === 'win32' ? ';' : ':'
      const parts = pathVal.split(sep)
      expect(parts[0]).toBe('/my/custom/texbin')
      expect(parts[1]).toBe('/another/texbin')
    } finally {
      setCustomToolPath('')
    }
  })

  it('discovers .tex, .bib, image, and figure .pdf files for path completion', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-paths-'))
    try {
      fs.mkdirSync(path.join(tmpDir, 'sections'), { recursive: true })
      fs.mkdirSync(path.join(tmpDir, 'figures'), { recursive: true })
      const mainTex = path.join(tmpDir, 'main.tex')
      fs.writeFileSync(mainTex, '\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}\n')
      fs.writeFileSync(path.join(tmpDir, 'sections', 'intro.tex'), '\\section{Intro}\n')
      fs.writeFileSync(path.join(tmpDir, 'refs.bib'), '@article{smith2025, title={Paper}}\n')
      fs.writeFileSync(path.join(tmpDir, 'figures', 'arch.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
      fs.writeFileSync(path.join(tmpDir, 'figures', 'plot.pdf'), Buffer.from('%PDF-1.4\n'))

      const catalog = new CompletionCatalog(path.join(PLUGIN_ROOT, 'assets', 'data'))
      const dyn = catalog.getWorkspaceDynamicCompletions(mainTex, tmpDir)
      const byLabel = new Map(dyn.files.map(f => [f.label, f]))

      expect(byLabel.get('sections/intro.tex')?.detail).toBe('TeX')
      expect(byLabel.get('sections/intro.tex')?.insertText).toBe('sections/intro')
      expect(byLabel.get('refs.bib')?.detail).toBe('BibTeX')
      expect(byLabel.get('refs.bib')?.insertText).toBe('refs')
      expect(byLabel.get('figures/arch.png')?.detail).toBe('Image')
      expect(byLabel.get('figures/plot.pdf')?.detail).toBe('PDF')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('sanitizes AI inline completions (strips fences & overlapping prefix/suffix)', () => {
    const raw = '```latex\n\\begin{equation}\n  E = mc^2\n\\end{equation}\n```'
    const cleaned = sanitizeAiCompletion(raw, 'We write \\begin{eq', '')
    expect(cleaned).toBe('uation}\n  E = mc^2\n\\end{equation}')

    const suffixOverlap = sanitizeAiCompletion('x + y}', 'f(x) = {', '}')
    expect(suffixOverlap).toBe('x + y')

    expect(sanitizeAiCompletion('   \n  ', 'abc', 'def')).toBe('')
  })

  it('loads real LaTeX-Workshop macros, environments, math symbols, and user macros (not \\0/\\1 indices)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-cat-'))
    try {
      const mainTex = path.join(tmpDir, 'main.tex')
      fs.writeFileSync(
        mainTex,
        [
          '\\documentclass{article}',
          '\\usepackage{tikz}',
          '\\newcommand{\\myscore}[1]{\\mathcal{S}(#1)}',
          '\\DeclareMathOperator{\\myop}{MyOp}',
          '\\begin{document}',
          '\\section{Intro}\\label{sec:intro}',
          '\\end{document}',
        ].join('\n'),
      )

      const catalog = new CompletionCatalog(path.join(PLUGIN_ROOT, 'assets', 'data'))
      const stat = catalog.getStaticCatalog()
      const cmdLabels = new Set(stat.commands.map(c => c.label))
      const envLabels = new Set(stat.environments.map(e => e.label))

      expect(cmdLabels.has('\\0')).toBe(false)
      expect(cmdLabels.has('\\begin')).toBe(true)
      expect(cmdLabels.has('\\beta')).toBe(true)
      expect(cmdLabels.has('\\because')).toBe(true)
      expect(cmdLabels.has('\\between')).toBe(true)
      expect(envLabels.has('abstract')).toBe(true)
      expect(envLabels.has('align')).toBe(true)

      const beginEntry = stat.commands.find(c => c.label === '\\begin')
      expect(beginEntry?.triggerSuggest).toBe(true)
      expect(beginEntry?.documentation).toContain('From package:')

      const dyn = catalog.getWorkspaceDynamicCompletions(mainTex, tmpDir)
      const extraCmdLabels = new Set(dyn.extraCommands.map(c => c.label))
      expect(extraCmdLabels.has('\\myscore{}')).toBe(true)
      expect(extraCmdLabels.has('\\myop')).toBe(true)
      expect(dyn.references[0]?.label).toBe('sec:intro')
      expect(dyn.references[0]?.detail).toContain('main.tex:')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('generates syntactically valid PDF & HTML preview scripts with context menus', () => {
    const pdfScript = buildPdfViewerBridgeScript()
    expect(pdfScript).toContain('dsh-lw-iframe-ctx')
    expect(pdfScript).toContain('convertToViewportRectangle')
    expect(pdfScript).toContain('canvasWrapper')
    const pdfBodyWithoutImport = pdfScript.replace(/^\s*import\s+[^;]+;\s*/m, '')
    expect(() => new Function(pdfBodyWithoutImport)).not.toThrow()

    const injectedHead = buildHtmlPreviewHead('dark', false, '/tmp/ws', 'ctrl-click')
    const scriptMatches = [...injectedHead.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    expect(scriptMatches.length).toBeGreaterThan(0)
    const htmlScript = scriptMatches[scriptMatches.length - 1]![1]!
    expect(htmlScript).toContain('dsh-html-ctx-menu')
    expect(() => new Function(htmlScript)).not.toThrow()
  })
})

describe('Host AI completion, DSH models catalog, and stale diagnostics clearing', () => {
  let server: http.Server
  let baseUrl: string
  let tmpHome: string
  let tmpWs: string
  let prevDshHome: string | undefined
  let disposeRoutes: () => void
  let wsManager: WorkspaceManager
  let llmCalls: Array<{ provider?: string; model?: string; userText: string }> = []

  beforeAll(async () => {
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-ai-home-'))
    tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-ai-ws-'))
    prevDshHome = process.env.DSH_HOME
    process.env.DSH_HOME = tmpHome
    fs.writeFileSync(
      path.join(tmpWs, 'main.tex'),
      '\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}\n',
    )

    const configStore = new LatexConfigStore(tmpHome)
    const previewServer = new PreviewServer(PLUGIN_ROOT)
    const completionCatalog = new CompletionCatalog(path.join(PLUGIN_ROOT, 'assets', 'data'))
    const translationService = new TranslationService()
    const prefixHandlers = new Map<string, (req: http.IncomingMessage, res: http.ServerResponse) => void | Promise<void>>()

    let broadcastFn: any = () => {}
    wsManager = new WorkspaceManager(ws => configStore.getConfig(ws), ev => broadcastFn(ev))

    const mockDshLlm: DshLlmBridge = {
      listProviders: async () => ({
        available: true,
        providers: [
          {
            id: 'deepseek',
            name: 'DeepSeek',
            models: [
              { id: 'deepseek-chat', name: 'DeepSeek Chat' },
              { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' },
            ],
          },
        ],
      }),
      runPrompt: async opts => {
        llmCalls.push({ provider: opts.provider, model: opts.model, userText: opts.userText })
        return {
          text: '\\label{eq:energy}\n\\end{equation}',
          provider: opts.provider || 'deepseek',
          model: opts.model || 'deepseek-chat',
        }
      },
      streamPrompt: async function* (opts) {
        llmCalls.push({ provider: opts.provider, model: opts.model, userText: opts.userText })
        if (opts.userText.includes('Image filename:')) {
          yield { delta: '\\caption{A', provider: 'deepseek', model: 'deepseek-chat' }
          if (opts.userText.includes('broken.pdf')) throw new Error('interrupted')
          yield { delta: ' pipeline}', provider: 'deepseek', model: 'deepseek-chat' }
          return
        }
        if (opts.userText.includes('E = mc^2')) {
          yield { delta: '\\label{eq:energy}\n\\end{equation}', provider: 'deepseek', model: 'deepseek-chat' }
          return
        }
        if (opts.userText.includes('Word fragment: Theref')) {
          yield { delta: 'Therefore, this is', provider: 'deepseek', model: 'deepseek-chat' }
          throw new Error('interrupted')
        }
        yield { delta: 'Ho', provider: 'deepseek', model: 'deepseek-chat' }
        yield { delta: 'wever, the predictive ', provider: opts.provider || 'deepseek', model: opts.model || 'deepseek-chat' }
        yield { delta: 'value of a modality.', provider: opts.provider || 'deepseek', model: opts.model || 'deepseek-chat' }
      },
    }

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
      dshLlm: mockDshLlm,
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

  it('lists DSH models, disables AI completion by default, and serves ghost text once enabled', async () => {
    const modelsRes = await fetch(`${baseUrl}${API_ROUTES.dshModels}`)
    expect(modelsRes.status).toBe(200)
    const modelsJson = await modelsRes.json() as { available: boolean; providers: Array<{ id: string; models: Array<{ id: string }> }> }
    expect(modelsJson.available).toBe(true)
    expect(modelsJson.providers[0]!.id).toBe('deepseek')
    expect(modelsJson.providers[0]!.models).toHaveLength(2)

    // Default state: AI completion MUST be disabled
    llmCalls = []
    const disabledRes = await fetch(`${baseUrl}${API_ROUTES.aiComplete}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace: tmpWs,
        file: path.join(tmpWs, 'main.tex'),
        prefix: '\\begin{equation}\n  E = mc^2\n',
        suffix: '',
      }),
    })
    const disabledJson = await disabledRes.json() as { completion: string; disabled?: boolean }
    expect(disabledJson.disabled).toBe(true)
    expect(disabledJson.completion).toBe('')
    expect(llmCalls).toHaveLength(0)

    // Enable AI completion with explicit provider & model
    const cfgRes = await fetch(`${baseUrl}${API_ROUTES.config}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scope: 'global',
        patch: {
          'dsh.completion.ai.enabled': true,
          'dsh.completion.ai.provider': 'deepseek',
          'dsh.completion.ai.model': 'deepseek-chat',
        },
      }),
    })
    expect(cfgRes.status).toBe(200)

    const enabledRes = await fetch(`${baseUrl}${API_ROUTES.aiComplete}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace: tmpWs,
        file: path.join(tmpWs, 'main.tex'),
        prefix: '\\begin{equation}\n  E = mc^2\n',
        suffix: '',
        line: 3,
        column: 0,
      }),
    })
    const enabledJson = await enabledRes.json() as { completion: string; provider?: string; model?: string }
    expect(enabledJson.completion).toBe('\\label{eq:energy}\n\\end{equation}')
    expect(enabledJson.provider).toBe('deepseek')
    expect(enabledJson.model).toBe('deepseek-chat')
    expect(llmCalls).toHaveLength(1)
    expect(llmCalls[0]!.provider).toBe('deepseek')
    expect(llmCalls[0]!.model).toBe('deepseek-chat')

    // Streaming NDJSON AI completion should yield progressive frames
    const streamRes = await fetch(`${baseUrl}${API_ROUTES.aiComplete}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace: tmpWs,
        file: path.join(tmpWs, 'main.tex'),
        prefix: 'How',
        suffix: '',
        stream: true,
      }),
    })
    expect(streamRes.status).toBe(200)
    expect(streamRes.headers.get('content-type')).toContain('application/x-ndjson')
    const ndjsonLines = (await streamRes.text()).trim().split('\n').map(l => JSON.parse(l) as { completion: string; done: boolean })
    expect(ndjsonLines.length).toBeGreaterThanOrEqual(2)
    expect(ndjsonLines[0]!.done).toBe(false)
    expect(ndjsonLines[0]!.completion).toContain('ever,')
    expect(ndjsonLines[ndjsonLines.length - 1]!.done).toBe(true)
    expect(ndjsonLines[ndjsonLines.length - 1]!.completion).toBe('ever, the predictive value of a modality.')
    expect(llmCalls.at(-1)?.userText).toContain('Word fragment: How')
    const request = async (prefix: string, suffix = '') => {
      const res = await fetch(`${baseUrl}${API_ROUTES.aiComplete}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: tmpWs, prefix, suffix, stream: true }),
      })
      return (await res.text()).trim().split('\n').map(line => JSON.parse(line))
    }
    expect(await request('Howe')).toMatchObject([{ completion: 'ver, the predictive value of a modality.', cached: true, done: true }])
    const count = llmCalls.length
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await request('Theref')).toMatchObject([
        { completion: 'ore, this is', done: false },
        { completion: '', done: true, error: 'interrupted' },
      ])
    }
    expect(llmCalls).toHaveLength(count + 2)

    const figure = '\\begin{figure}\n  \\includegraphics{pipeline.pdf}\n  '
    const end = '\n\\end{figure}'
    const labelled = '\\caption{A pipeline}\n  \\label{fig:pipeline}'
    expect(await request(figure + '\\caption{Existing}\n  ', end)).toMatchObject([{ completion: '\\label{fig:pipeline}', done: true }])
    expect(await request(figure + labelled + '\n  ', end)).toMatchObject([{ completion: '', done: true }])
    expect(llmCalls).toHaveLength(count + 2)
    expect(await request(figure, end)).toMatchObject([{ completion: labelled, done: true }])
    expect(await request(figure, end)).toMatchObject([{ completion: labelled, cached: true, done: true }])
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await request(figure.replace('pipeline', 'broken'), end)).toMatchObject([
        { completion: '\\caption{}\n  \\label{fig:broken}', done: true },
      ])
    }
    expect(llmCalls).toHaveLength(count + 5)
  })

  it('clears stale LaTeX build diagnostics immediately when a file is edited', async () => {
    const mainTex = path.join(tmpWs, 'main.tex')
    const proj = wsManager.getOrCreate(tmpWs) as unknown as {
      buildDiagnostics: Array<{ id: string; file: string; line: number; severity: 'error'; source: 'LaTeX'; message: string }>
      getSnapshot: () => { diagnostics: Array<{ file: string; source: string; message: string }> }
    }
    proj.buildDiagnostics = [
      {
        id: 'err-1',
        file: mainTex,
        line: 3,
        severity: 'error',
        source: 'LaTeX',
        message: 'Undefined control sequence.',
      },
    ]
    expect(proj.getSnapshot().diagnostics.some(d => d.source === 'LaTeX')).toBe(true)

    const writeRes = await fetch(`${baseUrl}${API_ROUTES.fileWrite}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace: tmpWs,
        file: mainTex,
        content: '\\documentclass{article}\n\\begin{document}\nFixed text\n\\end{document}\n',
        triggerBuild: false,
      }),
    })
    expect(writeRes.status).toBe(200)
    expect(proj.getSnapshot().diagnostics.some(d => d.source === 'LaTeX')).toBe(false)
  })
})
