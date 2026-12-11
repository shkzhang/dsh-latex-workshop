/**
 * CodeMirror 6 LaTeX editor with:
 * - Adaptive DSH Light/Dark syntax highlighting & theme-adaptive selection highlight
 * - Autocomplete (\cmd, \begin, \ref, \cite, \usepackage, \input), diagnostics lint, Cmd/Ctrl+S save
 * - Cmd/Ctrl+Click SyncTeX forward jump
 * - Selection floating action bar: Quote to Composer (DSH native chip) & Add Review Annotation
 * - AI Attention Highlight (stays highlighted until clicked -> flashes 3 times -> auto fades out)
 * - Open Review Annotation line markers
 */
import { useEffect, useRef, useState } from 'react'
import { Languages, MessageSquarePlus, MessageSquareQuote, Sparkles } from 'lucide-react'
import { Compartment, EditorState, StateEffect, StateField } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { HighlightStyle, StreamLanguage, bracketMatching, foldGutter, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { lintGutter, linter, type Diagnostic as CmDiagnostic } from '@codemirror/lint'
import type { CompletionEntry, LatexAnnotation, LatexDiagnostic } from '../../shared/types.js'

export interface EditorAttentionTarget {
  id: string
  line: number
  endLine: number
  message?: string
  seq: number
}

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
  attentionHighlight?: EditorAttentionTarget | null
  annotations?: LatexAnnotation[]
  onDismissAttention?: () => void
  onChange: (next: string) => void
  onSave: () => void
  onSyncForward?: (line: number, column: number) => void
  onQuoteSelection?: (payload: { text: string; startLine: number; endLine: number }) => void
  onAddAnnotation?: (payload: { startLine: number; endLine: number; anchorText: string }) => void
  onTranslateSelection?: (payload: { text: string; startLine: number; endLine: number }) => void
}

const setAttentionEffect = StateEffect.define<{
  startLine: number
  endLine: number
  flashing: boolean
} | null>()

const setAnnotationsEffect = StateEffect.define<Array<{
  startLine: number
  endLine: number
  author: 'ai' | 'user'
}>>()

const attentionField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decos, tr) {
    let next = decos.map(tr.changes)
    for (const eff of tr.effects) {
      if (eff.is(setAttentionEffect)) {
        if (!eff.value) {
          next = Decoration.none
        } else {
          const { startLine, endLine, flashing } = eff.value
          const fromL = Math.max(1, Math.min(tr.state.doc.lines, startLine))
          const toL = Math.max(fromL, Math.min(tr.state.doc.lines, endLine))
          const cls = flashing ? 'cm-dsh-attention-line cm-dsh-attention-flash' : 'cm-dsh-attention-line'
          const ranges = []
          for (let ln = fromL; ln <= toL; ln++) {
            const line = tr.state.doc.line(ln)
            ranges.push(Decoration.line({ attributes: { class: cls } }).range(line.from))
          }
          next = Decoration.set(ranges, true)
        }
      }
    }
    return next
  },
  provide: f => EditorView.decorations.from(f),
})

const annotationsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decos, tr) {
    let next = decos.map(tr.changes)
    for (const eff of tr.effects) {
      if (eff.is(setAnnotationsEffect)) {
        const lineClasses = new Map<number, 'ai' | 'user'>()
        for (const item of eff.value) {
          const fromL = Math.max(1, Math.min(tr.state.doc.lines, item.startLine))
          const toL = Math.max(fromL, Math.min(tr.state.doc.lines, item.endLine))
          for (let ln = fromL; ln <= toL; ln++) {
            if (!lineClasses.has(ln) || item.author === 'ai') {
              lineClasses.set(ln, item.author)
            }
          }
        }
        const sorted = [...lineClasses.entries()].sort((a, b) => a[0] - b[0])
        const ranges = sorted.map(([ln, author]) => {
          const line = tr.state.doc.line(ln)
          const cls = author === 'ai' ? 'cm-dsh-note-line cm-dsh-note-ai' : 'cm-dsh-note-line cm-dsh-note-user'
          return Decoration.line({ attributes: { class: cls } }).range(line.from)
        })
        next = Decoration.set(ranges, true)
      }
    }
    return next
  },
  provide: f => EditorView.decorations.from(f),
})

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
  attentionHighlight,
  annotations,
  onDismissAttention,
  onChange,
  onSave,
  onSyncForward,
  onQuoteSelection,
  onAddAnnotation,
  onTranslateSelection,
}: LatexCodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  const onSyncRef = useRef(onSyncForward)
  const onQuoteRef = useRef(onQuoteSelection)
  const onAnnotateRef = useRef(onAddAnnotation)
  const onTranslateRef = useRef(onTranslateSelection)
  const onDismissAttentionRef = useRef(onDismissAttention)
  const attentionRef = useRef(attentionHighlight)
  const flashingRef = useRef(false)
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const diagnosticsRef = useRef(diagnostics)
  const completionsRef = useRef(completions)
  const wrapCompartment = useRef(new Compartment())
  const themeCompartment = useRef(new Compartment())
  const applyingExternal = useRef(false)
  const [flashingBanner, setFlashingBanner] = useState(false)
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
  onAnnotateRef.current = onAddAnnotation
  onTranslateRef.current = onTranslateSelection
  onDismissAttentionRef.current = onDismissAttention
  attentionRef.current = attentionHighlight
  diagnosticsRef.current = diagnostics
  completionsRef.current = completions

  const triggerAttentionFlashAndDismiss = (): void => {
    const target = attentionRef.current
    const view = viewRef.current
    if (!target || !view || flashingRef.current) return
    flashingRef.current = true
    setFlashingBanner(true)
    view.dispatch({
      effects: setAttentionEffect.of({
        startLine: target.line,
        endLine: target.endLine,
        flashing: true,
      }),
    })
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
    flashTimerRef.current = setTimeout(() => {
      flashingRef.current = false
      setFlashingBanner(false)
      viewRef.current?.dispatch({ effects: setAttentionEffect.of(null) })
      onDismissAttentionRef.current?.()
    }, 1080)
  }

  useEffect(() => {
    const container = hostRef.current
    if (!container) return

    const completionSource = (context: CompletionContext): CompletionResult | null => {
      const comps = completionsRef.current
      const before = context.state.sliceDoc(Math.max(0, context.pos - 80), context.pos)

      const citeMatch = /\\(?:[a-z]*cite[a-z]*)\{([^}]*)$/.exec(before)
      if (citeMatch) {
        const part = citeMatch[1].split(',').pop() ?? ''
        return {
          from: context.pos - part.length,
          options: comps.citations.map(c => ({
            label: c.label,
            detail: c.detail,
            info: c.documentation,
            type: 'variable',
          })),
        }
      }

      const refMatch = /\\(?:eq|page|auto|c|C)?ref\{([^}]*)$/.exec(before)
      if (refMatch) {
        return {
          from: context.pos - refMatch[1].length,
          options: comps.references.map(r => ({
            label: r.label,
            detail: r.detail,
            type: 'constant',
          })),
        }
      }

      const envMatch = /\\(?:begin|end)\{([^}]*)$/.exec(before)
      if (envMatch) {
        return {
          from: context.pos - envMatch[1].length,
          options: comps.environments.map(e => ({
            label: e.label,
            detail: e.detail,
            type: 'keyword',
          })),
        }
      }

      const pkgMatch = /\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{([^}]*)$/.exec(before)
      if (pkgMatch) {
        const part = pkgMatch[1].split(',').pop() ?? ''
        return {
          from: context.pos - part.length,
          options: comps.packages.map(p => ({
            label: p.label,
            detail: p.detail,
            type: 'namespace',
          })),
        }
      }

      const fileMatch = /\\(?:input|include|subfile|includegraphics(?:\[[^\]]*\])?)\{([^}]*)$/.exec(before)
      if (fileMatch) {
        return {
          from: context.pos - fileMatch[1].length,
          options: comps.files.map(f => ({
            label: f.label,
            detail: f.detail,
            type: 'text',
          })),
        }
      }

      const cmdMatch = /\\([a-zA-Z@]*)$/.exec(before)
      if (cmdMatch && (cmdMatch[1].length >= 1 || context.explicit)) {
        return {
          from: context.pos - cmdMatch[1].length - 1,
          options: comps.commands.map(c => ({
            label: c.label,
            detail: c.detail,
            type: 'function',
          })),
        }
      }

      return null
    }

    const lintSource = linter(view => {
      const items: CmDiagnostic[] = []
      const doc = view.state.doc
      for (const diag of diagnosticsRef.current) {
        if (diag.file && diag.file !== filePath && !filePath.endsWith(diag.file)) continue
        const lineNum = Math.max(1, Math.min(doc.lines, diag.line || 1))
        const line = doc.line(lineNum)
        items.push({
          from: line.from,
          to: Math.max(line.from, line.to),
          severity: diag.severity === 'error' ? 'error' : diag.severity === 'warning' ? 'warning' : 'info',
          message: `[${diag.source}] ${diag.message}`,
        })
      }
      return items
    })

    const state = EditorState.create({
      doc: content,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        foldGutter(),
        drawSelection(),
        bracketMatching(),
        highlightSelectionMatches(),
        latexStreamLanguage,
        syntaxHighlighting(adaptiveLatexHighlight),
        autocompletion({ override: [completionSource] }),
        lintGutter(),
        lintSource,
        attentionField,
        annotationsField,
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
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
        ]),
        EditorView.domEventHandlers({
          click: (event, view) => {
            // Clicking inside an active AI attention highlight triggers 3-pulse flash & auto-dismiss!
            const target = attentionRef.current
            if (target && !flashingRef.current) {
              const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
              if (pos !== null) {
                const clickedLine = view.state.doc.lineAt(pos).number
                if (clickedLine >= target.line && clickedLine <= target.endLine) {
                  triggerAttentionFlashAndDismiss()
                }
              }
            }

            if ((event.metaKey || event.ctrlKey) && onSyncRef.current) {
              const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
              if (pos !== null) {
                const line = view.state.doc.lineAt(pos)
                onSyncRef.current(line.number, pos - line.from)
                return true
              }
            }
            return false
          },
        }),
        EditorView.updateListener.of(update => {
          if (update.docChanged && !applyingExternal.current) {
            onChangeRef.current(update.state.doc.toString())
          }
          if (update.selectionSet || update.docChanged || update.viewportChanged) {
            const sel = update.state.selection.main
            if (sel.empty || (!onQuoteRef.current && !onAnnotateRef.current && !onTranslateRef.current)) {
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
            const top = Math.max(8, Math.min(wrapRect.height - 40, coords.bottom - wrapRect.top + 6))
            const left = Math.max(8, Math.min(wrapRect.width - 270, coords.left - wrapRect.left))
            setSelectionPopup({ top, left, text, startLine, endLine })
          }
        }),
      ],
    })

    const view = new EditorView({ state, parent: container })
    viewRef.current = view

    return () => {
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
      flashingRef.current = false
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

  // Apply or clear AI attention highlight decoration
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current)
      flashTimerRef.current = null
    }
    flashingRef.current = false
    setFlashingBanner(false)
    if (!attentionHighlight) {
      view.dispatch({ effects: setAttentionEffect.of(null) })
      return
    }
    const lineNum = Math.max(1, Math.min(view.state.doc.lines, attentionHighlight.line))
    const lineObj = view.state.doc.line(lineNum)
    view.dispatch({
      effects: [
        setAttentionEffect.of({
          startLine: attentionHighlight.line,
          endLine: attentionHighlight.endLine,
          flashing: false,
        }),
        EditorView.scrollIntoView(lineObj.from, { y: 'center' }),
      ],
    })
  }, [attentionHighlight?.seq, attentionHighlight?.id, filePath])

  // Apply open review annotation line markers
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const openNotes = (annotations ?? []).filter(a => a.status === 'open')
    view.dispatch({
      effects: setAnnotationsEffect.of(
        openNotes.map(a => ({ startLine: a.line, endLine: a.endLine, author: a.author })),
      ),
    })
  }, [annotations, filePath, content])

  return (
    <div ref={hostRef} className="dsh-lw-editor-wrap" style={{ position: 'relative' }}>
      {attentionHighlight ? (
        <button
          type="button"
          className={`dsh-lw-attention-banner ${flashingBanner ? 'flashing' : ''}`}
          onClick={triggerAttentionFlashAndDismiss}
          title="点击高亮位置或此处确认查看（闪烁 3 次后自动消隐）"
        >
          <Sparkles size={13} />
          <span className="dsh-lw-attention-msg">
            L{attentionHighlight.line}{attentionHighlight.endLine > attentionHighlight.line ? `-L${attentionHighlight.endLine}` : ''}
            {attentionHighlight.message ? ` · ${attentionHighlight.message}` : ' · AI 提醒查看此处'}
          </span>
          <span className="dsh-lw-attention-hint">点击确认</span>
        </button>
      ) : null}

      {selectionPopup && (onQuoteSelection || onAddAnnotation || onTranslateSelection) ? (
        <div
          className="dsh-lw-quote-bar"
          style={{ top: selectionPopup.top, left: selectionPopup.left }}
        >
          {onQuoteSelection ? (
            <button
              type="button"
              className="dsh-lw-quote-bar-btn"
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
          {onQuoteSelection && onAddAnnotation ? <span className="dsh-lw-quote-bar-sep" /> : null}
          {onAddAnnotation ? (
            <button
              type="button"
              className="dsh-lw-quote-bar-btn"
              onMouseDown={ev => {
                ev.preventDefault()
                onAddAnnotation({
                  startLine: selectionPopup.startLine,
                  endLine: selectionPopup.endLine,
                  anchorText: selectionPopup.text,
                })
                setSelectionPopup(null)
              }}
            >
              <MessageSquarePlus size={13} />
              <span>添加备注</span>
            </button>
          ) : null}
          {(onQuoteSelection || onAddAnnotation) && onTranslateSelection ? <span className="dsh-lw-quote-bar-sep" /> : null}
          {onTranslateSelection ? (
            <button
              type="button"
              className="dsh-lw-quote-bar-btn"
              onMouseDown={ev => {
                ev.preventDefault()
                onTranslateSelection({
                  text: selectionPopup.text,
                  startLine: selectionPopup.startLine,
                  endLine: selectionPopup.endLine,
                })
                setSelectionPopup(null)
              }}
            >
              <Languages size={13} />
              <span>翻译</span>
            </button>
          ) : null}
        </div>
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
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
      backgroundColor: 'var(--lw-selection-bg)',
    },
    '.cm-selectionBackground, ::selection': {
      backgroundColor: 'var(--lw-selection-bg-unfocused)',
    },
    '.cm-tooltip': {
      backgroundColor: 'var(--lw-bg-layer1)',
      border: '0.5px solid var(--lw-border-strong)',
      color: 'var(--lw-fg)',
      borderRadius: '8px',
    },
  })
}
