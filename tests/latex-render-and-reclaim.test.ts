import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { PassThrough } from 'node:stream'
import type { ServerResponse } from 'node:http'
import katex from 'katex'
import { describe, expect, it } from 'vitest'
import { computeHeaderDeadSpacePx } from '../src/client/header-reclaim.js'
import {
  extractLatexSelection,
  renderLatexForOverlayHtml,
  translateLatexBlock,
  translateLatexBlockStream,
} from '../src/engine/translate/pdf-translation.js'
import { TranslationService } from '../src/engine/translate/translation.js'
import { DEFAULT_CONFIG } from '../src/shared/defaults.js'
import { PreviewServer, buildPdfViewerBridgeScript } from '../src/host/preview-server.js'
import { LATEX_WORKSHOP_CSS } from '../src/client/styles.js'
import { API_ROUTES } from '../src/shared/routes.js'
import {
  annotateHtmlMathSources,
  extractKatexSource,
  parseLatexRichNodes,
  protectLatexForTranslation,
  restoreLatexAfterTranslation,
} from '../src/shared/latex-rich-text.js'

const PLUGIN_ROOT = path.resolve(import.meta.dirname, '..')

function createMockRes() {
  let statusCode = 0
  let headers: Record<string, string> = {}
  const stream = new PassThrough()
  const chunks: Buffer[] = []
  let resolveDone!: () => void
  const done = new Promise<void>(resolve => {
    resolveDone = resolve
  })
  stream.on('data', (chunk: Buffer | string) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  })
  stream.on('finish', () => resolveDone())
  const res = Object.assign(stream, {
    writeHead(code: number, hdrs?: Record<string, string>) {
      statusCode = code
      headers = hdrs ?? {}
      return res
    },
  }) as unknown as ServerResponse
  return {
    res,
    done,
    getStatus: () => statusCode,
    getHeaders: () => headers,
    getBody: () => Buffer.concat(chunks).toString('utf-8'),
  }
}

describe('header dead-space reclaim calculation', () => {
  it('reclaims empty Row 2 dead space when skin lifts tabs onto Row 1', () => {
    const px = computeHeaderDeadSpacePx({
      headerTop: 0,
      headerBottom: 76,
      row1Bottom: 40,
      tabsBottom: 37,
    })
    expect(px).toBe(30)
  })

  it('returns 0 when tabs occupy Row 2 (narrow window clash or default DSH theme)', () => {
    expect(computeHeaderDeadSpacePx({
      headerTop: 0,
      headerBottom: 76,
      row1Bottom: 40,
      tabsBottom: 64,
    })).toBe(0)
    expect(computeHeaderDeadSpacePx({
      headerTop: 0,
      headerBottom: 76,
      row1Bottom: 40,
      tabsBottom: 75,
    })).toBe(0)
  })

  it('returns 0 for already compact headers and clamps extreme values', () => {
    expect(computeHeaderDeadSpacePx({
      headerTop: 0,
      headerBottom: 46,
      row1Bottom: 36,
      tabsBottom: 36,
    })).toBe(0)
    expect(computeHeaderDeadSpacePx({
      headerTop: 0,
      headerBottom: 120,
      row1Bottom: 36,
      tabsBottom: 36,
    })).toBe(44)
  })
})

