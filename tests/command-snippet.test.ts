import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { EditorState, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { insertCompletionText } from '@codemirror/autocomplete'
import { CompletionCatalog } from '../src/engine/completion/catalog.js'
import { applyCommandSnippet, commandFields, dismissArguments, moveArgument, optionalArguments } from '../src/client/editor/command-snippet.js'

const commands = new CompletionCatalog(fileURLToPath(new URL('../assets/data', import.meta.url))).getStaticCatalog().commands

function editor(label: string) {
  const template = commands.find(c => c.label === label)!.insertText
  let state = EditorState.create({ doc: '  \\cmd tail', extensions: [commandFields, optionalArguments] })
  // This adapter uses real CodeMirror transactions without mounting a DOM or starting a picker.
  const view = {
    get state() { return state },
    dispatch(spec: TransactionSpec) { state = state.update(spec).state },
  } as EditorView
  applyCommandSnippet(view, template, 2, 6, false)
  return {
    doc: () => state.doc.toString(),
    selection: () => state.sliceDoc(state.selection.main.from, state.selection.main.to),
    caret: () => state.selection.main.head,
    fields: () => state.field(commandFields),
    tab: () => moveArgument(view, 1),
    back: () => moveArgument(view, -1),
    escape: () => dismissArguments(view),
    type(text: string) {
      view.dispatch({ ...state.replaceSelection(text), userEvent: text ? 'input.type' : 'delete.backward' })
    },
    pick(text: string, prefix = '') {
      const pos = state.selection.main.head
      view.dispatch(insertCompletionText(state, text, pos - prefix.length, pos))
    },
    dispatch: view.dispatch,
  }
}

describe('LaTeX command arguments', () => {
  it('keeps hints out of the saved document and replaces a typed path prefix', () => {
    const e = editor('\\includegraphics[]{}')
    expect(e.doc()).toBe('  \\includegraphics{} tail')
    expect(e.fields()?.slots.map(s => s.hint)).toEqual(['options', 'name'])
    e.type('figures/')
    e.pick('figures/cancellation.pdf', 'figures/')
    expect(e.doc()).toBe('  \\includegraphics{figures/cancellation.pdf} tail')
    e.tab()
    expect(e.caret()).toBe('  \\includegraphics'.length)
    e.tab()
    expect(e.caret()).toBe(e.doc().indexOf(' tail'))
    expect(e.fields()).toBeNull()
  })

  it('creates brackets on input, tracks offsets in reverse order and removes cleared options', () => {
    const e = editor('\\includegraphics[]{}')
    e.pick('figures/name.pdf')
    e.tab()
    e.type('width=')
    e.type('\\linewidth')
    expect(e.doc()).toBe('  \\includegraphics[width=\\linewidth]{figures/name.pdf} tail')
    e.back()
    expect(e.selection()).toBe('figures/name.pdf')
    e.type('other.pdf')
    e.tab()
    expect(e.selection()).toBe('width=\\linewidth')
    e.type('')
    expect(e.doc()).toBe('  \\includegraphics{other.pdf} tail')
    e.type('scale=0.5')
    e.escape()
    expect(e.doc()).toBe('  \\includegraphics[scale=0.5]{other.pdf} tail')
    expect(e.tab()).toBe(false)
  })

  it('keeps adjacent optional arguments independent at the same document offset', () => {
    const e = editor('\\cite[][]{}')
    e.pick('paper')
    e.tab()
    e.tab()
    e.type('p. 2')
    expect(e.doc()).toBe('  \\cite[p. 2]{paper} tail')
    e.back()
    e.type('see')
    expect(e.doc()).toBe('  \\cite[see][p. 2]{paper} tail')
    e.tab()
    expect(e.selection()).toBe('p. 2')
  })

  it.each([
    ['\\usepackage[]{}', 'graphicx', '\\usepackage{graphicx}'],
    ['\\section[]{}', 'Introduction', '\\section{Introduction}'],
    ['\\cite[]{}', 'keylist', '\\cite{keylist}'],
    ['\\includegraphics*[]{}', 'name.pdf', '\\includegraphics*{name.pdf}'],
    ['\\includegraphics{}', 'actual.pdf', '\\includegraphics{actual.pdf}'],
  ])('dismisses empty hints without deleting real values in %s', (label, value, expected) => {
    const e = editor(label)
    e.pick(value)
    expect(e.escape()).toBe(true)
    expect(e.doc()).toBe(`  ${expected} tail`)
    expect(e.fields()).toBeNull()
  })

  it('leaves the matching end to the environment picker without inserting a second template', () => {
    const e = editor('\\beginend')
    expect(e.doc()).toBe('  \\begin{} tail')
    expect(e.caret()).toBe('  \\begin{'.length)
    const from = e.caret()
    e.dispatch({ changes: { from, to: from + 1, insert: 'figure}\n    \n  \\end{figure}' } })
    expect(e.doc()).toBe('  \\begin{figure}\n    \n  \\end{figure} tail')
    expect(e.fields()).toBeNull()
  })

  it('navigates unnamed fraction arguments and exits on a cursor move', () => {
    const e = editor('\\frac{}{}')
    e.type('x')
    e.tab()
    e.type('2')
    expect(e.doc()).toBe('  \\frac{x}{2} tail')
    e.dispatch({ selection: { anchor: 0 } })
    expect(e.tab()).toBe(false)
  })

  it('does not retain a virtual argument after undo or an external edit', () => {
    for (const userEvent of ['undo', 'input']) {
      const e = editor('\\includegraphics[]{}')
      e.dispatch({ changes: { from: 0, to: e.doc().length, insert: 'Other file' }, userEvent })
      expect(e.fields()).toBeNull()
      expect(e.doc()).toBe('Other file')
    }
  })
})
