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
import {
  Bot,
  CheckSquare,
  Clipboard,
  Copy,
  Crosshair,
  Languages,
  MessageSquarePlus,
  MessageSquareQuote,
  Scissors,
  Sparkles,
  User,
  Wand2,
} from 'lucide-react'
import { Compartment, EditorState, Prec, StateEffect, StateField } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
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
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionStatus,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from '@codemirror/lint'
import type { CompletionEntry, LatexAnnotation, LatexDiagnostic } from '../../shared/types.js'
import { latexApi } from '../api.js'
import type { PluginLang } from '../i18n.js'
import { ContextMenu, type ContextMenuEntry } from '../workbench/ContextMenu.js'

export interface EditorAttentionTarget {
  id: string
  line: number
  endLine: number
  message?: string
  seq: number
}

export interface LatexCodeEditorProps {
  workspace?: string
  filePath: string
  content: string
  lang?: PluginLang
  fontSize?: number
  wordWrap?: boolean
  syncKeybinding?: 'ctrl-click' | 'double-click'
  aiCompletionEnabled?: boolean
  aiCompletionDebounceMs?: number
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
  onFocusAnnotation?: (annotationIds: string[]) => void
  onChange: (next: string) => void
  onSave: () => void
  onBlur?: () => void
  onFormat?: () => void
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

const setGhostTextEffect = StateEffect.define<{
  pos: number
  text: string
} | null>()

class GhostTextWidget extends WidgetType {
  constructor(private readonly text: string) {
    super()
  }
  override eq(other: GhostTextWidget): boolean {
    return other.text === this.text
  }
  override toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'cm-dsh-ghost-text'
    span.textContent = this.text
    span.setAttribute('aria-hidden', 'true')
    return span
  }
  override ignoreEvent(): boolean {
    return true
  }
}

const ghostTextField = StateField.define<{ pos: number; text: string } | null>({
  create: () => null,
  update(value, tr) {
    let explicit = false
    let next = value
    for (const eff of tr.effects) {
      if (eff.is(setGhostTextEffect)) {
        next = eff.value
        explicit = true
      }
    }
    if (!explicit && (tr.docChanged || tr.selection)) {
      return null
    }
    return next
  },
  provide: f =>
    EditorView.decorations.from(f, val => {
      if (!val || !val.text) return Decoration.none
      return Decoration.set([
        Decoration.widget({ widget: new GhostTextWidget(val.text), side: 1 }).range(val.pos),
      ])
    }),
})

function hasMatchingEndEnvAhead(docText: string, fromPos: number, envName: string): boolean {
  const escaped = envName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const tail = docText.slice(fromPos, fromPos + 600)
  const beginRe = new RegExp(`\\\\begin\\{${escaped}\\}`, 'g')
  const endRe = new RegExp(`\\\\end\\{${escaped}\\}`, 'g')
  const firstEnd = endRe.exec(tail)
  if (!firstEnd) return false
  const firstBegin = beginRe.exec(tail)
  return !firstBegin || firstEnd.index < firstBegin.index
}