describe('LaTeX rich-text parsing, KaTeX rendering, and translation protection', () => {
  it('parses inline/display math and formats real paper formulas cleanly with KaTeX', () => {
    const sample =
      '定义公共表示 $U_i=f_\\psi(h_{i-1},a_{i-1})$，以及几何索引 $g_i(y)=\\operatorname{bin}(G(x_i,y))\\in\\{1,\\ldots,m\\}$。\\textbf{关键结论}见 \\eqref{eq:response} 与 \\cite{smith2024}。'
    const nodes = parseLatexRichNodes(sample)
    const mathNodes = nodes.filter(n => n.type === 'math')
    expect(mathNodes).toHaveLength(2)
    expect(mathNodes[0]).toMatchObject({ type: 'math', display: false, tex: 'U_i=f_\\psi(h_{i-1},a_{i-1})' })
    expect(mathNodes[1]).toMatchObject({
      type: 'math',
      display: false,
      tex: 'g_i(y)=\\operatorname{bin}(G(x_i,y))\\in\\{1,\\ldots,m\\}',
    })
    for (const m of mathNodes) {
      if (m.type === 'math') {
        const html = katex.renderToString(m.tex, { displayMode: m.display, throwOnError: true })
        expect(html).toContain('class="katex"')
      }
    }
    expect(nodes.some(n => n.type === 'strong')).toBe(true)
    expect(nodes.some(n => n.type === 'ref' && n.kind === 'eqref' && n.label === 'eq:response')).toBe(true)
    expect(nodes.some(n => n.type === 'ref' && n.kind === 'cite' && n.label === 'smith2024')).toBe(true)
  })

  it('normalizes align and equation environments for KaTeX display rendering', () => {
    const eq = extractKatexSource('\\begin{equation}\\label{eq:1}\nP_E(z_i|x_i,y) = k_y(z_i|x_i)\n\\end{equation}')
    expect(eq.display).toBe(true)
    expect(eq.tex).toBe('P_E(z_i|x_i,y) = k_y(z_i|x_i)')
    expect(katex.renderToString(eq.tex, { displayMode: true, throwOnError: true })).toContain('katex-display')

    const aligned = extractKatexSource('\\begin{align*}\na &= b + c \\\\\nd &= e\n\\end{align*}')
    expect(aligned.display).toBe(true)
    expect(aligned.tex).toContain('\\begin{aligned}')
    expect(katex.renderToString(aligned.tex, { displayMode: true, throwOnError: true })).toContain('katex-display')
  })

  it('protects and restores math/refs even when translator alters bracket spacing or fullwidth brackets', () => {
    const src = 'For each $y$, let $U_i=f_\\psi(h_{i-1},a_{i-1})$ as in \\eqref{eq:response}.'
    const { protectedText, placeholders } = protectLatexForTranslation(src)
    expect(protectedText).toBe('For each [[M0]], let [[M1]] as in [[M2]].')
    expect(placeholders).toEqual(['$y$', '$U_i=f_\\psi(h_{i-1},a_{i-1})$', '\\eqref{eq:response}'])

    const simulatedTranslation = '对于每个 [ [ m 0 ] ]，令 【【M1】】 如 [[M2]] 所示。'
    expect(restoreLatexAfterTranslation(simulatedTranslation, placeholders)).toBe(
      '对于每个 $y$，令 $U_i=f_\\psi(h_{i-1},a_{i-1})$ 如 \\eqref{eq:response} 所示。',
    )
  })

  it('annotates Pandoc HTML math spans with lossless data-dsh-tex attributes', () => {
    const html = '<p>On support, <span class="math inline">\\(P_E(z_i|x_i,y) &lt; k_y(z_i|x_i)\\)</span>.</p>'
    const annotated = annotateHtmlMathSources(html)
    expect(annotated).toContain('data-dsh-tex="P_E(z_i|x_i,y) &lt; k_y(z_i|x_i)"')
    // Idempotent on second run
    expect(annotateHtmlMathSources(annotated)).toBe(annotated)
  })

  it('renders PDF overlay HTML with KaTeX-ready data-tex attributes and inline styling', () => {
    const html = renderLatexForOverlayHtml('We have \\textbf{exact} $q_0(y)\\prod_{i=1}^t k_y(z_i|x_i)$ in \\eqref{eq:1}.')
    expect(html).toContain('<strong>exact</strong>')
    expect(html).toContain('class="dsh-pdf-tr-math"')
    expect(html).toContain('data-tex="q_0(y)\\prod_{i=1}^t k_y(z_i|x_i)"')
    expect(html).toContain('data-display="0"')
    expect(html).toContain('(eq:1)')
  })
})

