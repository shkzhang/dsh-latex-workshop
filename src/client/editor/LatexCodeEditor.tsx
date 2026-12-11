/**
 * CodeMirror 6 LaTeX editor with adaptive DSH Light/Dark syntax highlighting,
 * autocomplete (\cmd, \begin, \ref, \cite, \usepackage, \input), diagnostics lint,
 * Cmd/Ctrl+S save, and Cmd/Ctrl+Click SyncTeX forward jump.
 */
import { useEffect, useRef, useState } from 'react'
import { MessageSquareQuote } from 'lucide-react'
import { EditorState, Compartment } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search'
import { StreamLanguage, HighlightStyle, syntaxHighlighting, bracketMatching, foldGutter } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { linter, lintGutter, type Diagnostic as CmDiagnostic } from '@codemirror/lint'
import type { CompletionEntry, LatexDiagnostic } from '../../shared/types.js'

export interface LatexCodeEditorProps {
  filePath: string
  content: string
  fontSize?: number
  wordWrap?: boolean
  diagnostics: LatexDiagnostic[]
  completions: {
    commands: CompletionEntry[]
    environments: CompletionEntry[]
    packages: CompletionEntry[]
    references: CompletionEntry[]
    citations: CompletionEntry[]
    files: CompletionEntry[]
  }
  jumpTo?: { line: number; column: number; seq: number } | null
  insertSnippet?: { text: string; seq: number } | null
  onChange: (next: string) => void
  onSave: () => void
  onSyncForward?: (line: number, column: number) => void
  onQuoteSelection?: (payload: { text: string; startLine: number; endLine: number }) => void
}

const latexStreamLanguage = StreamLanguage.define<{ inMath: boolean }>({
  startState: () => ({ inMath: false }),
  token(stream, state) {
    if (stream.match(/^%.*/)) return 'comment'
    if (stream.match(/^\$\$/)) {
      state.inMath = !state.inMath
      return 'string'
    }
    if (stream.match(/^\$/)) {
      state.inMath = !state.inMath
      return 'string'
    }
    if (stream.match(/^\\(?:section|subsection|subsubsection|chapter|part|title|author)\*?\b/)) {
      return 'heading'
    }
    if (stream.match(/^\\(?:begin|end)\b/)) {
      return 'keyword'
    }
    if (stream.match(/^\\(?:usepackage|documentclass|input|include|subfile|bibliography|addbibresource|cite[a-z]*|ref|eqref|autoref|cref|label)\b/)) {
      return 'atom'
    }
    if (stream.match(/^\\[a-zA-Z@]+\*?/)) {
      return 'tagName'
    }
    if (stream.match(/^\\./)) {
      return 'escape'
    }
    if (stream.match(/^[{}[\]]/)) {
      return 'bracket'
    }
    if (stream.match(/^[&~^_]/)) {
      return 'operator'
    }
    stream.next()
    return state.inMath ? 'number' : null
  },
})

const adaptiveLatexHighlight = HighlightStyle.define([
  { tag: tags.comment, class: 'cm-tex-comment' },
  { tag: tags.heading, class: 'cm-tex-heading' },
  { tag: tags.keyword, class: 'cm-tex-keyword' },
  { tag: tags.atom, class: 'cm-tex-atom' },
  { tag: tags.tagName, class: 'cm-tex-tag' },
  { tag: [tags.string, tags.number], class: 'cm-tex-math' },
  { tag: [tags.bracket, tags.operator, tags.escape], class: 'cm-tex-bracket' },
])

