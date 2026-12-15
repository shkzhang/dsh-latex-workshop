import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '../src/shared/defaults.js'
import { resolvePreviewTheme } from '../src/client/api.js'
import { shouldAutoTriggerAiCompletion } from '../src/client/editor/LatexCodeEditor.js'
import {
  applyReplaceAllToContent,
  applyReplaceSingleToContent,
} from '../src/client/workbench/ProjectSearchPanel.js'
import { LATEX_WORKSHOP_CSS } from '../src/client/styles.js'
import { buildPdfViewerBridgeScript } from '../src/host/preview-server.js'

describe('Auto preview theme, unified search-replace, AI trigger heuristics & seam UI', () => {
  it('defaults PDF and HTML preview themes to auto and resolves dynamically against host dark mode', () => {
    expect(DEFAULT_CONFIG['view.pdf.theme']).toBe('auto')
    expect(DEFAULT_CONFIG['html.theme']).toBe('auto')

    expect(resolvePreviewTheme('auto', true)).toBe('dark')
    expect(resolvePreviewTheme('auto', false)).toBe('normal')
    expect(resolvePreviewTheme('sepia', true)).toBe('sepia')
    expect(resolvePreviewTheme('normal', true)).toBe('normal')
    expect(resolvePreviewTheme('dark', false)).toBe('dark')

    const bridge = buildPdfViewerBridgeScript()
    expect(bridge).toContain('resolveEffectiveTheme')
    expect(bridge).toContain("t === 'auto'")
  })

  it('replaces single occurrences and all occurrences across plain, whole-word, and regex modes', () => {
    const sample = [
      '\\section{Intro}',
      'We evaluate foo and foobar with Foo.',
      'Another foo here.',
    ].join('\n')

    const wholeRes = applyReplaceAllToContent(sample, {
      query: 'foo',
      replacement: 'bar',
      caseSensitive: false,
      regex: false,
      wholeWord: true,
    })
    expect(wholeRes.count).toBe(3)
    expect(wholeRes.nextContent).toContain('We evaluate bar and foobar with bar.')
    expect(wholeRes.nextContent).toContain('Another bar here.')

    const singleRes = applyReplaceSingleToContent(
      sample,
      { line: 2, column: 12, matchLength: 3 },
      {
        query: 'foo',
        replacement: 'baz',
        caseSensitive: true,
        regex: false,
        wholeWord: false,
      },
    )
    expect(singleRes.replaced).toBe(true)
    expect(singleRes.nextContent.split('\n')[1]).toBe('We evaluate baz and foobar with Foo.')
    expect(singleRes.nextContent.split('\n')[2]).toBe('Another foo here.')

    const regexRes = applyReplaceAllToContent('Fig. 1 and Fig. 2', {
      query: 'Fig\\.\\s*(\\d+)',
      replacement: 'Figure $1',
      caseSensitive: true,
      regex: true,
      wholeWord: false,
    })
    expect(regexRes.count).toBe(2)
    expect(regexRes.nextContent).toBe('Figure 1 and Figure 2')
  })

  it('blocks AI completion auto-trigger on delete/undo/mid-word/latex-command and allows natural forward typing', () => {
    // Reject deletion / backspace / undo
    expect(
      shouldAutoTriggerAiCompletion({
        isDeleteOrUndo: true,
        insertedLength: 0,
        deletedLength: 1,
        prefix: 'Active perception enables robots to ',
        beforeOnLine: 'Active perception enables robots to ',
        afterOnLine: '',
      }),
    ).toBe(false)

    expect(
      shouldAutoTriggerAiCompletion({
        insertedLength: 0,
        deletedLength: 4,
        prefix: 'Active perception enables robots',
        beforeOnLine: 'Active perception enables robots',
        afterOnLine: '',
      }),
    ).toBe(false)

    // Allow typing new words like "Howev" even right before existing text on the same line
    expect(
      shouldAutoTriggerAiCompletion({
        insertedLength: 1,
        deletedLength: 0,
        prefix: 'We study active perception. Howev',
        beforeOnLine: 'Howev',
        afterOnLine: 'Demonstrations are a natural source.',
      }),
    ).toBe(true)

    // Reject large pastes
    expect(
      shouldAutoTriggerAiCompletion({
        insertedLength: 200,
        deletedLength: 0,
        prefix: 'We study active perception. ',
        beforeOnLine: 'We study active perception. ',
        afterOnLine: '',
      }),
    ).toBe(false)

    // Reject while typing LaTeX commands or \ref{...}
    expect(
      shouldAutoTriggerAiCompletion({
        insertedLength: 1,
        deletedLength: 0,
        prefix: 'As shown in \\ref{fig:',
        beforeOnLine: 'As shown in \\ref{fig:',
        afterOnLine: '}',
      }),
    ).toBe(false)

    // Allow forward typing at end of line or before closing punctuation/whitespace
    expect(
      shouldAutoTriggerAiCompletion({
        insertedLength: 1,
        deletedLength: 0,
        prefix: 'Active perception enables robots to ',
        beforeOnLine: 'Active perception enables robots to ',
        afterOnLine: '',
      }),
    ).toBe(true)

    expect(
      shouldAutoTriggerAiCompletion({
        insertedLength: 1,
        deletedLength: 0,
        prefix: 'In our experiments, we observe that ',
        beforeOnLine: 'In our experiments, we observe that ',
        afterOnLine: ' }',
      }),
    ).toBe(true)
  })

  it('includes DSH-themed CodeMirror search panel, cursor-anchored AI pill, stats cards, and Overleaf seam CSS', () => {
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-editor-wrap .cm-search')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-ai-ghost-pill.anchored')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-rail-seam-btn')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-stat-card')
    expect(LATEX_WORKSHOP_CSS).not.toContain('--lw-bg-elevated')
    // Official DSH themes define `--dsw-alias-brand-text` equal to `--dsw-alias-brand-primary`
    // (causing black-on-black in light mode and white-on-white in dark mode); foreground text on
    // primary buttons must use `--dsw-alias-label-primary-foreground`.
    expect(LATEX_WORKSHOP_CSS).toContain('--lw-accent-text: var(--dsw-alias-label-primary-foreground, #ffffff);')
    expect(LATEX_WORKSHOP_CSS).not.toContain('--dsw-alias-brand-text')
  })
})
