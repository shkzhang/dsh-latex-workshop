import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '../src/shared/defaults.js'
import { exportVsCodeSettings, importVsCodeSettings, redactConfigForClient } from '../src/shared/config-schema.js'
import { buildSessionFileAddress, parseDshFileAddress, resolveFileFromAddress } from '../src/shared/routes.js'
import { sanitizePandocLatex } from '../src/engine/compile/pandoc.js'
import { expandPlaceholders, parseMagicComments, resolveRecipeTools } from '../src/engine/compile/recipe.js'
import { parseBibLog, parseLatexLog } from '../src/engine/parse/log-parser.js'
import { buildProjectOutline } from '../src/engine/parse/outline.js'
import { getLatexTextParts, reassembleLatex, renderLatexForDisplay } from '../src/engine/translate/pdf-translation.js'
import { LatexBuilder } from '../src/engine/compile/builder.js'
import { synctexBackward, synctexForward } from '../src/engine/locate/synctex.js'
import { checkEnvironmentToolchain, cleanAuxFiles, formatBibtex, runWordCount } from '../src/engine/extras/tools.js'
import { WorkspaceProject } from '../src/engine/workspace-manager.js'

describe('shared config & address helpers', () => {
  it('imports & exports VS Code settings.json and redacts secrets', () => {
    const { config, importedKeys } = importVsCodeSettings({
      'latex-workshop.latex.outDir': 'build',
      'latex-workshop.html.translation.engine': 'ai',
      'latex-workshop.html.translation.ai.apiKey': 'sk-secret-123',
      'latex-workshop.html.translation.ai.model': 'deepseek-chat',
      'latex-workshop.custom.unknownKey': 42,
    })
    expect(importedKeys).toHaveLength(5)
    expect(config['latex.outDir']).toBe('build')
    expect(config['html.translation.ai'].model).toBe('deepseek-chat')
    expect(config.extra['custom.unknownKey']).toBe(42)

    const redacted = redactConfigForClient(config)
    expect(redacted['html.translation.ai'].apiKey).toBe('***')

    const exported = exportVsCodeSettings(config)
    expect(exported['latex-workshop.latex.outDir']).toBe('build')
    expect(exported['latex-workshop.html.translation.ai.apiKey']).toBeUndefined()
  })

  it('round-trips DSH session file addresses cleanly', () => {
    const addr = buildSessionFileAddress('sess-1', '/tmp/paper', '/tmp/paper/sections/intro.tex')
    expect(addr).toBe('dsh-resource://file/session/sess-1/sections/intro.tex')
    const parsed = parseDshFileAddress(addr)
    expect(parsed).toEqual({ scope: 'session', sessionId: 'sess-1', path: 'sections/intro.tex' })
    expect(resolveFileFromAddress(addr, '/tmp/paper')).toBe('/tmp/paper/sections/intro.tex')
  })
})

describe('Pandoc sanitizer & PDF translation tokenizer', () => {
  it('sanitizes conference preambles for Pandoc', () => {
    const src = [
      '\\documentclass{aaai2026}',
      '\\usepackage{amsmath, microtype, hyperref}',
      '\\usepackage{algorithm2e}',
      '\\urlstyle{rm}',
      '\\DeclareCaptionStyle{foo}{bar}',
      '\\begin{document}',
      '\\icmltitle{Great Paper Title}',
      'Hello world.',
      '\\end{document}',
    ].join('\n')
    const out = sanitizePandocLatex(src)
    expect(out).toContain('\\documentclass{article}')
    expect(out).toContain('\\usepackage{amsmath,hyperref}')
    expect(out).not.toContain('algorithm2e')
    expect(out).not.toContain('DeclareCaptionStyle')
    expect(out).toContain('\\title{Great Paper Title}')
  })

  it('preserves math & citations while translating LaTeX blocks', () => {
    const block = 'We optimize $L(\\theta) = \\sum_i x_i$ following \\cite{vaswani2017} for better accuracy.'
    const parts = getLatexTextParts(block)
    expect(parts).toEqual(['We optimize', 'following', 'for better accuracy.'])
    const reassembled = reassembleLatex(block, ['我们优化', '遵循', '以获得更高精度。'])
    expect(reassembled).toContain('$L(\\theta) = \\sum_i x_i$')
    expect(reassembled).toContain('\\cite{vaswani2017}')
    expect(renderLatexForDisplay(reassembled)).toContain('[vaswani2017]')
  })
})