export function LatexCodeEditor({
  filePath,
  content,
  fontSize = 13,
  wordWrap = true,
  diagnostics,
  completions,
  jumpTo,
  insertSnippet,
  onChange,
  onSave,
  onSyncForward,
  onQuoteSelection,
}: LatexCodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  const onSyncRef = useRef(onSyncForward)
  const onQuoteRef = useRef(onQuoteSelection)
  const diagnosticsRef = useRef(diagnostics)
  const completionsRef = useRef(completions)
  const wrapCompartment = useRef(new Compartment())
  const themeCompartment = useRef(new Compartment())
  const applyingExternal = useRef(false)
  const [selectionPopup, setSelectionPopup] = useState<{
    top: number
    left: number
    text: string
    startLine: number
    endLine: number
  } | null>(null)

  onChangeRef.current = onChange
  onSaveRef.current = onSave
  onSyncRef.current = onSyncForward
  onQuoteRef.current = onQuoteSelection
  diagnosticsRef.current = diagnostics
  completionsRef.current = completions

  useEffect(() => {
    const container = hostRef.current
    if (!container) return

    const completionSource = (ctx: CompletionContext): CompletionResult | null => {
      const line = ctx.state.doc.lineAt(ctx.pos)
      const before = line.text.slice(0, ctx.pos - line.from)
      const cat = completionsRef.current

      const refMatch = /\\(?:[a-zA-Z]*ref)\{([^}]*)$/.exec(before)
      if (refMatch) {
        return {
          from: ctx.pos - refMatch[1]!.length,
          options: cat.references.map(e => ({ label: e.label, detail: e.detail, type: 'variable' })),
        }
      }
      const citeMatch = /\\(?:[a-zA-Z]*cite[a-zA-Z]*)\{(?:[^},]*,)*\s*([^},]*)$/.exec(before)
      if (citeMatch) {
        return {
          from: ctx.pos - citeMatch[1]!.length,
          options: cat.citations.map(e => ({ label: e.label, detail: e.detail, info: e.documentation, type: 'constant' })),
        }
      }
      const envMatch = /\\begin\{([^}]*)$/.exec(before)
      if (envMatch) {
        return {
          from: ctx.pos - envMatch[1]!.length,
          options: cat.environments.map(e => ({ label: e.label, detail: e.detail, type: 'class' })),
        }
      }
      const pkgMatch = /\\usepackage(?:\[[^\]]*\])?\{(?:[^},]*,)*\s*([^},]*)$/.exec(before)
      if (pkgMatch) {
        return {
          from: ctx.pos - pkgMatch[1]!.length,
          options: cat.packages.map(e => ({ label: e.label, detail: e.detail, type: 'namespace' })),
        }
      }
      const inpMatch = /\\(?:input|include|subfile)\{([^}]*)$/.exec(before)
      if (inpMatch) {
        return {
          from: ctx.pos - inpMatch[1]!.length,
          options: cat.files.map(e => ({ label: e.label, apply: e.insertText, detail: e.detail, type: 'text' })),
        }
      }
      const cmdMatch = /\\[a-zA-Z@]*$/.exec(before)
      if (cmdMatch && (cmdMatch[0].length >= 2 || ctx.explicit)) {
        return {
          from: ctx.pos - cmdMatch[0].length,
          options: cat.commands.slice(0, 400).map(e => ({
            label: e.label,
            apply: e.insertText,
            detail: e.detail,
            info: e.documentation,
            type: 'function',
          })),
        }
      }
      return null
    }

    const diagLinter = linter(view => {
      const list = diagnosticsRef.current
      const cmList: CmDiagnostic[] = []
      for (const d of list) {
        const lineNum = Math.max(1, Math.min(view.state.doc.lines, d.line))
        const lineObj = view.state.doc.line(lineNum)
        cmList.push({
          from: lineObj.from,
          to: lineObj.to,
          severity: d.severity === 'error' ? 'error' : d.severity === 'warning' ? 'warning' : 'info',
          source: d.source,
          message: d.message,
        })
      }
      return cmList
    }, { delay: 300 })

    const state = EditorState.create({
      doc: content,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        foldGutter(),
        bracketMatching(),
        highlightSelectionMatches(),
        latexStreamLanguage,
        syntaxHighlighting(adaptiveLatexHighlight),
        autocompletion({ override: [completionSource] }),
        lintGutter(),
        diagLinter,
        wrapCompartment.current.of(wordWrap ? EditorView.lineWrapping : []),
        themeCompartment.current.of(buildEditorTheme(fontSize)),
        keymap.of([
          {
            key: 'Mod-s',
            run: () => {
              onSaveRef.current()
              return true
            },
          },
          {
            key: 'Mod-Alt-j',
            run: view => {
              const pos = view.state.selection.main.head
              const line = view.state.doc.lineAt(pos)
              onSyncRef.current?.(line.number, pos - line.from)
              return true
            },
          },
          {
            key: 'Mod-Shift-l',
            run: view => {
              const sel = view.state.selection.main
              if (sel.empty || !onQuoteRef.current) return false
              const text = view.state.sliceDoc(sel.from, sel.to).trim()
              if (!text) return false
              const startLine = view.state.doc.lineAt(sel.from).number
              const endLine = view.state.doc.lineAt(sel.to).number
              onQuoteRef.current({ text, startLine, endLine })
              setSelectionPopup(null)
              return true
            },
          },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
        ]),
        EditorView.domEventHandlers({
          click: (ev, view) => {
            if (ev.metaKey || ev.ctrlKey) {
              const pos = view.posAtCoords({ x: ev.clientX, y: ev.clientY })
              if (pos !== null) {
                const line = view.state.doc.lineAt(pos)
                onSyncRef.current?.(line.number, pos - line.from)
              }
            }
            return false
          },
        }),
        EditorView.updateListener.of(update => {
          if (update.docChanged && !applyingExternal.current) {
            onChangeRef.current(update.state.doc.toString())
          }
          if (update.selectionSet || update.viewportChanged) {
            const sel = update.state.selection.main
            if (sel.empty || !onQuoteRef.current) {
              setSelectionPopup(null)
              return
            }
            const text = update.state.sliceDoc(sel.from, sel.to).trim()
            if (text.length < 2) {
              setSelectionPopup(null)
              return
            }
            const coords = update.view.coordsAtPos(sel.to) ?? update.view.coordsAtPos(sel.from)
            const wrapRect = container.getBoundingClientRect()
            if (!coords) {
              setSelectionPopup(null)
              return
            }
            const startLine = update.state.doc.lineAt(sel.from).number
            const endLine = update.state.doc.lineAt(sel.to).number
            const top = Math.max(8, Math.min(wrapRect.height - 36, coords.bottom - wrapRect.top + 6))
            const left = Math.max(8, Math.min(wrapRect.width - 128, coords.left - wrapRect.left))
            setSelectionPopup({ top, left, text, startLine, endLine })
          }
        }),
      ],
    })

    const view = new EditorView({ state, parent: container })
    viewRef.current = view

    return () => {
      view.destroy()
      viewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const cur = view.state.doc.toString()
    if (cur === content) return
    applyingExternal.current = true
    try {
      view.dispatch({ changes: { from: 0, to: cur.length, insert: content } })
    } finally {
      applyingExternal.current = false
    }
  }, [content])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: [
        wrapCompartment.current.reconfigure(wordWrap ? EditorView.lineWrapping : []),
        themeCompartment.current.reconfigure(buildEditorTheme(fontSize)),
      ],
    })
  }, [fontSize, wordWrap])

  useEffect(() => {
    const view = viewRef.current
    if (!view || !jumpTo) return
    const lineNum = Math.max(1, Math.min(view.state.doc.lines, jumpTo.line))
    const lineObj = view.state.doc.line(lineNum)
    const pos = Math.min(lineObj.to, lineObj.from + Math.max(0, jumpTo.column))
    view.dispatch({
      selection: { anchor: pos },
      effects: EditorView.scrollIntoView(pos, { y: 'center' }),
    })
    view.focus()
  }, [jumpTo?.seq])

  useEffect(() => {
    const view = viewRef.current
    if (!view || !insertSnippet) return
    const sel = view.state.selection.main
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: insertSnippet.text },
      selection: { anchor: sel.from + insertSnippet.text.length },
    })
    view.focus()
  }, [insertSnippet?.seq])

  return (
    <div ref={hostRef} className="dsh-lw-editor-wrap" style={{ position: 'relative' }}>
      {selectionPopup && onQuoteSelection ? (
        <button
          type="button"
          className="dsh-lw-quote-pill"
          style={{ top: selectionPopup.top, left: selectionPopup.left }}
          onMouseDown={ev => {
            ev.preventDefault()
            onQuoteSelection({
              text: selectionPopup.text,
              startLine: selectionPopup.startLine,
              endLine: selectionPopup.endLine,
            })
            setSelectionPopup(null)
          }}
        >
          <MessageSquareQuote size={13} />
          <span>引用到对话</span>
        </button>
      ) : null}
    </div>
  )
}

function buildEditorTheme(fontSize: number) {
  return EditorView.theme({
    '&': {
      height: '100%',
      fontSize: `${fontSize}px`,
      backgroundColor: 'var(--lw-bg)',
      color: 'var(--lw-fg)',
    },
    '.cm-content': {
      caretColor: 'var(--lw-accent)',
      padding: '8px 0',
    },
    '.cm-gutters': {
      backgroundColor: 'var(--lw-bg)',
      color: 'var(--lw-fg-tertiary)',
      borderRight: '0.5px solid var(--lw-border)',
    },
    '.cm-activeLine': {
      backgroundColor: 'var(--lw-hover)',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'var(--lw-hover)',
      color: 'var(--lw-fg)',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: 'var(--lw-accent)',
    },
    '.cm-selectionBackground, ::selection': {
      backgroundColor: 'var(--lw-accent-soft)',
    },
    '.cm-tooltip': {
      backgroundColor: 'var(--lw-bg-layer1)',
      border: '0.5px solid var(--lw-border-strong)',
      color: 'var(--lw-fg)',
      borderRadius: '8px',
    },
  })
}