function applyCommandSnippet(view: EditorView, snippet: string, from: number, to: number): void {
  let cursorOffset: number | null = null
  const rendered = snippet.replace(/\$\{(\d+)(?::([^}]*))?\}|\$(\d+)/g, (_m, g1, defVal, g3) => {
    const idx = g1 || g3
    const replacement = typeof defVal === 'string' ? defVal : ''
    if (idx === '1' && cursorOffset === null) {
      // Mark cursor position using a temporary sentinel
      return `\u0000${replacement}`
    }
    return replacement
  })
  const sentinelIdx = rendered.indexOf('\u0000')
  const cleanText = sentinelIdx >= 0 ? rendered.replace('\u0000', '') : rendered
  const anchor = sentinelIdx >= 0 ? from + sentinelIdx : from + cleanText.length
  view.dispatch({
    changes: { from, to, insert: cleanText },
    selection: { anchor },
  })
}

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
  languageData: {
    closeBrackets: { brackets: ['{', '[', '(', '$'] },
    commentTokens: { line: '%' },
  },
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
  workspace,
  filePath,
  content,
  lang = 'zh',
  fontSize = 13,
  wordWrap = true,
  syncKeybinding = 'ctrl-click',
  aiCompletionEnabled = false,
  aiCompletionDebounceMs = 450,
  diagnostics,
  completions,
  jumpTo,
  insertSnippet,
  attentionHighlight,
  annotations,
  onDismissAttention,
  onFocusAnnotation,
  onChange,
  onSave,
  onBlur,
  onFormat,
  onSyncForward,
  onQuoteSelection,
  onAddAnnotation,
  onTranslateSelection,
}: LatexCodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  const onBlurRef = useRef(onBlur)
  const onFormatRef = useRef(onFormat)
  const onSyncRef = useRef(onSyncForward)
  const onQuoteRef = useRef(onQuoteSelection)
  const onAnnotateRef = useRef(onAddAnnotation)
  const onTranslateRef = useRef(onTranslateSelection)
  const onDismissAttentionRef = useRef(onDismissAttention)
  const onFocusAnnotationRef = useRef(onFocusAnnotation)
  const syncKeybindingRef = useRef(syncKeybinding)
  const workspaceRef = useRef(workspace)
  const filePathRef = useRef(filePath)
  const aiEnabledRef = useRef(aiCompletionEnabled)
  const aiDebounceRef = useRef(aiCompletionDebounceMs)
  const aiTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const aiAbortRef = useRef<AbortController | null>(null)
  const annotationsRef = useRef(annotations)
  const attentionRef = useRef(attentionHighlight)
  const flashingRef = useRef(false)
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const suppressSelectionPopupUntilRef = useRef(0)
  const diagnosticsRef = useRef(diagnostics)
  const completionsRef = useRef(completions)
  const wrapCompartment = useRef(new Compartment())
  const themeCompartment = useRef(new Compartment())
  const applyingExternal = useRef(false)
  const [flashingBanner, setFlashingBanner] = useState(false)
  const [editorCtxMenu, setEditorCtxMenu] = useState<{
    x: number
    y: number
    line: number
    col: number
    selectedText: string
    lineText: string
    startLine: number
    endLine: number
  } | null>(null)
  const [noteHover, setNoteHover] = useState<{
    top: number
    left: number
    line: number
    notes: LatexAnnotation[]
  } | null>(null)
  const [selectionPopup, setSelectionPopup] = useState<{
    top: number
    left: number
    text: string
    startLine: number
    endLine: number
  } | null>(null)

  onChangeRef.current = onChange
  onSaveRef.current = onSave
  onBlurRef.current = onBlur
  onFormatRef.current = onFormat
  onSyncRef.current = onSyncForward
  onQuoteRef.current = onQuoteSelection
  onAnnotateRef.current = onAddAnnotation
  onTranslateRef.current = onTranslateSelection
  onDismissAttentionRef.current = onDismissAttention
  onFocusAnnotationRef.current = onFocusAnnotation
  syncKeybindingRef.current = syncKeybinding
  workspaceRef.current = workspace
  filePathRef.current = filePath
  aiEnabledRef.current = aiCompletionEnabled
  aiDebounceRef.current = aiCompletionDebounceMs
  annotationsRef.current = annotations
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

      const envMatch = /\\(begin|end)\{([^}]*)$/.exec(before)
      if (envMatch) {
        const isBegin = envMatch[1] === 'begin'
        return {
          from: context.pos - envMatch[2].length,
          options: comps.environments.map((e): Completion => ({
            label: e.label,
            detail: e.detail,
            type: 'keyword',
            apply: (view, _completion, from, to) => {
              const afterChar = view.state.sliceDoc(to, to + 1)
              const hasClosingBrace = afterChar === '}'
              const replaceTo = hasClosingBrace ? to + 1 : to
              if (!isBegin) {
                const insert = `${e.label}}`
                view.dispatch({
                  changes: { from, to: replaceTo, insert },
                  selection: { anchor: from + insert.length },
                })
                return
              }
              const line = view.state.doc.lineAt(from)
              const indent = /^(\s*)/.exec(line.text)?.[1] ?? ''
              if (hasMatchingEndEnvAhead(view.state.doc.toString(), replaceTo, e.label)) {
                const insert = `${e.label}}`
                view.dispatch({
                  changes: { from, to: replaceTo, insert },
                  selection: { anchor: from + insert.length },
                })
                return
              }
              const innerIndent = `${indent}  `
              const bodyPrefix = `${e.label}}\n${innerIndent}`
              const insert = `${bodyPrefix}\n${indent}\\end{${e.label}}`
              view.dispatch({
                changes: { from, to: replaceTo, insert },
                selection: { anchor: from + bodyPrefix.length },
              })
            },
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

      const fileMatch = /\\(input|include|subfile|includegraphics|bibliography|addbibresource)(?:\[[^\]]*\])?\{([^}]*)$/.exec(before)
      if (fileMatch) {
        const cmd = fileMatch[1]
        const typed = fileMatch[2]
        const part = (cmd === 'bibliography' ? typed.split(',').pop() : typed) ?? ''
        const wantedDetails =
          cmd === 'includegraphics'
            ? new Set(['Image', 'PDF'])
            : cmd === 'bibliography' || cmd === 'addbibresource'
              ? new Set(['BibTeX'])
              : new Set(['TeX'])
        const sorted = [...comps.files].sort((a, b) => {
          const aMatch = wantedDetails.has(a.detail ?? '') ? 0 : 1
          const bMatch = wantedDetails.has(b.detail ?? '') ? 0 : 1
          if (aMatch !== bMatch) return aMatch - bMatch
          return a.label.localeCompare(b.label)
        })
        return {
          from: context.pos - part.length,
          options: sorted.map(f => ({
            label: f.label,
            detail: f.detail,
            type: 'text',
            boost: wantedDetails.has(f.detail ?? '') ? 20 : 0,
            apply: f.insertText ?? f.label,
          })),
        }
      }

      const cmdMatch = /\\([a-zA-Z@]*)$/.exec(before)
      if (cmdMatch && (cmdMatch[1].length >= 1 || context.explicit)) {
        return {
          from: context.pos - cmdMatch[1].length - 1,
          options: comps.commands.map((c): Completion => ({
            label: c.label,
            detail: c.detail,
            type: 'function',
            apply: c.insertText
              ? (view, _completion, from, to) => applyCommandSnippet(view, c.insertText!, from, to)
              : c.label,
          })),
        }
      }

      return null
    }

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
        closeBrackets(),
        highlightSelectionMatches(),
        latexStreamLanguage,
        syntaxHighlighting(adaptiveLatexHighlight),
        autocompletion({ override: [completionSource] }),
        lintGutter(),
        attentionField,
        annotationsField,
        ghostTextField,
        wrapCompartment.current.of(wordWrap ? EditorView.lineWrapping : []),
        themeCompartment.current.of(buildEditorTheme(fontSize)),
        Prec.highest(
          keymap.of([
            {
              key: 'Tab',
              run: view => {
                if (completionStatus(view.state) !== null) return false
                const ghost = view.state.field(ghostTextField, false)
                if (!ghost || !ghost.text) return false
                view.dispatch({
                  changes: { from: ghost.pos, to: ghost.pos, insert: ghost.text },
                  selection: { anchor: ghost.pos + ghost.text.length },
                  effects: setGhostTextEffect.of(null),
                })
                return true
              },
            },
            {
              key: 'Escape',
              run: view => {
                const ghost = view.state.field(ghostTextField, false)
                if (!ghost) return false
                view.dispatch({ effects: setGhostTextEffect.of(null) })
                return true
              },
            },
            {
              key: 'Enter',
              run: view => {
                if (completionStatus(view.state) !== null) return false
                const sel = view.state.selection.main
                if (!sel.empty) return false
                const line = view.state.doc.lineAt(sel.from)
                const beforeCursor = line.text.slice(0, sel.from - line.from)
                const afterCursor = line.text.slice(sel.from - line.from).trim()
                if (afterCursor.length > 0) return false
                const m = /^(\s*)\\begin\{([A-Za-z0-9*]+)\}(?:\[[^\]]*\])?(?:\{[^}]*\})?$/.exec(beforeCursor)
                if (!m) return false
                const indent = m[1]
                const envName = m[2]
                if (hasMatchingEndEnvAhead(view.state.doc.toString(), sel.from, envName)) return false
                const bodyLine = `\n${indent}  `
                const insert = `${bodyLine}\n${indent}\\end{${envName}}`
                view.dispatch({
                  changes: { from: sel.from, to: sel.to, insert },
                  selection: { anchor: sel.from + bodyLine.length },
                })
                return true
              },
            },
          ]),
        ),
        keymap.of([
          {
            key: 'Mod-s',
            run: () => {
              onSaveRef.current()
              return true
            },
          },
          ...closeBracketsKeymap,
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
        ]),
        EditorView.domEventHandlers({
          click: (event, view) => {
            const resolveClickedLine = (): { lineNum: number; col: number } | null => {
              const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
              if (pos !== null) {
                const line = view.state.doc.lineAt(pos)
                return { lineNum: line.number, col: pos - line.from }
              }
              try {
                const block = view.lineBlockAtHeight(event.clientY - view.documentTop)
                const line = view.state.doc.lineAt(block.from)
                return { lineNum: line.number, col: 0 }
              } catch {
                return null
              }
            }

            const loc = resolveClickedLine()
            if (loc) {
              // Clicking inside an active AI attention highlight triggers 3-pulse flash & auto-dismiss!
              const target = attentionRef.current
              if (target && !flashingRef.current && loc.lineNum >= target.line && loc.lineNum <= target.endLine) {
                triggerAttentionFlashAndDismiss()
              }

              // Clicking an open annotated line notifies parent so the Notes sidebar auto-scrolls & focuses it
              const openAtLine = (annotationsRef.current ?? []).filter(
                a => a.status === 'open' && loc.lineNum >= a.line && loc.lineNum <= a.endLine,
              )
              if (openAtLine.length > 0 && onFocusAnnotationRef.current) {
                onFocusAnnotationRef.current(openAtLine.map(a => a.id))
              }

              if (syncKeybindingRef.current === 'ctrl-click' && (event.metaKey || event.ctrlKey) && onSyncRef.current) {
                onSyncRef.current(loc.lineNum, loc.col)
                return true
              }
            }
            return false
          },
          dblclick: (event, view) => {
            if (syncKeybindingRef.current !== 'double-click' || !onSyncRef.current) return false
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
            if (pos === null) return false
            const line = view.state.doc.lineAt(pos)
            suppressSelectionPopupUntilRef.current = Date.now() + 280
            setSelectionPopup(null)
            onSyncRef.current(line.number, pos - line.from)
            return false
          },
          mousemove: (event, view) => {
            const openNotes = (annotationsRef.current ?? []).filter(a => a.status === 'open')
            if (openNotes.length === 0) {
              setNoteHover(prev => (prev ? null : prev))
              return false
            }
            const contentRect = view.contentDOM.getBoundingClientRect()
            const inLeftNoteBar = event.clientX >= contentRect.left - 40 && event.clientX <= contentRect.left + 18
            if (!inLeftNoteBar) {
              setNoteHover(prev => (prev ? null : prev))
              return false
            }
            try {
              const block = view.lineBlockAtHeight(event.clientY - view.documentTop)
              const lineNum = view.state.doc.lineAt(block.from).number
              const matched = openNotes.filter(a => lineNum >= a.line && lineNum <= a.endLine)
              if (matched.length === 0) {
                setNoteHover(prev => (prev ? null : prev))
                return false
              }
              const wrapRect = container.getBoundingClientRect()
              const rawTop = event.clientY - wrapRect.top + 14
              const top = Math.max(8, Math.min(Math.max(8, wrapRect.height - 96), rawTop))
              const left = Math.max(8, Math.min(Math.max(8, wrapRect.width - 336), contentRect.left - wrapRect.left + 6))
              setNoteHover(prev => {
                if (
                  prev &&
                  prev.line === lineNum &&
                  prev.notes.length === matched.length &&
                  Math.abs(prev.top - top) < 4 &&
                  Math.abs(prev.left - left) < 4
                ) {
                  return prev
                }
                return { top, left, line: lineNum, notes: matched }
              })
            } catch {
              setNoteHover(prev => (prev ? null : prev))
            }
            return false
          },
          mouseleave: () => {
            setNoteHover(null)
            return false
          },
          scroll: () => {
            setNoteHover(null)
            return false
          },
          blur: (_event, view) => {
            if (aiTimerRef.current) {
              clearTimeout(aiTimerRef.current)
              aiTimerRef.current = null
            }
            if (aiAbortRef.current) {
              aiAbortRef.current.abort()
              aiAbortRef.current = null
            }
            if (view.state.field(ghostTextField, false)) {
              view.dispatch({ effects: setGhostTextEffect.of(null) })
            }
            onBlurRef.current?.()
            return false
          },
          contextmenu: (event, view) => {
            event.preventDefault()
            setNoteHover(null)
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head
            const sel = view.state.selection.main
            const hasSelection = !sel.empty && pos >= sel.from && pos <= sel.to
            const targetPos = hasSelection ? sel.from : pos
            if (!hasSelection) {
              view.dispatch({ selection: { anchor: pos } })
            }
            const lineObj = view.state.doc.lineAt(targetPos)
            const startLine = hasSelection ? view.state.doc.lineAt(sel.from).number : lineObj.number
            const endLine = hasSelection ? view.state.doc.lineAt(sel.to).number : lineObj.number
            const selectedText = hasSelection ? view.state.sliceDoc(sel.from, sel.to) : ''
            setEditorCtxMenu({
              x: event.clientX,
              y: event.clientY,
              line: lineObj.number,
              col: Math.max(0, targetPos - lineObj.from),
              selectedText,
              lineText: lineObj.text,
              startLine,
              endLine,
            })
            return true
          },
        }),
        EditorView.updateListener.of(update => {
          if (update.docChanged && !applyingExternal.current) {
            onChangeRef.current(update.state.doc.toString())

            // Schedule AI inline ghost-text completion if enabled in Settings
            if (aiTimerRef.current) {
              clearTimeout(aiTimerRef.current)
              aiTimerRef.current = null
            }
            if (aiAbortRef.current) {
              aiAbortRef.current.abort()
              aiAbortRef.current = null
            }
            if (aiEnabledRef.current && workspaceRef.current) {
              const sel = update.state.selection.main
              if (sel.empty && completionStatus(update.state) === null) {
                const line = update.state.doc.lineAt(sel.from)
                const beforeOnLine = line.text.slice(0, sel.from - line.from)
                const afterOnLine = line.text.slice(sel.from - line.from)
                const shouldSuggest =
                  beforeOnLine.trim().length >= 2 &&
                  /^[\s}\])\$,.;:]*$/.test(afterOnLine)
                if (shouldSuggest) {
                  const snapPos = sel.from
                  const snapDocLen = update.state.doc.length
                  const prefix = update.state.sliceDoc(Math.max(0, snapPos - 2400), snapPos)
                  const suffix = update.state.sliceDoc(snapPos, Math.min(snapDocLen, snapPos + 800))
                  const delay = Math.max(150, Math.min(2500, aiDebounceRef.current || 450))
                  const wsPath = workspaceRef.current
                  const fPath = filePathRef.current
                  const lineNum = line.number
                  const colNum = sel.from - line.from
                  aiTimerRef.current = setTimeout(() => {
                    aiTimerRef.current = null
                    const activeView = viewRef.current
                    if (!activeView || !aiEnabledRef.current) return
                    if (activeView.state.selection.main.head !== snapPos || activeView.state.doc.length !== snapDocLen) return
                    const ac = new AbortController()
                    aiAbortRef.current = ac
                    void latexApi
                      .aiComplete(
                        {
                          workspace: wsPath,
                          file: fPath,
                          prefix,
                          suffix,
                          line: lineNum,
                          column: colNum,
                        },
                        ac.signal,
                      )
                      .then(res => {
                        if (ac.signal.aborted) return
                        const curView = viewRef.current
                        if (!curView || !res.completion) return
                        if (
                          curView.state.selection.main.empty &&
                          curView.state.selection.main.head === snapPos &&
                          curView.state.doc.length === snapDocLen
                        ) {
                          curView.dispatch({
                            effects: setGhostTextEffect.of({ pos: snapPos, text: res.completion }),
                          })
                        }
                      })
                      .catch(() => {
                        // Ignore transient AI completion cancellations/errors.
                      })
                  }, delay)
                }
              }
            }
          }
          if (update.selectionSet || update.docChanged || update.viewportChanged) {
            if (Date.now() < suppressSelectionPopupUntilRef.current) {
              setSelectionPopup(null)
              return
            }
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
      if (aiTimerRef.current) clearTimeout(aiTimerRef.current)
      if (aiAbortRef.current) aiAbortRef.current.abort()
      flashingRef.current = false
      view.destroy()
      viewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath])

  useEffect(() => {
    if (!aiCompletionEnabled) {
      if (aiTimerRef.current) {
        clearTimeout(aiTimerRef.current)
        aiTimerRef.current = null
      }
      if (aiAbortRef.current) {
        aiAbortRef.current.abort()
        aiAbortRef.current = null
      }
      const view = viewRef.current
      if (view && view.state.field(ghostTextField, false)) {
        view.dispatch({ effects: setGhostTextEffect.of(null) })
      }
    }
  }, [aiCompletionEnabled])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const cur = view.state.doc.toString()
    if (cur === content) return
    const prevSel = view.state.selection.main
    const prevScrollTop = view.scrollDOM.scrollTop
    const prevScrollLeft = view.scrollDOM.scrollLeft
    applyingExternal.current = true
    try {
      const nextLen = content.length
      const nextAnchor = Math.max(0, Math.min(nextLen, prevSel.anchor))
      const nextHead = Math.max(0, Math.min(nextLen, prevSel.head))
      view.dispatch({
        changes: { from: 0, to: cur.length, insert: content },
        selection: { anchor: nextAnchor, head: nextHead },
      })
      view.scrollDOM.scrollTop = prevScrollTop
      view.scrollDOM.scrollLeft = prevScrollLeft
    } finally {
      applyingExternal.current = false
    }
  }, [content])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const doc = view.state.doc
    const seen = new Set<string>()
    const items: CmDiagnostic[] = []
    for (const diag of diagnostics) {
      if (diag.file && diag.file !== filePath && !filePath.endsWith(diag.file)) continue
      const lineNum = Math.max(1, Math.min(doc.lines, diag.line || 1))
      const severity: CmDiagnostic['severity'] =
        diag.severity === 'error' ? 'error' : diag.severity === 'warning' ? 'warning' : 'info'
      const msgText = `[${diag.source}] ${diag.message}`
      const key = `${lineNum}|${severity}|${msgText}`
      if (seen.has(key)) continue
      seen.add(key)
      const line = doc.line(lineNum)
      items.push({
        from: line.from,
        to: Math.max(line.from, line.to),
        severity,
        message: msgText,
      })
    }
    view.dispatch(setDiagnostics(view.state, items))
  }, [diagnostics, filePath])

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
    setNoteHover(prev => {
      if (!prev) return null
      const stillOpen = openNotes.filter(a => prev.line >= a.line && prev.line <= a.endLine)
      return stillOpen.length > 0 ? { ...prev, notes: stillOpen } : null
    })
  }, [annotations, filePath, content])

  return (
    <div
      ref={hostRef}
      className="dsh-lw-editor-wrap"
      style={{ position: 'relative' }}
      onMouseLeave={() => setNoteHover(null)}
    >
      {noteHover ? (
        <div
          className="dsh-lw-note-hover-card"
          style={{ top: noteHover.top, left: noteHover.left }}
          role="tooltip"
        >
          {noteHover.notes.map(ann => (
            <div key={ann.id} className="dsh-lw-note-hover-item">
              <div className="dsh-lw-note-hover-head">
                <span className={`dsh-lw-note-author ${ann.author}`}>
                  {ann.author === 'ai' ? <Bot size={10} /> : <User size={10} />}
                  <span>{ann.author === 'ai' ? 'AI' : '我'}</span>
                </span>
                <span className="dsh-lw-note-hover-loc">
                  L{ann.line}{ann.endLine > ann.line ? `-L${ann.endLine}` : ''}
                </span>
              </div>
              {ann.anchorText ? (
                <div className="dsh-lw-note-hover-anchor">“{ann.anchorText.slice(0, 120)}”</div>
              ) : null}
              <div className="dsh-lw-note-hover-body">{ann.content}</div>
            </div>
          ))}
        </div>
      ) : null}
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

      {editorCtxMenu ? (
        <ContextMenu
          x={editorCtxMenu.x}
          y={editorCtxMenu.y}
          onClose={() => setEditorCtxMenu(null)}
          items={buildEditorContextMenuItems()}
        />
      ) : null}
    </div>
  )

  function buildEditorContextMenuItems(): ContextMenuEntry[] {
    const ctx = editorCtxMenu
    const view = viewRef.current
    if (!ctx || !view) return []
    const isZh = lang === 'zh'
    const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)
    const mod = isMac ? '⌘' : 'Ctrl+'
    const hasSel = ctx.selectedText.length > 0
    const effectiveText = (ctx.selectedText || ctx.lineText).trim()

    const items: ContextMenuEntry[] = [
      {
        type: 'item',
        id: 'cut',
        label: isZh ? '剪切' : 'Cut',
        shortcut: `${mod}X`,
        icon: <Scissors size={13} />,
        disabled: !hasSel,
        onSelect: () => {
          const sel = view.state.selection.main
          if (sel.empty) return
          const txt = view.state.sliceDoc(sel.from, sel.to)
          void navigator.clipboard?.writeText(txt).catch(() => {})
          view.dispatch({ changes: { from: sel.from, to: sel.to, insert: '' }, selection: { anchor: sel.from } })
          view.focus()
        },
      },
      {
        type: 'item',
        id: 'copy',
        label: isZh ? '复制' : 'Copy',
        shortcut: `${mod}C`,
        icon: <Copy size={13} />,
        disabled: !hasSel,
        onSelect: () => {
          const sel = view.state.selection.main
          if (sel.empty) return
          const txt = view.state.sliceDoc(sel.from, sel.to)
          void navigator.clipboard?.writeText(txt).catch(() => {})
          view.focus()
        },
      },
      {
        type: 'item',
        id: 'paste',
        label: isZh ? '粘贴' : 'Paste',
        shortcut: `${mod}V`,
        icon: <Clipboard size={13} />,
        onSelect: () => {
          void navigator.clipboard
            ?.readText()
            .then(clip => {
              if (!clip) return
              const sel = view.state.selection.main
              view.dispatch({
                changes: { from: sel.from, to: sel.to, insert: clip },
                selection: { anchor: sel.from + clip.length },
              })
              view.focus()
            })
            .catch(() => {})
        },
      },
      {
        type: 'item',
        id: 'select-all',
        label: isZh ? '全选' : 'Select All',
        shortcut: `${mod}A`,
        icon: <CheckSquare size={13} />,
        onSelect: () => {
          view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } })
          view.focus()
        },
      },
      { type: 'separator', id: 'sep-sync' },
    ]

    if (onSyncRef.current) {
      items.push({
        type: 'item',
        id: 'sync-preview',
        label: isZh ? '从光标同步预览' : 'Sync Preview from Cursor',
        icon: <Crosshair size={13} />,
        onSelect: () => onSyncRef.current?.(ctx.line, ctx.col),
      })
    }
    if (onQuoteRef.current) {
      items.push({
        type: 'item',
        id: 'quote',
        label: isZh ? '引用到对话' : 'Quote to Chat',
        icon: <MessageSquareQuote size={13} />,
        disabled: !effectiveText,
        onSelect: () => {
          if (!effectiveText) return
          onQuoteRef.current?.({ text: effectiveText, startLine: ctx.startLine, endLine: ctx.endLine })
        },
      })
    }
    if (onAnnotateRef.current) {
      items.push({
        type: 'item',
        id: 'annotate',
        label: isZh ? '添加备注' : 'Add Annotation',
        icon: <MessageSquarePlus size={13} />,
        onSelect: () => {
          onAnnotateRef.current?.({
            startLine: ctx.startLine,
            endLine: ctx.endLine,
            anchorText: effectiveText.slice(0, 160),
          })
        },
      })
    }
    if (onTranslateRef.current) {
      items.push({
        type: 'item',
        id: 'translate',
        label: hasSel ? (isZh ? '翻译选区' : 'Translate Selection') : (isZh ? '翻译当前行' : 'Translate Line'),
        icon: <Languages size={13} />,
        disabled: !effectiveText,
        onSelect: () => {
          if (!effectiveText) return
          onTranslateRef.current?.({ text: effectiveText, startLine: ctx.startLine, endLine: ctx.endLine })
        },
      })
    }
    if (onFormatRef.current) {
      items.push({ type: 'separator', id: 'sep-format' })
      items.push({
        type: 'item',
        id: 'format',
        label: isZh ? '格式化当前文档' : 'Format Document',
        icon: <Wand2 size={13} />,
        onSelect: () => onFormatRef.current?.(),
      })
    }
    return items
  }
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