describe('PreviewServer KaTeX assets and injected script validity', () => {
  it('serves self-hosted KaTeX JS/CSS assets from assets/katex', async () => {
    const server = new PreviewServer(PLUGIN_ROOT)
    const jsRes = createMockRes()
    expect(server.serveViewerAsset(`${API_ROUTES.katexAssets}/katex.min.js`, jsRes.res)).toBe(true)
    await jsRes.done
    expect(jsRes.getStatus()).toBe(200)
    expect(jsRes.getHeaders()['Content-Type']).toContain('javascript')
    expect(jsRes.getBody().length).toBeGreaterThan(10000)

    const cssRes = createMockRes()
    expect(server.serveViewerAsset(`${API_ROUTES.katexAssets}/katex.min.css`, cssRes.res)).toBe(true)
    await cssRes.done
    expect(cssRes.getStatus()).toBe(200)
    expect(cssRes.getHeaders()['Content-Type']).toContain('text/css')
    expect(cssRes.getBody()).toContain('.katex')
  })

  it('emits syntactically valid HTML preview & PDF bridge scripts with KaTeX support', async () => {
    const server = new PreviewServer(PLUGIN_ROOT)

    // 1. Validate PDF bridge script syntax (strip ESM import statements for Function syntax check)
    const pdfJsRes = createMockRes()
    expect(server.serveViewerAsset('/dsh-latex-workshop/viewer/out/viewer/latexworkshop.js', pdfJsRes.res)).toBe(true)
    await pdfJsRes.done
    const pdfJsBody = pdfJsRes.getBody()
    const pdfJsWithoutImports = pdfJsBody.replace(/^\s*import\s+[^\n]+$/gm, '')
    expect(() => new Function(pdfJsWithoutImports)).not.toThrow()
    expect(pdfJsBody).toContain('renderKatexInPdfCard')
    expect(pdfJsBody).toContain('endPage')
    expect(pdfJsBody).toContain('dsh-tr-mode')

    // 2. Validate HTML preview head injection & script syntax
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-html-test-'))
    try {
      const htmlFile = path.join(tmpDir, 'paper.html')
      fs.writeFileSync(
        htmlFile,
        '<!doctype html><html><head><title>Test</title></head><body><p>Given <span class="math inline">\\(q_0(y)\\prod_{i=1}^t k_y(z_i|x_i)\\)</span>.</p></body></html>',
      )
      const htmlRes = createMockRes()
      server.serveHtmlPreview(htmlRes.res, {
        htmlPath: htmlFile,
        workspace: tmpDir,
        rootDir: tmpDir,
        theme: 'dark',
        translationEnabled: true,
        synctexKeybinding: 'double-click',
      })
      await htmlRes.done
      const out = htmlRes.getBody()
      expect(out).toContain(`${API_ROUTES.katexAssets}/katex.min.css`)
      expect(out).toContain(`${API_ROUTES.katexAssets}/katex.min.js`)
      expect(out).toContain('data-dsh-tex="q_0(y)\\prod_{i=1}^t k_y(z_i|x_i)"')
      expect(out).toContain('dsh-tr-loading')
      expect(out).toContain('createTranslationLoadingBlock')
      expect(out).toContain('pickNextTranslationBatch')

      const scriptMatch = /<script>\s*([\s\S]*?)<\/script>/.exec(out)
      expect(scriptMatch).not.toBeNull()
      expect(() => new Function(scriptMatch![1]!)).not.toThrow()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

describe('PDF selection to LaTeX source mapping and coherent translation', () => {
  const sampleLines = [
    '% Preamble comment',
    '\\section{Model}',
    '',
    '\\paragraph{Commands and returns.} Let $a_{i-1}$ be the issued command and $z_i$ the physical return, which may include achieved motion, force and an image.',
    'Write $x_i = (h_{i-1}, a_{i-1})$ and $h_i = (x_i, z_i)$.',
    'The initial placement is included in $a_0$. Distinguishing a command from its realized response is important: contact-dependent displacement can carry anatomical evidence even at a fixed commanded force.',
    'We include the initial observation, realized motion and any task-relevant feedback in the return or account for their likelihood explicitly.',
    '',
    '\\paragraph{Collector assumptions.} Expert $E$ and robot $R$ share the prior and physical response law conditional on anatomy.',
  ]

  it('maps a full-paragraph PDF plain-text selection (with hyphenation and stripped math) back to exact LaTeX source', () => {
    const pdfSelected = [
      'Commands and returns. Let ai−1 be the issued com-',
      'mand and zi the physical return, which may include',
      'achieved motion, force and an image. Write xi =',
      '(hi−1, ai−1) and hi = (xi, zi). The initial placement is',
      'included in a0. Distinguishing a command from its real-',
      'ized response is important: contact-dependent displacement',
      'can carry anatomical evidence even at a fixed commanded',
      'force. We include the initial observation, realized motion',
      'and any task-relevant feedback in the return or account for',
      'their likelihood explicitly.',
    ].join('\n')

    const matched = extractLatexSelection(sampleLines, 5, 5, pdfSelected)
    expect(matched).not.toBeNull()
    expect(matched!.startLine).toBe(4)
    expect(matched!.endLine).toBe(7)
    expect(matched!.source).toContain('\\paragraph{Commands and returns.}')
    expect(matched!.source).toContain('$a_{i-1}$')
    expect(matched!.source).toContain('$x_i = (h_{i-1}, a_{i-1})$')
    expect(matched!.source).toContain('$a_0$')
  })

  it('slices a partial sentence selection inside a paragraph while preserving inline math', () => {
    const partial = 'Write xi = (hi−1, ai−1) and hi = (xi, zi). The initial placement is included in a0.'
    const matched = extractLatexSelection(sampleLines, 5, 6, partial)
    expect(matched).not.toBeNull()
    expect(matched!.source).toContain('Write $x_i = (h_{i-1}, a_{i-1})$ and $h_i = (x_i, z_i)$.')
    expect(matched!.source).toContain('The initial placement is included in $a_0$.')
    expect(matched!.source).not.toContain('Commands and returns')
    expect(matched!.source).not.toContain('contact-dependent')
  })

  it('translates matched LaTeX block coherently with math placeholders and emits KaTeX-ready HTML', async () => {
    const seenParts: string[][] = []
    const mockTranslator = {
      async translate(req: { parts: string[] }) {
        seenParts.push(req.parts)
        return {
          engine: 'ai' as const,
          targetLanguage: 'zh-CN',
          cached: false,
          translatedParts: req.parts.map(p =>
            p
              .replace('\\paragraph{Commands and returns.}', '\\paragraph{指令与返回。}')
              .replace('Let [[M0]] be the issued command and [[M1]] the physical return.', '设 [[M0]] 为发出的指令，[[M1]] 为物理返回。'),
          ),
        }
      },
    } as unknown as TranslationService

    const res = await translateLatexBlock(
      '\\paragraph{Commands and returns.} Let $a_{i-1}$ be the issued command and $z_i$ the physical return.',
      mockTranslator,
      DEFAULT_CONFIG,
    )
    expect(seenParts).toHaveLength(1)
    expect(seenParts[0]).toHaveLength(1)
    expect(seenParts[0]![0]).toContain('[[M0]]')
    expect(seenParts[0]![0]).toContain('[[M1]]')
    expect(res.translatedLatex).toContain('$a_{i-1}$')
    expect(res.translatedLatex).toContain('$z_i$')
    expect(res.translationHtml).toContain('<strong class="dsh-pdf-tr-heading">指令与返回。</strong>')
    expect(res.translationHtml).toContain('data-tex="a_{i-1}"')
    expect(res.translationHtml).toContain('data-tex="z_i"')
  })

  it('streams AI/DSH translation chunks incrementally, trims partial math placeholder stubs, and caches final result', async () => {
    const chunks = ['设 ', '[[M', '0]] 为输入向量，而 [[M1', ']] 为输出。']
    let streamCalls = 0
    const service = new TranslationService(
      undefined,
      undefined,
      async function* () {
        streamCalls++
        for (const c of chunks) {
          yield c
        }
      },
    )
    const cfg = { ...DEFAULT_CONFIG, 'html.translation.engine': 'dsh' as const }
    const seenDeltas: string[] = []
    const res1 = await translateLatexBlockStream(
      'Let $x_i$ be the input vector and $y_i$ the output.',
      service,
      cfg,
      {
        onDelta: txt => { seenDeltas.push(txt) },
      },
    )
    expect(streamCalls).toBe(1)
    expect(seenDeltas.length).toBe(4)
    expect(seenDeltas.some(d => d.includes('[[M'))).toBe(false)
    expect(res1.translatedLatex).toBe('设 $x_i$ 为输入向量，而 $y_i$ 为输出。')
    expect(res1.cached).toBe(false)

    const res2 = await translateLatexBlockStream(
      'Let $x_i$ be the input vector and $y_i$ the output.',
      service,
      cfg,
    )
    expect(streamCalls).toBe(1)
    expect(res2.cached).toBe(true)
    expect(res2.translatedLatex).toBe('设 $x_i$ 为输入向量，而 $y_i$ 为输出。')
  })

  it('includes draggable streaming translation card CSS, CodeMirror source highlight classes, and HTML/PDF click-to-translate hooks', () => {
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-drag-shield')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-tr-stream-cursor')
    expect(LATEX_WORKSHOP_CSS).toContain('.cm-dsh-tr-source-line')
    expect(LATEX_WORKSHOP_CSS).toContain('.cm-dsh-tr-source-mark')

    const bridge = buildPdfViewerBridgeScript()
    expect(bridge).toContain('dsh-pdf-tr-source-box')
    expect(bridge).toContain('dsh-lw-pdf-translate-request')
    expect(bridge).toContain('dsh-lw-pdf-translate-highlight')
    expect(bridge).toContain('dsh-lw-clear-translate-highlight')
  })
})