describe('Parsers, recipes & BibTeX formatter', () => {
  it('parses LaTeX and BibTeX diagnostics accurately', () => {
    const texLog = [
      '(./sections/intro.tex',
      './sections/intro.tex:14: Undefined control sequence.',
      'l.14 \\badcommand',
      'LaTeX Warning: Reference `fig:missing\' on page 1 undefined on input line 20.',
      'Overfull \\hbox (12.3pt too wide) in paragraph at lines 22--25',
      ')',
    ].join('\n')
    const diags = parseLatexLog(texLog, '/tmp/main.tex')
    expect(diags.some(d => d.severity === 'error' && d.line === 14 && d.file.endsWith('sections/intro.tex'))).toBe(true)
    expect(diags.some(d => d.severity === 'warning' && d.message.includes('fig:missing'))).toBe(true)
    expect(diags.some(d => d.severity === 'info' && d.message.includes('Overfull'))).toBe(true)

    const bibDiags = parseBibLog('Warning--empty journal in smith2024--line 8 of file refs.bib', '/tmp/main.tex')
    expect(bibDiags).toHaveLength(1)
    expect(bibDiags[0]?.line).toBe(8)
  })

  it('expands recipe placeholders and formats BibTeX', () => {
    expect(expandPlaceholders('%OUTDIR%/%DOCFILE%.pdf', '/ws/main.tex', '/ws/.output', '/ws')).toBe('/ws/.output/main.pdf')
    const res = resolveRecipeTools('/ws/main.tex', DEFAULT_CONFIG, { recipeName: 'pdflatex', workspaceDir: '/ws' })
    expect(res.tools[0]?.command).toBe('pdflatex')
    expect(res.outDir).toBe('/ws/.output')

    const formatted = formatBibtex('@ARTICLE{b2024,\nTITLE={B},\n}\n@article{a2023,\nauthor={A},\n}', {
      ...DEFAULT_CONFIG,
      'bibtex-format.sort.enabled': true,
    })
    expect(formatted.indexOf('a2023')).toBeLessThan(formatted.indexOf('b2024'))
  })
})

describe('Multi-file workspace, outline & real TeX Live + Pandoc build', () => {
  it('auto-detects root from child .tex, builds PDF + HTML, runs SyncTeX, TeXcount & Cleaner', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-test-'))
    const secDir = path.join(tmp, 'sections')
    fs.mkdirSync(secDir, { recursive: true })
    const mainTex = path.join(tmp, 'main.tex')
    const introTex = path.join(secDir, 'intro.tex')

    fs.writeFileSync(mainTex, [
      '\\documentclass{article}',
      '\\title{DSH LaTeX Test}',
      '\\begin{document}',
      '\\maketitle',
      '\\input{sections/intro}',
      '\\end{document}',
      '',
    ].join('\n'))

    fs.writeFileSync(introTex, [
      '%! TeX root = ../main.tex',
      '\\section{Introduction}',
      'Hello from DeepSeek Harness LaTeX Workshop plugin with math $E = mc^2$.',
      '\\subsection{Details}',
      'Second paragraph for SyncTeX verification.',
      '',
    ].join('\n'))

    try {
      expect(parseMagicComments(introTex).root).toBe('../main.tex')

      const proj = new WorkspaceProject(tmp, () => DEFAULT_CONFIG, () => {})
      try {
        // Switching activeFile to child intro.tex must resolve rootFile to main.tex
        const snap = proj.setActiveFile(introTex)
        expect(snap.rootFile).toBe(path.resolve(mainTex))
        expect(snap.files.some(f => f.relativePath === 'sections/intro.tex' && f.includedByRoot)).toBe(true)

        const outline = buildProjectOutline(mainTex)
        expect(outline).toHaveLength(1)
        expect(outline[0]?.label).toBe('Introduction')
        expect(outline[0]?.children[0]?.label).toBe('Details')

        const env = checkEnvironmentToolchain()
        const hasPdflatex = env.find(t => t.name === 'pdflatex')?.available
        const hasPandoc = env.find(t => t.name === 'pandoc')?.available
        const hasSynctex = env.find(t => t.name === 'synctex')?.available
        const hasTexcount = env.find(t => t.name === 'texcount')?.available

        const builder = new LatexBuilder()
        if (hasPdflatex) {
          const pdfRes = await builder.build(mainTex, DEFAULT_CONFIG, {
            target: 'pdf',
            recipeName: 'pdflatex',
            workspaceDir: tmp,
          })
          expect(pdfRes.success).toBe(true)
          expect(pdfRes.pdfPath && fs.existsSync(pdfRes.pdfPath)).toBe(true)

          if (hasSynctex && pdfRes.pdfPath) {
            const fwd = synctexForward(introTex, 3, 0, pdfRes.pdfPath)
            expect(fwd?.page).toBe(1)
            if (fwd) {
              const bwd = synctexBackward(pdfRes.pdfPath, fwd.page, fwd.x, fwd.y)
              expect(bwd?.file).toContain('intro.tex')
            }
          }

          const cleaned = cleanAuxFiles(mainTex, DEFAULT_CONFIG, tmp)
          expect(cleaned.removed.length).toBeGreaterThan(0)
        }

        if (hasPandoc) {
          const htmlRes = await builder.build(mainTex, DEFAULT_CONFIG, {
            target: 'html',
            workspaceDir: tmp,
          })
          expect(htmlRes.success).toBe(true)
          expect(htmlRes.htmlPath && fs.existsSync(htmlRes.htmlPath)).toBe(true)
        }

        if (hasTexcount) {
          const wc = runWordCount(mainTex, DEFAULT_CONFIG)
          expect(wc.words).toBeGreaterThan(0)
        }
      } finally {
        proj.dispose()
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
