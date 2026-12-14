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
  AtSign,
  Bold,
  Bot,
  CheckSquare,
  ChevronDown,
  Clipboard,
  Copy,
  Crosshair,
  Hash,
  Image as ImageIcon,
  Italic,
  Languages,
  Link2,
  List,
  ListOrdered,
  MessageSquarePlus,
  MessageSquareQuote,
  MessagesSquare,
  Percent,
  Redo2,
  Scissors,
  Sigma,
  Sparkles,
  Table2,
  Type,
  Undo2,
  User,
  Wand2,
} from 'lucide-react'
import { Compartment, EditorState, Prec, StateEffect, StateField, type Range } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { HighlightStyle, StreamLanguage, bracketMatching, foldGutter, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  closeCompletion,
  completionStatus,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete'
import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from '@codemirror/lint'
import type {
  CompletionEntry,
  DictionaryWordEntry,
  LatexAnnotation,
  LatexDiagnostic,
  SideChatProviderId,
  WordCompletionSource,
} from '../../shared/types.js'
import { INLINE_AFTER, INLINE_BEFORE, inlineCacheKey } from '../../shared/inline-context.js'
import { latexApi } from '../api.js'
import { applyCommandSnippet, commandFields, dismissArguments, moveArgument, optionalArguments } from './command-snippet.js'
import type { PluginLang } from '../i18n.js'
import { ContextMenu, type ContextMenuEntry } from '../workbench/ContextMenu.js'

export interface EditorAttentionTarget {
  id: string
  line: number
  endLine: number
  message?: string
  seq: number
}

export interface TranslatedSourceHighlight {
  from?: number
  to?: number
  startLine?: number
  endLine?: number
}

export interface LatexCodeEditorProps {
  workspace?: string
  filePath: string
  content: string
  lang?: PluginLang
  fontSize?: number
  fontFamily?: string
  wordWrap?: boolean
  showToolbar?: boolean
  syncKeybinding?: 'ctrl-click' | 'double-click'
  wordCompletionEnabled?: boolean
  wordCompletionSource?: WordCompletionSource
  wordCompletionAiModelKey?: string
  aiCompletionEnabled?: boolean
  aiCompletionModelKey?: string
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
  initialViewState?: { line: number; col: number; scrollTop: number; scrollLeft: number } | null
  onViewStateChange?: (viewState: { line: number; col: number; scrollTop: number; scrollLeft: number }) => void
  insertSnippet?: { text: string; seq: number } | null
  attentionHighlight?: EditorAttentionTarget | null
  translationMode?: boolean
  translatedHighlight?: TranslatedSourceHighlight | null
  annotations?: LatexAnnotation[]
  onDismissAttention?: () => void
  onFocusAnnotation?: (annotationIds: string[]) => void
  onChange: (next: string) => void
  onSave: () => void
  onBlur?: () => void
  onFormat?: () => void
  onSyncForward?: (line: number, column: number) => void
  availableSideChats?: SideChatProviderId[]
  onQuoteSelection?: (payload: { text: string; startLine: number; endLine: number }) => void
  onQuoteSideChat?: (
    payload: { text: string; startLine: number; endLine: number },
    provider?: SideChatProviderId,
  ) => void
  onAddAnnotation?: (payload: { startLine: number; endLine: number; anchorText: string }) => void
  onTranslateSelection?: (payload: { text: string; startLine: number; endLine: number; from?: number; to?: number }) => void
}

const setAttentionEffect = StateEffect.define<{
  startLine: number
  endLine: number
  flashing: boolean
} | null>()

const setTranslatedHighlightEffect = StateEffect.define<TranslatedSourceHighlight | null>()

const setAnnotationsEffect = StateEffect.define<Array<{
  startLine: number
  endLine: number
  author: 'ai' | 'user'
}>>()

type GhostText = { pos: number; text: string; pending?: boolean }
function acceptedCaret(ghost: GhostText): number {
  return ghost.pos + (ghost.text.startsWith('\\caption{}') ? '\\caption{'.length : ghost.text.length)
}

const setGhostTextEffect = StateEffect.define<GhostText | null>()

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

class GhostTextBlockWidget extends WidgetType {
  constructor(private readonly text: string) {
    super()
  }
  override eq(other: GhostTextBlockWidget): boolean {
    return other.text === this.text
  }
  override toDOM(): HTMLElement {
    const div = document.createElement('div')
    div.className = 'cm-dsh-ghost-block'
    div.textContent = this.text
    div.setAttribute('aria-hidden', 'true')
    return div
  }
  override ignoreEvent(): boolean {
    return true
  }
}

const ghostTextField = StateField.define<(GhostText & { lineEnd: number }) | null>({
  create: () => null,
  update(value, tr) {
    let explicit = false
    let next = value
    for (const eff of tr.effects) {
      if (eff.is(setGhostTextEffect)) {
        if (eff.value && eff.value.text) {
          const safePos = Math.max(0, Math.min(tr.state.doc.length, eff.value.pos))
          next = {
            pos: safePos,
            lineEnd: tr.state.doc.lineAt(safePos).to,
            text: eff.value.text,
            pending: eff.value.pending,
          }
        } else {
          next = null
        }
        explicit = true
      }
    }
    if (explicit) return next

    // Speculative prefix-match continuation: if user types exact prefix of current ghost text,
    // advance pos & slice remaining ghost text at 0ms latency instead of clearing!
    if (next && tr.docChanged) {
      let changeCount = 0
      let matchedNext: (GhostText & { lineEnd: number }) | null = null
      let matched = false
      tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        changeCount++
        if (changeCount === 1 && fromA === next!.pos && toA === next!.pos) {
          const typed = inserted.toString()
          if (typed.length > 0 && next!.text.startsWith(typed)) {
            const remaining = next!.text.slice(typed.length)
            const newPos = next!.pos + typed.length
            matchedNext = remaining.length > 0
              ? { ...next!, pos: newPos, lineEnd: tr.state.doc.lineAt(newPos).to, text: remaining }
              : null
            matched = true
          }
        }
      })
      if (matched && changeCount === 1) {
        return matchedNext
      }
    }

    if (tr.docChanged || tr.selection) {
      return null
    }
    return next
  },
  provide: f =>
    EditorView.decorations.from(f, val => {
      if (!val || !val.text) return Decoration.none
      const nlIdx = val.text.indexOf('\n')
      if (nlIdx < 0) {
        return Decoration.set([
          Decoration.widget({ widget: new GhostTextWidget(val.text), side: 1 }).range(val.pos),
        ])
      }
      const firstLine = val.text.slice(0, nlIdx)
      const restLines = val.text.slice(nlIdx + 1)
      const decos = []
      if (firstLine) {
        decos.push(Decoration.widget({ widget: new GhostTextWidget(firstLine), side: 1 }).range(val.pos))
      }
      if (restLines) {
        decos.push(Decoration.widget({ widget: new GhostTextBlockWidget(restLines), side: 1, block: true }).range(val.lineEnd))
      }
      return decos.length > 0 ? Decoration.set(decos, true) : Decoration.none
    }),
})

function buildCompletionInfo(detail?: string, doc?: string): (() => Node) | undefined {
  if (!detail && !doc) return undefined
  return () => {
    const card = document.createElement('div')
    card.className = 'dsh-lw-comp-info-card'
    if (detail) {
      const head = document.createElement('div')
      head.className = 'dsh-lw-comp-info-head'
      head.textContent = detail
      card.appendChild(head)
    }
    if (doc) {
      const body = document.createElement('div')
      body.className = 'dsh-lw-comp-info-body'
      body.textContent = doc
      card.appendChild(body)
    }
    return card
  }
}

const USER_WORD_FREQ_STORAGE_KEY = 'dsh-latex-workshop:word-frecency:v1'
const USER_WORD_FREQ_HALF_LIFE_DAYS = 7
const USER_WORD_FREQ_MAX_ITEMS = 600
const USER_WORD_FREQ_THRESHOLD = 0.4

export interface ClientUserWordFreqEntry {
  count: number
  lastUsedAt: number
}

function readClientWordFreqMap(): Map<string, ClientUserWordFreqEntry> {
  const map = new Map<string, ClientUserWordFreqEntry>()
  if (typeof localStorage === 'undefined') return map
  try {
    const raw = localStorage.getItem(USER_WORD_FREQ_STORAGE_KEY)
    if (!raw) return map
    const parsed = JSON.parse(raw) as Record<string, ClientUserWordFreqEntry>
    if (!parsed || typeof parsed !== 'object') return map
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.count === 'number' && typeof v.lastUsedAt === 'number' && v.count > 0) {
        map.set(k.toLowerCase(), { count: v.count, lastUsedAt: v.lastUsedAt })
      }
    }
  } catch {
    // Ignore storage read errors.
  }
  return map
}

function writeClientWordFreqMap(map: Map<string, ClientUserWordFreqEntry>, now = Date.now()): void {
  if (typeof localStorage === 'undefined') return
  try {
    if (map.size > USER_WORD_FREQ_MAX_ITEMS) {
      const sorted = [...map.entries()]
        .map(([k, v]) => ({ k, v, s: computeClientWordFrecency(v.count, v.lastUsedAt, now) }))
        .sort((a, b) => b.s - a.s)
        .slice(0, USER_WORD_FREQ_MAX_ITEMS)
      map.clear()
      for (const item of sorted) map.set(item.k, item.v)
    }
    const obj: Record<string, ClientUserWordFreqEntry> = {}
    for (const [k, v] of map) obj[k] = v
    localStorage.setItem(USER_WORD_FREQ_STORAGE_KEY, JSON.stringify(obj))
  } catch {
    // Ignore quota/storage errors.
  }
}

export function computeClientWordFrecency(count: number, lastUsedAt: number, now = Date.now()): number {
  if (!Number.isFinite(count) || count <= 0) return 0
  const ageDays = Math.max(0, (now - lastUsedAt) / 86_400_000)
  return count * Math.pow(0.5, ageDays / USER_WORD_FREQ_HALF_LIFE_DAYS)
}

export function recordClientWordUsage(
  map: Map<string, ClientUserWordFreqEntry>,
  wordRaw: string,
  weight = 1,
  now = Date.now(),
): void {
  const clean = wordRaw.trim().toLowerCase()
  if (!/^[a-z][a-z'-]{1,28}$/.test(clean)) return
  const prev = map.get(clean)
  const decayed = prev ? computeClientWordFrecency(prev.count, prev.lastUsedAt, now) : 0
  map.set(clean, {
    count: Math.min(500, +(decayed + Math.max(0.25, Math.min(10, weight))).toFixed(3)),
    lastUsedAt: now,
  })
}

export function rerankEntriesWithUserFrecency(
  items: DictionaryWordEntry[],
  userFreqMap: Map<string, ClientUserWordFreqEntry>,
  now = Date.now(),
): DictionaryWordEntry[] {
  if (items.length <= 1) return items
  return items
    .map((entry, idx) => {
      const lower = entry.word.toLowerCase()
      const localRec = userFreqMap.get(lower)
      const localScore = localRec ? computeClientWordFrecency(localRec.count, localRec.lastUsedAt, now) : 0
      const score = Math.max(entry.userFreq ?? 0, localScore)
      const effectiveFreq = score >= USER_WORD_FREQ_THRESHOLD ? +score.toFixed(2) : undefined
      return {
        entry: effectiveFreq ? { ...entry, userFreq: effectiveFreq } : entry,
        score: effectiveFreq ?? 0,
        idx,
      }
    })
    .sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score
      const aRank = a.entry.rank ?? 0
      const bRank = b.entry.rank ?? 0
      if (aRank !== bRank) return bRank - aRank
      return a.idx - b.idx
    })
    .map(x => x.entry)
}

export function preserveWordCase(typed: string, candidate: string): string {
  if (!typed || !candidate) return candidate
  if (typed.length >= 2 && typed === typed.toUpperCase() && /[A-Z]/.test(typed)) {
    return candidate.toUpperCase()
  }
  const first = typed[0]!
  if (first >= 'A' && first <= 'Z') {
    return candidate[0]!.toUpperCase() + candidate.slice(1)
  }
  return candidate
}

function summarizeWordDetail(entry: DictionaryWordEntry): string {
  const raw = (entry.translation || entry.definition || '').split('\n')[0]?.trim() ?? ''
  if (raw.length <= 36) return raw
  return `${raw.slice(0, 35)}…`
}

function buildWordCompletionInfo(displayWord: string, entry: DictionaryWordEntry, lang: PluginLang): () => Node {
  return () => {
    const card = document.createElement('div')
    card.className = 'dsh-lw-comp-info-card dsh-lw-word-info-card'

    const head = document.createElement('div')
    head.className = 'dsh-lw-comp-info-head dsh-lw-word-info-head'
    const wordSpan = document.createElement('span')
    wordSpan.className = 'dsh-lw-word-info-title'
    wordSpan.textContent = displayWord
    head.appendChild(wordSpan)

    if (entry.phonetic) {
      const ph = document.createElement('span')
      ph.className = 'dsh-lw-word-info-phonetic'
      ph.textContent = `/${entry.phonetic}/`
      head.appendChild(ph)
    }

    if (entry.userFreq && entry.userFreq >= USER_WORD_FREQ_THRESHOLD) {
      const freqTag = document.createElement('span')
      freqTag.className = 'dsh-lw-word-info-tag ai'
      freqTag.textContent = lang === 'zh' ? '常用' : 'Frequent'
      head.appendChild(freqTag)
    }

    if (entry.tag) {
      const tag = document.createElement('span')
      tag.className = `dsh-lw-word-info-tag ${entry.tag === 'AI' ? 'ai' : ''}`
      tag.textContent = entry.tag
      head.appendChild(tag)
    }
    card.appendChild(head)

    const body = document.createElement('div')
    body.className = 'dsh-lw-comp-info-body'
    if (entry.translation) {
      const zhDiv = document.createElement('div')
      zhDiv.className = 'dsh-lw-word-info-trans'
      zhDiv.textContent = entry.translation
      body.appendChild(zhDiv)
    }
    if (entry.definition && entry.definition !== entry.translation) {
      const enDiv = document.createElement('div')
      enDiv.className = 'dsh-lw-word-info-def'
      enDiv.textContent = entry.definition
      body.appendChild(enDiv)
    }
    if (!entry.translation && !entry.definition) {
      const emptyDiv = document.createElement('div')
      emptyDiv.className = 'dsh-lw-word-info-def'
      emptyDiv.textContent = lang === 'zh' ? '当前文档已出现词汇' : 'Word from current document'
      body.appendChild(emptyDiv)
    }
    card.appendChild(body)
    return card
  }
}

function isInsideUnclosedInlineMath(lineBeforeCursor: string): boolean {
  let count = 0
  for (let i = 0; i < lineBeforeCursor.length; i++) {
    if (lineBeforeCursor[i] === '$') {
      let bs = 0
      for (let j = i - 1; j >= 0 && lineBeforeCursor[j] === '\\'; j--) bs++
      if (bs % 2 === 0) {
        if (lineBeforeCursor[i + 1] === '$') {
          i++
          continue
        }
        count++
      }
    }
  }
  return count % 2 === 1
}

function collectDocumentWords(docText: string, prefixLower: string, exclude: Set<string>, limit = 6): DictionaryWordEntry[] {
  if (prefixLower.length < 2) return []
  const matches: DictionaryWordEntry[] = []
  const seen = new Set<string>(exclude)
  const re = /\b([A-Za-z][A-Za-z'-]{3,28})\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(docText)) !== null) {
    const word = m[1]!
    const lower = word.toLowerCase()
    if (lower === prefixLower || seen.has(lower) || !lower.startsWith(prefixLower)) continue
    if (m.index > 0 && docText[m.index - 1] === '\\') continue
    seen.add(lower)
    matches.push({
      word,
      translation: '',
      tag: 'Doc',
      rank: 10,
    })
    if (matches.length >= limit) break
  }
  return matches
}

function nextWordChunk(text: string): string {
  const m = /^(\s*\S+|\s+)/.exec(text)
  return m ? m[0] : text.slice(0, 1)
}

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

const translatedHighlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decos, tr) {
    let next = decos.map(tr.changes)
    for (const eff of tr.effects) {
      if (eff.is(setTranslatedHighlightEffect)) {
        const val = eff.value
        if (!val) {
          next = Decoration.none
        } else if (
          typeof val.from === 'number' &&
          typeof val.to === 'number' &&
          val.to > val.from
        ) {
          const docLen = tr.state.doc.length
          const from = Math.max(0, Math.min(docLen, val.from))
          const to = Math.max(from, Math.min(docLen, val.to))
          next = to > from
            ? Decoration.set([Decoration.mark({ class: 'cm-dsh-tr-source-mark' }).range(from, to)], true)
            : Decoration.none
        } else if (typeof val.startLine === 'number') {
          const fromL = Math.max(1, Math.min(tr.state.doc.lines, val.startLine))
          const toL = Math.max(fromL, Math.min(tr.state.doc.lines, val.endLine ?? fromL))
          const ranges: Range<Decoration>[] = []
          for (let ln = fromL; ln <= toL; ln++) {
            const line = tr.state.doc.line(ln)
            ranges.push(Decoration.line({ attributes: { class: 'cm-dsh-tr-source-line' } }).range(line.from))
          }
          next = Decoration.set(ranges, true)
        } else {
          next = Decoration.none
        }
      }
    }
    return next
  },
  provide: f => EditorView.decorations.from(f),
})

const EDITOR_TR_BOUNDARY_RE = /^\\(?:begin|end|item|chapter|section|subsection|subsubsection|paragraph|subparagraph|caption|label|title|author|date)\*?(?:\s|\{|$)/

function extractEditorLatexParagraph(
  doc: EditorState['doc'],
  targetLine: number,
): { text: string; startLine: number; endLine: number } | null {
  if (doc.lines === 0) return null
  const clamped = Math.max(1, Math.min(doc.lines, targetLine))
  const curText = doc.line(clamped).text.trim()
  if (!curText || curText.startsWith('%')) return null
  let start = clamped
  let end = clamped
  while (start > 1 && clamped - start < 30) {
    const prev = doc.line(start - 1).text.trim()
    if (!prev || prev.startsWith('%')) break
    if (EDITOR_TR_BOUNDARY_RE.test(doc.line(start).text.trim())) break
    start--
    if (EDITOR_TR_BOUNDARY_RE.test(prev)) break
  }
  while (end < doc.lines && end - start < 60) {
    const next = doc.line(end + 1).text.trim()
    if (!next || next.startsWith('%')) break
    if (EDITOR_TR_BOUNDARY_RE.test(next)) break
    end++
  }
  const from = doc.line(start).from
  const to = doc.line(end).to
  const text = doc.sliceString(from, to).trim()
  if (!text) return null
  return { text, startLine: start, endLine: end }
}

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

type TodoVisualGroup = 'todo' | 'fixme' | 'note'

const EDITOR_COMMENT_TODO_RE = /^%\s*(TODO|FIXME|XXX|NOTE|HACK)\b/i
const EDITOR_MACRO_TODO_RE = /\\(todo|TODO|fixme|FIXME|fxnote|fxwarning|fxerror)(?:\[[^\]]*\])?\{([^}]*)\}/g

function findUnescapedPercentIndex(line: string): number {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '%') {
      let backslashes = 0
      for (let j = i - 1; j >= 0 && line[j] === '\\'; j--) backslashes++
      if (backslashes % 2 === 0) return i
    }
  }
  return -1
}

function todoGroupForTag(tag: string): TodoVisualGroup {
  const upper = tag.toUpperCase()
  if (upper === 'FIXME' || upper === 'XXX' || upper === 'HACK' || upper.includes('FIX') || upper.includes('ERR')) {
    return 'fixme'
  }
  if (upper === 'NOTE' || upper.includes('NOTE')) {
    return 'note'
  }
  return 'todo'
}

function buildTodoDecorations(view: EditorView): DecorationSet {
  const ranges: Range<Decoration>[] = []
  const visitedLines = new Set<number>()

  for (const { from, to } of view.visibleRanges) {
    let pos = from
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos)
      pos = line.to + 1
      if (visitedLines.has(line.number)) continue
      visitedLines.add(line.number)

      const text = line.text
      const commentPos = findUnescapedPercentIndex(text)
      let lineDecorated = false

      // 1. Highlight % TODO / % FIXME / % XXX / % HACK / % NOTE comments
      if (commentPos >= 0) {
        const commentSlice = text.slice(commentPos)
        const hit = EDITOR_COMMENT_TODO_RE.exec(commentSlice)
        if (hit) {
          const kwRaw = hit[1]!
          const group = todoGroupForTag(kwRaw)
          const kwOffsetInSlice = hit[0]!.length - kwRaw.length
          const kwFrom = line.from + commentPos + kwOffsetInSlice
          const kwTo = kwFrom + kwRaw.length

          ranges.push(
            Decoration.line({
              attributes: { class: `cm-dsh-todo-line cm-dsh-todo-line-${group}` },
            }).range(line.from),
          )
          lineDecorated = true

          ranges.push(
            Decoration.mark({
              class: `cm-dsh-todo-badge cm-dsh-todo-badge-${group}`,
            }).range(kwFrom, kwTo),
          )
          if (kwTo < line.to) {
            ranges.push(
              Decoration.mark({
                class: `cm-dsh-todo-body cm-dsh-todo-body-${group}`,
              }).range(kwTo, line.to),
            )
          }
        }
      }

      // 2. Highlight \todo{...} / \fixme{...} / \fxnote{...} macros outside comments
      const codePart = commentPos >= 0 ? text.slice(0, commentPos) : text
      if (codePart.includes('\\')) {
        EDITOR_MACRO_TODO_RE.lastIndex = 0
        let macroHit: RegExpExecArray | null
        while ((macroHit = EDITOR_MACRO_TODO_RE.exec(codePart)) !== null) {
          const cmdRaw = macroHit[1]!
          const group = todoGroupForTag(cmdRaw)
          const fullStart = line.from + macroHit.index
          const cmdEnd = fullStart + 1 + cmdRaw.length
          const fullEnd = fullStart + macroHit[0]!.length

          if (!lineDecorated) {
            ranges.push(
              Decoration.line({
                attributes: { class: `cm-dsh-todo-line cm-dsh-todo-line-${group}` },
              }).range(line.from),
            )
            lineDecorated = true
          }
          ranges.push(
            Decoration.mark({
              class: `cm-dsh-todo-badge cm-dsh-todo-badge-${group}`,
            }).range(fullStart, cmdEnd),
          )
          if (cmdEnd < fullEnd) {
            ranges.push(
              Decoration.mark({
                class: `cm-dsh-todo-body cm-dsh-todo-body-${group}`,
              }).range(cmdEnd, fullEnd),
            )
          }
        }
      }
    }
  }

  return ranges.length > 0 ? Decoration.set(ranges, true) : Decoration.none
}

const todoHighlightPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = buildTodoDecorations(view)
    }
    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildTodoDecorations(update.view)
      }
    }
  },
  {
    decorations: v => v.decorations,
  },
)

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

export interface AiTriggerCheckInput {
  immediate?: boolean
  isDeleteOrUndo?: boolean
  insertedLength?: number
  deletedLength?: number
  prefix: string
  beforeOnLine: string
  afterOnLine: string
}

/**
 * Decides whether inline AI ghost-text completion should auto-trigger on an edit.
 * Prevents the jarring anti-pattern of firing completions immediately after Backspace/Delete,
 * Undo/Redo, large pastes, LaTeX command/reference autocomplete, or mid-word cursor positions.
 */
export interface ClientWordAiCacheEntry {
  modelKey: string
  lang: PluginLang
  beforeTail: string
  afterHead: string
  typedLower: string
  items: DictionaryWordEntry[]
}

export interface ClientInlineAiCacheEntry {
  modelKey: string
  prefixTail: string
  suffixHead: string
  completion: string
}

export function lookupClientWordAiCache(
  cache: Map<string, ClientWordAiCacheEntry>,
  query: {
    modelKey: string
    lang: PluginLang
    beforeWord: string
    afterWord: string
    typedLower: string
  },
): { items: DictionaryWordEntry[]; kind: 'exact' | 'prefix' } | null {
  const beforeTail = query.beforeWord.slice(-180)
  const afterHead = query.afterWord.slice(0, 80)
  const exactKey = `${query.modelKey}|${query.lang}|${beforeTail}<<|>>${afterHead}|${query.typedLower}`
  const exact = cache.get(exactKey)
  if (exact) {
    return { items: exact.items, kind: 'exact' }
  }
  let bestPrefixLen = -1
  let bestMatches: DictionaryWordEntry[] | null = null
  for (const entry of cache.values()) {
    if (
      entry.modelKey !== query.modelKey ||
      entry.lang !== query.lang ||
      entry.beforeTail !== beforeTail ||
      entry.afterHead !== afterHead
    ) {
      continue
    }
    if (query.typedLower.length > entry.typedLower.length && query.typedLower.startsWith(entry.typedLower)) {
      const matched = entry.items.filter(it => it.word.toLowerCase().startsWith(query.typedLower))
      if (matched.length > 0 && entry.typedLower.length > bestPrefixLen) {
        bestPrefixLen = entry.typedLower.length
        bestMatches = matched
      }
    }
  }
  return bestMatches ? { items: bestMatches, kind: 'prefix' } : null
}

export function storeClientWordAiCache(
  cache: Map<string, ClientWordAiCacheEntry>,
  entry: {
    modelKey: string
    lang: PluginLang
    beforeWord: string
    afterWord: string
    typedLower: string
    items: DictionaryWordEntry[]
  },
  maxSize = 60,
): void {
  const beforeTail = entry.beforeWord.slice(-180)
  const afterHead = entry.afterWord.slice(0, 80)
  const key = `${entry.modelKey}|${entry.lang}|${beforeTail}<<|>>${afterHead}|${entry.typedLower}`
  if (cache.has(key)) cache.delete(key)
  cache.set(key, {
    modelKey: entry.modelKey,
    lang: entry.lang,
    beforeTail,
    afterHead,
    typedLower: entry.typedLower,
    items: entry.items,
  })
  while (cache.size > maxSize) {
    const firstKey = cache.keys().next().value
    if (firstKey !== undefined) cache.delete(firstKey)
    else break
  }
}

export function lookupClientInlineAiCache(
  cache: Map<string, ClientInlineAiCacheEntry>,
  query: { modelKey: string; prefix: string; suffix: string },
): { kind: 'exact' | 'continuation' | 'exhausted'; completion: string } | null {
  const { prefixTail: prefixNorm, suffixHead, key: exactKey } = inlineCacheKey(query)
  const exact = cache.get(exactKey)
  if (exact && exact.completion) {
    return { kind: 'exact', completion: exact.completion }
  }

  let best: { kind: 'continuation' | 'exhausted'; completion: string; deltaLen: number } | null = null
  for (const entry of cache.values()) {
    if (entry.modelKey !== query.modelKey || entry.suffixHead !== suffixHead || !entry.completion) {
      continue
    }
    const maxDelta = Math.min(entry.completion.length, prefixNorm.length)
    for (let deltaLen = 1; deltaLen <= maxDelta; deltaLen++) {
      const delta = prefixNorm.slice(prefixNorm.length - deltaLen)
      if (!entry.completion.startsWith(delta)) continue
      if ((entry.prefixTail + delta).slice(-INLINE_BEFORE) === prefixNorm) {
        const remaining = entry.completion.slice(deltaLen)
        const kind = remaining.length > 0 ? 'continuation' : 'exhausted'
        if (!best || deltaLen > best.deltaLen) {
          best = { kind, completion: remaining, deltaLen }
        }
      }
    }
  }
  return best ? { kind: best.kind, completion: best.completion } : null
}

export function storeClientInlineAiCache(
  cache: Map<string, ClientInlineAiCacheEntry>,
  entry: { modelKey: string; prefix: string; suffix: string; completion: string },
  maxSize = 80,
): void {
  if (!entry.completion) return
  const { prefixTail, suffixHead, key } = inlineCacheKey(entry)
  if (cache.has(key)) cache.delete(key)
  cache.set(key, {
    modelKey: entry.modelKey,
    prefixTail,
    suffixHead,
    completion: entry.completion,
  })
  while (cache.size > maxSize) {
    const firstKey = cache.keys().next().value
    if (firstKey !== undefined) cache.delete(firstKey)
    else break
  }
}

export function shouldAutoTriggerAiCompletion(input: AiTriggerCheckInput): boolean {
  if (input.immediate) {
    return input.prefix.trim().length > 0
  }
  if (input.isDeleteOrUndo) return false
  const inserted = input.insertedLength ?? 0
  const deleted = input.deletedLength ?? 0
  if (inserted === 0 && deleted > 0) return false
  // Don't fire immediately after pasting a large block
  if (inserted > 120) return false
  if (input.prefix.trim().length < 2) return false

  // Don't race with LaTeX command or \ref/\cite/\input autocomplete
  if (
    /\\[a-zA-Z@*]*$/.test(input.beforeOnLine) ||
    /\\(?:begin|end|[a-z]*cite[a-z]*|(?:eq|page|auto|c|C|name|v)?ref\*?|input|include|subfile|includegraphics|usepackage|RequirePackage)\{[^}]*$/.test(
      input.beforeOnLine,
    )
  ) {
    return false
  }

  return true
}

function buildSearchPhrases(lang: PluginLang) {
  if (lang !== 'zh') return EditorState.phrases.of({})
  return EditorState.phrases.of({
    Find: '查找',
    Replace: '替换',
    next: '下一个',
    previous: '上一个',
    all: '全选',
    'match case': '区分大小写',
    regexp: '正则',
    'by word': '全词',
    replace: '替换',
    'replace all': '全部替换',
    close: '关闭',
    'Find/replace': '查找与替换',
    'current match': '当前匹配',
    'replaced $ matches': '已替换 $ 处',
    'replaced match on line $': '已替换第 $ 行匹配',
    'on line': '第',
  })
}

export function LatexCodeEditor({
  workspace,
  filePath,
  content,
  lang = 'zh',
  fontSize = 13,
  fontFamily = '',
  wordWrap = true,
  showToolbar = true,
  syncKeybinding = 'ctrl-click',
  wordCompletionEnabled = true,
  wordCompletionSource = 'dictionary',
  wordCompletionAiModelKey = '',
  aiCompletionEnabled = false,
  aiCompletionModelKey = '',
  aiCompletionDebounceMs = 250,
  diagnostics,
  completions,
  jumpTo,
  initialViewState,
  onViewStateChange,
  insertSnippet,
  attentionHighlight,
  translationMode = false,
  translatedHighlight = null,
  annotations,
  onDismissAttention,
  onFocusAnnotation,
  onChange,
  onSave,
  onBlur,
  onFormat,
  onSyncForward,
  availableSideChats = [],
  onQuoteSelection,
  onQuoteSideChat,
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
  const onQuoteSideRef = useRef(onQuoteSideChat)
  const onAnnotateRef = useRef(onAddAnnotation)
  const onTranslateRef = useRef(onTranslateSelection)
  const [headingMenuOpen, setHeadingMenuOpen] = useState(false)
  const headingMenuRef = useRef<HTMLDivElement | null>(null)
  const onDismissAttentionRef = useRef(onDismissAttention)
  const onFocusAnnotationRef = useRef(onFocusAnnotation)
  const syncKeybindingRef = useRef(syncKeybinding)
  const translationModeRef = useRef(translationMode)
  const workspaceRef = useRef(workspace)
  const filePathRef = useRef(filePath)
  const langRef = useRef(lang)
  const wordCompEnabledRef = useRef(wordCompletionEnabled)
  const wordCompSourceRef = useRef(wordCompletionSource)
  const wordAiModelKeyRef = useRef(wordCompletionAiModelKey)
  const wordDictCacheRef = useRef<Map<string, DictionaryWordEntry[]>>(new Map())
  const wordAiCacheRef = useRef<Map<string, ClientWordAiCacheEntry>>(new Map())
  const userWordFreqRef = useRef<Map<string, ClientUserWordFreqEntry> | null>(null)
  if (userWordFreqRef.current === null) {
    userWordFreqRef.current = readClientWordFreqMap()
  }
  const activeCompletionKindRef = useRef<'latex' | 'word' | null>(null)
  const aiEnabledRef = useRef(aiCompletionEnabled)
  const aiModelKeyRef = useRef(aiCompletionModelKey)
  const aiDebounceRef = useRef(aiCompletionDebounceMs)
  const aiTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const aiAbortRef = useRef<AbortController | null>(null)
  const aiCacheRef = useRef<Map<string, ClientInlineAiCacheEntry>>(new Map())
  const aiTimerSeqRef = useRef(0)
  const aiFlightSeqRef = useRef(0)
  const aiErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const requestAiCompletionRef = useRef<(view: EditorView, immediate?: boolean) => void>(() => {})
  const [aiStatus, setAiStatus] = useState<'idle' | 'loading' | 'active' | 'error'>('idle')
  const aiStatusRef = useRef<'idle' | 'loading' | 'active' | 'error'>('idle')
  aiStatusRef.current = aiStatus
  const [aiErrorMsg, setAiErrorMsg] = useState<string | null>(null)
  const [aiAnchor, setAiAnchor] = useState<{ top: number; left: number; below: boolean } | null>(null)
  const annotationsRef = useRef(annotations)
  const attentionRef = useRef(attentionHighlight)
  const flashingRef = useRef(false)
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const suppressSelectionPopupUntilRef = useRef(0)
  const diagnosticsRef = useRef(diagnostics)
  const completionsRef = useRef(completions)
  const wrapCompartment = useRef(new Compartment())
  const themeCompartment = useRef(new Compartment())
  const phrasesCompartment = useRef(new Compartment())
  const onViewStateChangeRef = useRef(onViewStateChange)
  const initialViewStateRef = useRef(initialViewState)
  const viewStateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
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
    from: number
    to: number
  } | null>(null)

  onChangeRef.current = onChange
  onSaveRef.current = onSave
  onBlurRef.current = onBlur
  onFormatRef.current = onFormat
  onSyncRef.current = onSyncForward
  onQuoteRef.current = onQuoteSelection
  onQuoteSideRef.current = onQuoteSideChat
  onAnnotateRef.current = onAddAnnotation
  onTranslateRef.current = onTranslateSelection
  onDismissAttentionRef.current = onDismissAttention
  onFocusAnnotationRef.current = onFocusAnnotation
  syncKeybindingRef.current = syncKeybinding
  translationModeRef.current = translationMode
  workspaceRef.current = workspace
  filePathRef.current = filePath
  langRef.current = lang
  wordCompEnabledRef.current = wordCompletionEnabled
  wordCompSourceRef.current = wordCompletionSource
  wordAiModelKeyRef.current = wordCompletionAiModelKey
  aiEnabledRef.current = aiCompletionEnabled
  aiModelKeyRef.current = aiCompletionModelKey
  aiDebounceRef.current = aiCompletionDebounceMs
  annotationsRef.current = annotations
  attentionRef.current = attentionHighlight
  diagnosticsRef.current = diagnostics
  completionsRef.current = completions
  onViewStateChangeRef.current = onViewStateChange
  initialViewStateRef.current = initialViewState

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

    const recordUsedWord = (word: string, weight = 1): void => {
      const clean = word.trim()
      if (!/^[A-Za-z][A-Za-z'-]{2,28}$/.test(clean)) return
      const freqMap = userWordFreqRef.current
      if (freqMap) {
        recordClientWordUsage(freqMap, clean, weight)
        writeClientWordFreqMap(freqMap)
      }
      // Invalidate cached dictionary prefix lookups that match this word so next popup immediately promotes it
      const lower = clean.toLowerCase()
      for (const cachedPrefix of [...wordDictCacheRef.current.keys()]) {
        if (lower.startsWith(cachedPrefix)) {
          wordDictCacheRef.current.delete(cachedPrefix)
        }
      }
      void latexApi.dictionaryRecordUsage(clean, weight)
    }

    const completionSource = async (context: CompletionContext): Promise<CompletionResult | null> => {
      const comps = completionsRef.current
      const before = context.state.sliceDoc(Math.max(0, context.pos - 100), context.pos)

      const citeMatch = /\\(?:[a-z]*cite[a-z]*)(?:\[[^\]]*\])*\{([^}]*)$/.exec(before)
      if (citeMatch) {
        activeCompletionKindRef.current = 'latex'
        const part = citeMatch[1].split(',').pop() ?? ''
        return {
          from: context.pos - part.length,
          validFor: /^[^},]*$/,
          options: comps.citations.map((c): Completion => ({
            label: c.label,
            detail: c.detail,
            info: buildCompletionInfo(c.label, c.documentation || c.detail),
            type: 'variable',
          })),
        }
      }

      const refMatch = /\\(?:eq|page|auto|c|C|name|v)?ref\*?\{([^}]*)$/.exec(before)
      if (refMatch) {
        activeCompletionKindRef.current = 'latex'
        const part = refMatch[1].split(',').pop() ?? ''
        return {
          from: context.pos - part.length,
          validFor: /^[^},]*$/,
          options: comps.references.map((r): Completion => ({
            label: r.label,
            detail: r.detail,
            info: buildCompletionInfo(`\\ref{${r.label}}  (${r.detail ?? ''})`, r.documentation),
            type: 'constant',
          })),
        }
      }

      const envMatch = /\\(begin|end)\{([^}]*)$/.exec(before)
      if (envMatch) {
        activeCompletionKindRef.current = 'latex'
        const isBegin = envMatch[1] === 'begin'
        return {
          from: context.pos - envMatch[2].length,
          validFor: /^[^}]*$/,
          options: comps.environments.map((e): Completion => ({
            label: e.label,
            detail: e.packageName ? e.packageName : undefined,
            info: buildCompletionInfo(
              e.detail || `\\begin{${e.label}} ... \\end{${e.label}}`,
              e.documentation || `Environment ${e.label}.`,
            ),
            boost: e.boost ?? 0,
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
        activeCompletionKindRef.current = 'latex'
        const part = pkgMatch[1].split(',').pop() ?? ''
        return {
          from: context.pos - part.length,
          validFor: /^[^},]*$/,
          options: comps.packages.map((p): Completion => ({
            label: p.label,
            detail: p.detail,
            info: buildCompletionInfo(`\\usepackage{${p.label}}`, p.documentation || p.detail),
            type: 'namespace',
          })),
        }
      }

      const fileMatch = /\\(input|include|subfile|includegraphics|bibliography|addbibresource)\*?(?:\[[^\]]*\])?\{([^}]*)$/.exec(before)
      if (fileMatch) {
        activeCompletionKindRef.current = 'latex'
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
          validFor: /^[^},]*$/,
          options: sorted.map((f): Completion => ({
            label: f.label,
            detail: f.detail,
            info: buildCompletionInfo(f.label, f.documentation),
            type: 'text',
            boost: wantedDetails.has(f.detail ?? '') ? 20 : 0,
            apply: f.insertText ?? f.label,
          })),
        }
      }

      // Trigger immediately on bare `\` (0 or more chars after `\`), matching VS Code LaTeX-Workshop!
      const cmdMatch = /\\([a-zA-Z@*]*)$/.exec(before)
      if (cmdMatch) {
        activeCompletionKindRef.current = 'latex'
        return {
          from: context.pos - cmdMatch[1].length - 1,
          validFor: /^\\[a-zA-Z@*]*$/,
          options: comps.commands.map((c): Completion => ({
            label: c.label,
            detail: c.detail,
            info: buildCompletionInfo(c.detail || c.label, c.documentation),
            boost: c.boost ?? 0,
            type: 'function',
            apply: (view, _completion, from, to) => {
              applyCommandSnippet(view, c.insertText || c.label, from, to, Boolean(c.triggerSuggest) || /^\\includegraphics\*/.test(c.label))
            },
          })),
        }
      }

      // English Word Completion (Dictionary or AI contextual word candidates with definitions)
      if (wordCompEnabledRef.current) {
        const lineObj = context.state.doc.lineAt(context.pos)
        const lineBefore = lineObj.text.slice(0, context.pos - lineObj.from)
        if (/\\(?:label|documentclass|bibliographystyle|pagestyle|thispagestyle|newcommand|renewcommand|definecolor|color|textcolor|hypersetup)\{[^}]*$/.test(before)) {
          return null
        }
        if (!context.explicit && isInsideUnclosedInlineMath(lineBefore)) {
          return null
        }
        const wordMatch = /(?:^|[^\\A-Za-z])([A-Za-z]{2,28})$/.exec(lineBefore)
        if (wordMatch) {
          const typed = wordMatch[1]!
          if (!context.explicit && typed.length < 3) {
            return null
          }
          const wordFrom = context.pos - typed.length
          const source = wordCompSourceRef.current
          const curLang = langRef.current
          const ac = new AbortController()
          // For AI mode, abort stale in-flight requests immediately on further typing so
          // CodeMirror restarts cleanly for the latest prefix instead of blocking or discarding results.
          context.addEventListener('abort', () => ac.abort(), source === 'ai' ? { onDocChange: true } : undefined)

          if (source === 'ai') {
            const aroundStart = Math.max(0, wordFrom - 200)
            const aroundEnd = Math.min(context.state.doc.length, context.pos + 80)
            const beforeWord = context.state.sliceDoc(aroundStart, wordFrom)
            const afterWord = context.state.sliceDoc(context.pos, aroundEnd)
            const ctxSnippet = `${beforeWord}[${typed}]${afterWord}`
            const typedLower = typed.toLowerCase()
            const modelKey = wordAiModelKeyRef.current || aiModelKeyRef.current || ''

            const cachedHit = lookupClientWordAiCache(wordAiCacheRef.current, {
              modelKey,
              lang: curLang,
              beforeWord,
              afterWord,
              typedLower,
            })
            let items: DictionaryWordEntry[] | undefined = cachedHit?.items
            if (!items) {
              await new Promise<void>(resolve => {
                const t = setTimeout(resolve, context.explicit ? 0 : 180)
                ac.signal.addEventListener('abort', () => {
                  clearTimeout(t)
                  resolve()
                }, { once: true })
              })
              if (ac.signal.aborted || context.aborted) return null
              try {
                const res = await latexApi.dictionaryAiSuggest(
                  {
                    workspace: workspaceRef.current,
                    prefix: typed,
                    context: ctxSnippet,
                    beforeContext: beforeWord,
                    afterContext: afterWord,
                    lang: curLang,
                    limit: 7,
                  },
                  ac.signal,
                )
                if (ac.signal.aborted || context.aborted) return null
                items = res.items ?? []
                if (items.length > 0) {
                  storeClientWordAiCache(wordAiCacheRef.current, {
                    modelKey,
                    lang: curLang,
                    beforeWord,
                    afterWord,
                    typedLower,
                    items,
                  })
                }
              } catch {
                return null
              }
            }
            if (!items || items.length === 0) return null
            const rankedAiItems = userWordFreqRef.current
              ? rerankEntriesWithUserFrecency(items, userWordFreqRef.current)
              : items
            activeCompletionKindRef.current = 'word'
            return {
              from: wordFrom,
              filter: false,
              options: rankedAiItems.map((entry, idx): Completion => {
                const displayWord = preserveWordCase(typed, entry.word)
                return {
                  label: displayWord,
                  detail: summarizeWordDetail(entry),
                  info: buildWordCompletionInfo(displayWord, entry, curLang),
                  type: 'aiword',
                  boost: Math.max(-90, 95 - idx * 4),
                  apply: (view, _completion, from, to) => {
                    view.dispatch({
                      changes: { from, to, insert: displayWord },
                      selection: { anchor: from + displayWord.length },
                    })
                    recordUsedWord(displayWord, 3)
                  },
                }
              }),
            }
          }

          const lower = typed.toLowerCase()
          let items = wordDictCacheRef.current.get(lower)
          if (!items) {
            try {
              const res = await latexApi.dictionaryLookup(lower, 24, ac.signal)
              if (ac.signal.aborted || context.aborted) return null
              items = res.items ?? []
              wordDictCacheRef.current.set(lower, items)
              if (wordDictCacheRef.current.size > 120) {
                const firstKey = wordDictCacheRef.current.keys().next().value
                if (firstKey !== undefined) wordDictCacheRef.current.delete(firstKey)
              }
            } catch {
              return null
            }
          }

          const seenLower = new Set(items.map(i => i.word.toLowerCase()))
          const docWords = collectDocumentWords(context.state.doc.toString(), lower, seenLower, 5)
          const combinedRaw = [...items, ...docWords]
          const combined = userWordFreqRef.current
            ? rerankEntriesWithUserFrecency(combinedRaw, userWordFreqRef.current)
            : combinedRaw
          if (combined.length === 0) return null

          activeCompletionKindRef.current = 'word'
          return {
            from: wordFrom,
            // Preserve exact User Recent Frequency -> Dictionary Corpus Frequency order
            filter: false,
            options: combined.map((entry, idx): Completion => {
              const displayWord = preserveWordCase(typed, entry.word)
              const detailText = entry.translation || entry.definition
                ? summarizeWordDetail(entry)
                : (curLang === 'zh' ? '文中词汇' : 'In doc')
              return {
                label: displayWord,
                detail: detailText,
                info: buildWordCompletionInfo(displayWord, entry, curLang),
                type: 'word',
                boost: Math.max(-90, 95 - idx * 3),
                apply: (view, _completion, from, to) => {
                  view.dispatch({
                    changes: { from, to, insert: displayWord },
                    selection: { anchor: from + displayWord.length },
                  })
                  recordUsedWord(displayWord, 3)
                },
              }
            }),
          }
        }
      }

      return null
    }

    const updateAiAnchorFromView = (v: EditorView, targetPos?: number, compact = false): void => {
      const hostEl = hostRef.current
      if (!hostEl) return
      const pos = Math.max(0, Math.min(v.state.doc.length, targetPos ?? v.state.selection.main.head))
      const coords = v.coordsAtPos(pos)
      if (!coords) return
      const hostRect = hostEl.getBoundingClientRect()
      const relTop = coords.top - hostRect.top
      const relBottom = coords.bottom - hostRect.top
      const relLeft = coords.left - hostRect.left
      const pillHeight = compact ? 22 : 26
      const pillEstWidth = compact ? 28 : 236
      const showBelow = relTop < pillHeight + 8
      const top = showBelow
        ? Math.min(hostRect.height - pillHeight - 4, relBottom + 5)
        : Math.max(4, relTop - pillHeight - 5)
      const maxLeft = Math.max(8, hostRect.width - pillEstWidth)
      const left = Math.max(8, Math.min(maxLeft, relLeft))
      setAiAnchor({ top: Math.round(top), left: Math.round(left), below: showBelow })
    }

    const cancelPendingAiCompletion = (clearGhost = false, view?: EditorView): void => {
      if (aiTimerRef.current) {
        clearTimeout(aiTimerRef.current)
        aiTimerRef.current = null
      }
      if (aiAbortRef.current) {
        aiAbortRef.current.abort()
        aiAbortRef.current = null
      }
      aiTimerSeqRef.current++
      aiFlightSeqRef.current++
      if (clearGhost && view) {
        const curGhost = view.state.field(ghostTextField, false)
        if (curGhost) {
          view.dispatch({ effects: setGhostTextEffect.of(null) })
        }
      }
      if (aiStatusRef.current !== 'idle') {
        setAiStatus('idle')
        setAiErrorMsg(null)
        setAiAnchor(null)
      }
    }

    // Resolve generated keys against both the project index and unsaved edits before previewing them.
    const previewText = (view: EditorView, text: string) => text.replace(/(^|\n[ \t]*)\\label\{(fig:[a-zA-Z0-9_-]+)\}$/, (_match, indent: string, base: string) => {
      const used = new Set(completionsRef.current.references.map(r => r.label))
      for (const [, key] of view.state.doc.toString().matchAll(/%[^\n]*|\\label\s*\{([^{}]+)\}|\\./g)) {
        if (key) used.add(key)
      }
      let key = base
      for (let n = 2; used.has(key); n++) key = `${base}-${n}`
      return `${indent}\\label{${key}}`
    })

    const scheduleAiCompletion = (
      view: EditorView,
      immediate = false,
      editMeta?: { insertedText?: string; insertedLength?: number; deletedLength?: number; isDeleteOrUndo?: boolean },
    ): void => {
      if (aiTimerRef.current) {
        clearTimeout(aiTimerRef.current)
        aiTimerRef.current = null
      }
      if (aiAbortRef.current) {
        aiAbortRef.current.abort()
        aiAbortRef.current = null
        aiFlightSeqRef.current++
        setAiStatus('idle')
        setAiAnchor(null)
      }
      if (!aiEnabledRef.current || !workspaceRef.current) return
      const sel = view.state.selection.main
      if (!sel.empty) return
      const isLatexPopupOpen = completionStatus(view.state) !== null && activeCompletionKindRef.current === 'latex'
      if (!immediate && isLatexPopupOpen) return

      const snapPos = sel.from
      const docLen = view.state.doc.length
      const line = view.state.doc.lineAt(snapPos)
      const beforeOnLine = line.text.slice(0, snapPos - line.from)
      const afterOnLine = line.text.slice(snapPos - line.from)
      const prefix = view.state.sliceDoc(Math.max(0, snapPos - INLINE_BEFORE), snapPos)
      const suffix = view.state.sliceDoc(snapPos, Math.min(docLen, snapPos + INLINE_AFTER))

      if (
        !shouldAutoTriggerAiCompletion({
          immediate,
          isDeleteOrUndo: editMeta?.isDeleteOrUndo,
          insertedLength: editMeta?.insertedLength ?? (immediate ? 1 : 1),
          deletedLength: editMeta?.deletedLength ?? 0,
          prefix,
          beforeOnLine,
          afterOnLine,
        })
      ) {
        if (editMeta?.isDeleteOrUndo || ((editMeta?.insertedLength ?? 1) === 0 && (editMeta?.deletedLength ?? 0) > 0)) {
          cancelPendingAiCompletion(true, view)
        }
        return
      }

      // Instant 0ms context cache hit (exact match, prefix continuation, or exact-match suppression)
      const activeModelKey = aiModelKeyRef.current || ''
      const cached = lookupClientInlineAiCache(aiCacheRef.current, {
        modelKey: activeModelKey,
        prefix,
        suffix,
      })
      if (cached) {
        if (cached.kind === 'exhausted' && !immediate) {
          if (aiStatusRef.current !== 'idle') {
            setAiStatus('idle')
            setAiAnchor(null)
          }
          return
        }
        if (cached.completion) {
          // A cache hit can occur inside CodeMirror's update listener, which cannot dispatch recursively.
          const seq = ++aiTimerSeqRef.current
          const doc = view.state.doc
          queueMicrotask(() => {
            if (viewRef.current !== view || seq !== aiTimerSeqRef.current || view.state.doc !== doc || !view.state.selection.main.eq(sel)) return
            view.dispatch({ effects: setGhostTextEffect.of({ pos: snapPos, text: previewText(view, cached.completion) }) })
            setAiStatus('active')
            setAiErrorMsg(null)
            updateAiAnchorFromView(view, snapPos, false)
          })
          return
        }
      }

      const baseDelay = Math.max(120, Math.min(1800, aiDebounceRef.current || 220))
      const insertedTxt = editMeta?.insertedText ?? ''
      const isNaturalBoundary = /[\s.,;:}\]$。，；：\n]$/.test(insertedTxt)
      const delay = immediate ? 0 : (isNaturalBoundary ? Math.max(120, Math.round(baseDelay * 0.75)) : baseDelay)
      const wsPath = workspaceRef.current
      const fPath = filePathRef.current
      const timerSeq = ++aiTimerSeqRef.current

      aiTimerRef.current = setTimeout(() => {
        aiTimerRef.current = null
        const activeView = viewRef.current
        if (!activeView || !aiEnabledRef.current || aiTimerSeqRef.current !== timerSeq) return
        if (!activeView.state.selection.main.empty) return
        if (!immediate && completionStatus(activeView.state) !== null && activeCompletionKindRef.current === 'latex') {
          return
        }

        const firePos = activeView.state.selection.main.head
        const fireDocLen = activeView.state.doc.length
        const fireLine = activeView.state.doc.lineAt(firePos)
        const fireBefore = fireLine.text.slice(0, firePos - fireLine.from)
        const fireAfter = fireLine.text.slice(firePos - fireLine.from)
        const firePrefix = activeView.state.sliceDoc(Math.max(0, firePos - INLINE_BEFORE), firePos)
        const fireSuffix = activeView.state.sliceDoc(firePos, Math.min(fireDocLen, firePos + INLINE_AFTER))
        if (
          !immediate &&
          !shouldAutoTriggerAiCompletion({
            immediate: false,
            insertedLength: 1,
            deletedLength: 0,
            prefix: firePrefix,
            beforeOnLine: fireBefore,
            afterOnLine: fireAfter,
          })
        ) {
          return
        }
        const fireModelKey = aiModelKeyRef.current || ''
        const fireCached = lookupClientInlineAiCache(aiCacheRef.current, {
          modelKey: fireModelKey,
          prefix: firePrefix,
          suffix: fireSuffix,
        })
        if (fireCached) {
          if (fireCached.kind === 'exhausted' && !immediate) {
            if (aiStatusRef.current !== 'idle') {
              setAiStatus('idle')
              setAiAnchor(null)
            }
            return
          }
          if (fireCached.completion) {
            activeView.dispatch({ effects: setGhostTextEffect.of({ pos: firePos, text: previewText(activeView, fireCached.completion) }) })
            setAiStatus('active')
            setAiErrorMsg(null)
            updateAiAnchorFromView(activeView, firePos, false)
            return
          }
        }

        if (aiAbortRef.current) {
          aiAbortRef.current.abort()
        }
        const flightSeq = ++aiFlightSeqRef.current
        const ac = new AbortController()
        aiAbortRef.current = ac
        setAiStatus('loading')
        setAiErrorMsg(null)
        updateAiAnchorFromView(activeView, firePos, true)

        let finished = false
        const live = () => !ac.signal.aborted && aiFlightSeqRef.current === flightSeq && viewRef.current === activeView
        const withdraw = () => {
          if (activeView.state.field(ghostTextField, false)?.pending) {
            activeView.dispatch({ effects: setGhostTextEffect.of(null) })
          }
          setAiStatus('idle')
          setAiAnchor(null)
        }
        const reportError = (message: string) => {
          withdraw()
          setAiStatus('error')
          setAiErrorMsg(message)
          updateAiAnchorFromView(activeView, firePos, false)
          if (aiErrorTimerRef.current) clearTimeout(aiErrorTimerRef.current)
          aiErrorTimerRef.current = setTimeout(() => {
            if (live()) withdraw()
          }, 4000)
        }
        void latexApi.aiCompleteStream(
          {
            workspace: wsPath, file: fPath, prefix: firePrefix, suffix: fireSuffix,
            line: fireLine.number, column: firePos - fireLine.from, immediate,
          },
          frame => {
            if (!live() || finished) return
            finished = !!frame.done || !!frame.error || !!frame.disabled
            if (frame.error) return reportError(frame.error)
            const sel = activeView.state.selection.main
            const inserted = activeView.state.sliceDoc(firePos, Math.max(sel.head, firePos))
            if (!sel.empty || sel.head < firePos || !frame.completion || !frame.completion.startsWith(inserted) ||
                activeView.state.sliceDoc(Math.max(0, firePos - INLINE_BEFORE), firePos) !== firePrefix ||
                activeView.state.sliceDoc(sel.head, Math.min(activeView.state.doc.length, sel.head + INLINE_AFTER)) !== fireSuffix) {
              withdraw()
              return
            }
            const text = previewText(activeView, frame.completion.slice(inserted.length))
            if (!text) return withdraw()
            activeView.dispatch({ effects: setGhostTextEffect.of({ pos: sel.head, text, pending: !finished }) })
            setAiStatus(finished ? 'active' : 'loading')
            updateAiAnchorFromView(activeView, sel.head, !finished)
            if (frame.done && !frame.completion.startsWith('\\caption{}')) {
              storeClientInlineAiCache(aiCacheRef.current, {
                modelKey: fireModelKey, prefix: firePrefix, suffix: fireSuffix, completion: frame.completion,
              })
            }
          },
          ac.signal,
        ).then(() => {
          if (live() && !finished) withdraw()
        }).catch(err => {
          if (live()) reportError(err instanceof Error ? err.message : String(err))
        }).finally(() => {
          if (aiAbortRef.current === ac) aiAbortRef.current = null
        })
      }, delay)
    }

    requestAiCompletionRef.current = scheduleAiCompletion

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
        lintGutter(),
        todoHighlightPlugin,
        attentionField,
        translatedHighlightField,
        annotationsField,
        ghostTextField,
        commandFields,
        optionalArguments,
        wrapCompartment.current.of(wordWrap ? EditorView.lineWrapping : []),
        themeCompartment.current.of(buildEditorTheme(fontSize, fontFamily)),
        phrasesCompartment.current.of(buildSearchPhrases(lang)),
        Prec.highest(
          keymap.of([
            {
              key: 'Tab',
              run: view => {
                const compOpen = completionStatus(view.state) !== null
                if (compOpen && activeCompletionKindRef.current === 'latex') {
                  // A newly opened picker can decline Tab during its interaction delay. Never indent instead.
                  acceptCompletion(view)
                  return true
                }
                const ghost = view.state.field(ghostTextField, false)
                if (ghost?.pending && !compOpen) return true
                if (ghost && ghost.text && !ghost.pending) {
                  if (compOpen) closeCompletion(view)
                  view.dispatch({
                    changes: { from: ghost.pos, to: ghost.pos, insert: ghost.text },
                    selection: { anchor: acceptedCaret(ghost) },
                    effects: setGhostTextEffect.of(null),
                  })
                  setAiStatus('idle')
                  setAiAnchor(null)
                  return true
                }
                if (moveArgument(view, 1)) return true
                if (compOpen) {
                  return acceptCompletion(view)
                }
                return false
              },
            },
            {
              key: 'Shift-Tab',
              run: view => moveArgument(view, -1),
            },
            {
              key: 'Mod-ArrowRight',
              run: view => {
                if (completionStatus(view.state) !== null && activeCompletionKindRef.current === 'latex') return false
                const ghost = view.state.field(ghostTextField, false)
                if (!ghost || !ghost.text || ghost.pending) return false
                const word = nextWordChunk(ghost.text)
                const rest = ghost.text.slice(word.length)
                view.dispatch({
                  changes: { from: ghost.pos, to: ghost.pos, insert: word },
                  selection: { anchor: ghost.pos + word.length },
                  effects: setGhostTextEffect.of(rest ? { pos: ghost.pos + word.length, text: rest } : null),
                })
                setAiStatus(rest ? 'active' : 'idle')
                if (rest) {
                  updateAiAnchorFromView(view, ghost.pos + word.length, false)
                } else {
                  setAiAnchor(null)
                }
                return true
              },
            },
            {
              key: 'Escape',
              run: view => {
                const ghost = view.state.field(ghostTextField, false)
                const dismissed = dismissArguments(view)
                if (!ghost && aiStatusRef.current !== 'loading') return dismissed
                cancelPendingAiCompletion(true, view)
                return true
              },
            },
            {
              key: 'Alt-\\',
              run: view => {
                if (!aiEnabledRef.current) return false
                scheduleAiCompletion(view, true)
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
        autocompletion({
          override: [completionSource],
          activateOnTyping: true,
          maxRenderedOptions: 60,
          icons: true,
          defaultKeymap: true,
        }),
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
            // Re-evaluate floating selection popup after browser/CodeMirror finalizes word/line selection
            requestAnimationFrame(() => {
              if (viewRef.current === view) {
                refreshSelectionPopup(view)
              }
            })
            if (syncKeybindingRef.current !== 'double-click' || !onSyncRef.current) return false
            const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
            if (pos === null) return false
            const line = view.state.doc.lineAt(pos)
            onSyncRef.current(line.number, pos - line.from)
            return false
          },
          mouseup: (event, view) => {
            requestAnimationFrame(() => {
              if (viewRef.current !== view) return
              refreshSelectionPopup(view)
              if (
                translationModeRef.current &&
                event.button === 0 &&
                !event.ctrlKey &&
                !event.metaKey &&
                onTranslateRef.current
              ) {
                const sel = view.state.selection.main
                if (!sel.empty) {
                  const rawSelected = view.state.sliceDoc(sel.from, sel.to)
                  const text = rawSelected.trim()
                  if (text.length >= 1) {
                    const effectiveEnd = sel.to > sel.from && rawSelected.endsWith('\n') ? sel.to - 1 : sel.to
                    const startLine = view.state.doc.lineAt(sel.from).number
                    const endLine = view.state.doc.lineAt(Math.max(sel.from, effectiveEnd)).number
                    onTranslateRef.current({ text, startLine, endLine, from: sel.from, to: effectiveEnd })
                  }
                } else {
                  const curLine = view.state.doc.lineAt(sel.head)
                  const block = extractEditorLatexParagraph(view.state.doc, curLine.number)
                  if (block) {
                    onTranslateRef.current({
                      text: block.text,
                      startLine: block.startLine,
                      endLine: block.endLine,
                    })
                  }
                }
              }
            })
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
              const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
              const vh = typeof window !== 'undefined' ? window.innerHeight : 800
              const rawTop = event.clientY + 14
              const top = rawTop + 120 > vh ? Math.max(8, event.clientY - 120) : Math.max(8, rawTop)
              const left = Math.max(8, Math.min(Math.max(8, vw - 344), contentRect.left + 6))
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
          scroll: (_event, view) => {
            setNoteHover(null)
            setSelectionPopup(null)
            scheduleViewStateEmit(view)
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
            setAiStatus('idle')
            setAiAnchor(null)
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

            // Measure exact edit characteristics so we distinguish genuine typing from Delete/Undo
            let insertedText = ''
            let insertedLength = 0
            let deletedLength = 0
            let changeCount = 0
            let firstChangeFromA = -1
            let firstChangeToA = -1
            update.changes.iterChanges((fA, tA, _fB, _tB, ins) => {
              changeCount++
              deletedLength += Math.max(0, tA - fA)
              const s = ins.toString()
              insertedLength += s.length
              if (changeCount === 1) {
                insertedText = s
                firstChangeFromA = fA
                firstChangeToA = tA
              }
            })
            const isDeleteOrUndo = update.transactions.some(
              tr =>
                tr.isUserEvent('delete') ||
                tr.isUserEvent('undo') ||
                tr.isUserEvent('redo') ||
                tr.effects.some(e => e.is(setGhostTextEffect) && e.value === null),
            )

            // Record completed English words typed naturally (e.g. followed by space/punctuation) for recent-frequency boost
            if (
              wordCompEnabledRef.current &&
              changeCount === 1 &&
              deletedLength === 0 &&
              insertedLength === 1 &&
              /^[\s.,;:!?)}\]]$/.test(insertedText) &&
              firstChangeFromA > 0
            ) {
              const beforeDelim = update.startState.sliceDoc(Math.max(0, firstChangeFromA - 32), firstChangeFromA)
              const finishedWordMatch = /(?:^|[^\\A-Za-z])([A-Za-z]{3,28})$/.exec(beforeDelim)
              if (finishedWordMatch?.[1]) {
                recordUsedWord(finishedWordMatch[1], 1)
              }
            }

            // Instant zero-char LaTeX autocomplete trigger when typing `\`, `{`, `,`, or `/`
            const sel = update.state.selection.main
            if (sel.empty && completionStatus(update.state) === null) {
              if (changeCount === 1 && (insertedText === '\\' || insertedText === '{' || insertedText === ',' || insertedText === '/')) {
                const before = update.state.sliceDoc(Math.max(0, sel.from - 60), sel.from)
                const shouldOpenBasic =
                  insertedText === '\\' ||
                  /\\(?:begin|end|[a-z]*cite[a-z]*|(?:eq|page|auto|c|C|name|v)?ref\*?|usepackage|RequirePackage|input|include|subfile|includegraphics|bibliography|addbibresource)(?:\[[^\]]*\])*\{[^}]*$/.test(before)
                if (shouldOpenBasic) {
                  queueMicrotask(() => {
                    if (viewRef.current) startCompletion(viewRef.current)
                  })
                }
              }
            }

            // If user typed characters matching active ghost prediction (partially or completely),
            // NEVER trigger a redundant AI re-prediction until user types genuinely new content!
            const prevGhost = update.startState.field(ghostTextField, false)
            const currentGhost = update.state.field(ghostTextField, false)
            const matchedPrevGhost = Boolean(
              prevGhost &&
              prevGhost.text &&
              changeCount === 1 &&
              deletedLength === 0 &&
              firstChangeFromA === prevGhost.pos &&
              firstChangeToA === prevGhost.pos &&
              insertedText.length > 0 &&
              prevGhost.text.startsWith(insertedText),
            )

            if (currentGhost && currentGhost.text) {
              if (aiTimerRef.current) {
                clearTimeout(aiTimerRef.current)
                aiTimerRef.current = null
                aiTimerSeqRef.current++
              }
              setAiStatus(currentGhost.pending ? 'loading' : 'active')
              updateAiAnchorFromView(update.view, currentGhost.pos, !!currentGhost.pending)
            } else if (matchedPrevGhost) {
              // User just finished typing the exact end of the AI prediction — wait for new input!
              cancelPendingAiCompletion(false)
              setAiStatus('idle')
              setAiAnchor(null)
            } else if (update.state.field(commandFields) || isDeleteOrUndo || (insertedLength === 0 && deletedLength > 0)) {
              cancelPendingAiCompletion(false)
            } else {
              scheduleAiCompletion(update.view, false, {
                insertedText,
                insertedLength,
                deletedLength,
                isDeleteOrUndo,
              })
            }
          } else if (update.selectionSet) {
            const currentGhost = update.state.field(ghostTextField, false)
            if (!currentGhost) {
              if (aiAbortRef.current || aiTimerRef.current || aiStatusRef.current === 'loading') {
                cancelPendingAiCompletion(false)
              } else if (aiStatusRef.current === 'active') {
                setAiStatus('idle')
                setAiAnchor(null)
              }
            } else {
              updateAiAnchorFromView(update.view, currentGhost.pos)
            }
          }
          if (completionStatus(update.state) === null) {
            activeCompletionKindRef.current = null
          }
          if ((update.viewportChanged || update.geometryChanged) && aiStatusRef.current !== 'idle') {
            updateAiAnchorFromView(update.view, undefined, aiStatusRef.current === 'loading')
          }
          if (update.selectionSet || update.docChanged || update.viewportChanged) {
            refreshSelectionPopup(update.view)
          }
          if (update.selectionSet && !applyingExternal.current) {
            scheduleViewStateEmit(update.view)
          }
        }),
      ],
    })

    const emitCurrentViewState = (v: EditorView): void => {
      if (!onViewStateChangeRef.current) return
      const head = v.state.selection.main.head
      const lineObj = v.state.doc.lineAt(head)
      onViewStateChangeRef.current({
        line: lineObj.number,
        col: Math.max(0, head - lineObj.from),
        scrollTop: Math.max(0, Math.round(v.scrollDOM.scrollTop)),
        scrollLeft: Math.max(0, Math.round(v.scrollDOM.scrollLeft)),
      })
    }

    const scheduleViewStateEmit = (v: EditorView): void => {
      if (!onViewStateChangeRef.current) return
      if (viewStateTimerRef.current) clearTimeout(viewStateTimerRef.current)
      viewStateTimerRef.current = setTimeout(() => {
        viewStateTimerRef.current = null
        if (viewRef.current === v) {
          emitCurrentViewState(v)
        }
      }, 220)
    }

    const refreshSelectionPopup = (v: EditorView): void => {
      if (Date.now() < suppressSelectionPopupUntilRef.current) {
        setSelectionPopup(null)
        return
      }
      const sel = v.state.selection.main
      if (sel.empty || (!onQuoteRef.current && !onQuoteSideRef.current && !onAnnotateRef.current && !onTranslateRef.current)) {
        setSelectionPopup(null)
        return
      }
      const rawSelected = v.state.sliceDoc(sel.from, sel.to)
      const text = rawSelected.trim()
      if (text.length < 1) {
        setSelectionPopup(null)
        return
      }
      // When triple-clicking a whole line, sel.to sits at col 0 of the next line after '\n'.
      // Anchor at sel.to - 1 so coordinates and endLine match the actually selected line!
      const effectiveEnd = sel.to > sel.from && rawSelected.endsWith('\n') ? sel.to - 1 : sel.to
      const endCoords = v.coordsAtPos(effectiveEnd) ?? v.coordsAtPos(sel.from)
      const startCoords = v.coordsAtPos(sel.from) ?? endCoords
      if (!endCoords || !startCoords) {
        setSelectionPopup(null)
        return
      }
      const startLine = v.state.doc.lineAt(sel.from).number
      const endLine = v.state.doc.lineAt(Math.max(sel.from, effectiveEnd)).number
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800
      const estWidth = 372
      const barHeight = 34
      const preferTop = endCoords.bottom + 8
      const top = preferTop + barHeight > vh - 8
        ? Math.max(8, startCoords.top - barHeight - 8)
        : Math.max(8, preferTop)
      const anchorX = Math.min(startCoords.left, endCoords.left)
      const left = Math.max(8, Math.min(Math.max(8, vw - estWidth - 8), anchorX))
      setSelectionPopup({ top, left, text, startLine, endLine, from: sel.from, to: effectiveEnd })
    }

    const view = new EditorView({ state, parent: container })
    viewRef.current = view

    const onEditorScroll = (): void => {
      if (aiStatusRef.current !== 'idle') {
        updateAiAnchorFromView(view, undefined, aiStatusRef.current === 'loading')
      }
    }
    view.scrollDOM.addEventListener('scroll', onEditorScroll, { passive: true })

    // Restore persisted cursor & scroll position for this file when no explicit jumpTo is pending
    const savedPos = initialViewStateRef.current
    if (savedPos && !jumpTo) {
      requestAnimationFrame(() => {
        if (viewRef.current !== view) return
        try {
          const lineNum = Math.max(1, Math.min(view.state.doc.lines, savedPos.line || 1))
          const lineObj = view.state.doc.line(lineNum)
          const pos = Math.min(lineObj.to, lineObj.from + Math.max(0, savedPos.col || 0))
          applyingExternal.current = true
          view.dispatch({ selection: { anchor: pos } })
          applyingExternal.current = false
          if (typeof savedPos.scrollTop === 'number' && savedPos.scrollTop > 0) {
            view.scrollDOM.scrollTop = savedPos.scrollTop
          } else if (lineNum > 1) {
            view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
          }
          if (typeof savedPos.scrollLeft === 'number' && savedPos.scrollLeft > 0) {
            view.scrollDOM.scrollLeft = savedPos.scrollLeft
          }
        } catch {
          applyingExternal.current = false
        }
      })
    }

    return () => {
      if (viewStateTimerRef.current) {
        clearTimeout(viewStateTimerRef.current)
        viewStateTimerRef.current = null
      }
      emitCurrentViewState(view)
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
      if (aiTimerRef.current) clearTimeout(aiTimerRef.current)
      if (aiErrorTimerRef.current) clearTimeout(aiErrorTimerRef.current)
      if (aiAbortRef.current) aiAbortRef.current.abort()
      flashingRef.current = false
      view.scrollDOM.removeEventListener('scroll', onEditorScroll)
      view.destroy()
      viewRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath])

  useEffect(() => {
    if (aiTimerRef.current) clearTimeout(aiTimerRef.current)
    aiTimerRef.current = null
    aiAbortRef.current?.abort()
    aiAbortRef.current = null
    aiFlightSeqRef.current++
    const view = viewRef.current
    if (view?.state.field(ghostTextField, false)) view.dispatch({ effects: setGhostTextEffect.of(null) })
    setAiStatus('idle')
    setAiAnchor(null)
  }, [aiCompletionEnabled, aiCompletionModelKey])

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
        themeCompartment.current.reconfigure(buildEditorTheme(fontSize, fontFamily)),
        phrasesCompartment.current.reconfigure(buildSearchPhrases(lang)),
      ],
    })
  }, [fontSize, fontFamily, wordWrap, lang])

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

  // Apply translated source highlight (character mark or paragraph lines)
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: setTranslatedHighlightEffect.of(translatedHighlight ?? null),
    })
  }, [translatedHighlight, filePath])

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

  useEffect(() => {
    if (!headingMenuOpen) return
    const onDown = (ev: MouseEvent): void => {
      if (headingMenuRef.current && !headingMenuRef.current.contains(ev.target as Node)) {
        setHeadingMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [headingMenuOpen])

  const wrapSelection = (before: string, after: string, placeholder = '', openComp = false): void => {
    const view = viewRef.current
    if (!view) return
    const sel = view.state.selection.main
    const chosen = sel.empty ? placeholder : view.state.sliceDoc(sel.from, sel.to)
    const inserted = `${before}${chosen}${after}`
    const anchor = sel.empty ? sel.from + before.length : sel.from + before.length + chosen.length
    const head = sel.empty ? anchor + placeholder.length : anchor
    view.dispatch({
      changes: { from: sel.from, to: sel.to, insert: inserted },
      selection: { anchor, head },
    })
    view.focus()
    if (openComp) {
      queueMicrotask(() => startCompletion(view))
    }
  }

  const toggleLatexComment = (): void => {
    const view = viewRef.current
    if (!view) return
    const sel = view.state.selection.main
    const startLine = view.state.doc.lineAt(sel.from).number
    const endLine = view.state.doc.lineAt(sel.to).number
    const lineObjs = []
    for (let ln = startLine; ln <= endLine; ln++) {
      lineObjs.push(view.state.doc.line(ln))
    }
    const allCommented = lineObjs.every(l => /^\s*%/.test(l.text))
    const changes = lineObjs.map(l => {
      if (allCommented) {
        const m = /^(\s*)%\s?/.exec(l.text)
        return m ? { from: l.from + m[1]!.length, to: l.from + m[0].length, insert: '' } : { from: l.from, to: l.from, insert: '' }
      }
      return { from: l.from, to: l.from, insert: '% ' }
    })
    view.dispatch({ changes })
    view.focus()
  }

  const isZh = lang === 'zh'

  return (
    <div
      className="dsh-lw-editor-shell"
      onMouseLeave={() => setNoteHover(null)}
    >
      {showToolbar ? (
        <div className="dsh-lw-format-bar" role="toolbar" aria-label={isZh ? 'LaTeX 样式编辑栏' : 'LaTeX Formatting Toolbar'}>
          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => { ev.preventDefault(); const v = viewRef.current; if (v) { undo(v); v.focus() } }}
            title={isZh ? '撤销 (⌘Z)' : 'Undo'}
          >
            <Undo2 size={13} />
          </button>
          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => { ev.preventDefault(); const v = viewRef.current; if (v) { redo(v); v.focus() } }}
            title={isZh ? '重做 (⇧⌘Z)' : 'Redo'}
          >
            <Redo2 size={13} />
          </button>

          <span className="dsh-lw-fmt-sep" />

          <div className="dsh-lw-fmt-dropdown" ref={headingMenuRef}>
            <button
              type="button"
              className={`dsh-lw-fmt-btn wide ${headingMenuOpen ? 'active' : ''}`}
              onMouseDown={ev => { ev.preventDefault(); setHeadingMenuOpen(v => !v) }}
              title={isZh ? '插入章节标题' : 'Insert Heading'}
            >
              <Type size={13} />
              <ChevronDown size={10} />
            </button>
            {headingMenuOpen ? (
              <div className="dsh-lw-fmt-menu">
                {[
                  { cmd: '\\section{', label: isZh ? '一级标题 (\\section)' : '\\section{}' },
                  { cmd: '\\subsection{', label: isZh ? '二级标题 (\\subsection)' : '\\subsection{}' },
                  { cmd: '\\subsubsection{', label: isZh ? '三级标题 (\\subsubsection)' : '\\subsubsection{}' },
                  { cmd: '\\paragraph{', label: isZh ? '段落标题 (\\paragraph)' : '\\paragraph{}' },
                ].map(item => (
                  <button
                    key={item.cmd}
                    type="button"
                    className="dsh-lw-fmt-menu-item"
                    onMouseDown={ev => {
                      ev.preventDefault()
                      setHeadingMenuOpen(false)
                      wrapSelection(item.cmd, '}')
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => { ev.preventDefault(); wrapSelection('\\textbf{', '}') }}
            title={isZh ? '加粗 \\textbf{}' : 'Bold \\textbf{}'}
          >
            <Bold size={13} />
          </button>
          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => { ev.preventDefault(); wrapSelection('\\textit{', '}') }}
            title={isZh ? '斜体 \\textit{}' : 'Italic \\textit{}'}
          >
            <Italic size={13} />
          </button>
          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => { ev.preventDefault(); wrapSelection('$', '$') }}
            title={isZh ? '行内公式 $...$' : 'Inline Math $...$'}
          >
            <span style={{ fontFamily: 'ui-serif, Georgia, serif', fontSize: 13, fontWeight: 600 }}>$</span>
          </button>
          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => { ev.preventDefault(); wrapSelection('\\begin{equation}\n  ', '\n\\end{equation}') }}
            title={isZh ? '独立公式环境 (equation)' : 'Display Equation'}
          >
            <Sigma size={13} />
          </button>

          <span className="dsh-lw-fmt-sep" />

          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => { ev.preventDefault(); wrapSelection('\\cite{', '}', '', true) }}
            title={isZh ? '插入文献引用 \\cite{}' : 'Insert Citation \\cite{}'}
          >
            <AtSign size={13} />
          </button>
          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => { ev.preventDefault(); wrapSelection('\\ref{', '}', '', true) }}
            title={isZh ? '插入交叉引用 \\ref{}' : 'Insert Cross-Reference \\ref{}'}
          >
            <Hash size={13} />
          </button>
          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => { ev.preventDefault(); wrapSelection('\\href{https://}{', '}') }}
            title={isZh ? '插入超链接 \\href{}{}' : 'Insert Link \\href{}{}'}
          >
            <Link2 size={13} />
          </button>
          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => {
              ev.preventDefault()
              wrapSelection('\\begin{figure}[t]\n  \\centering\n  \\includegraphics[width=\\linewidth]{', '}\n  \\caption{}\n  \\label{fig:}\n\\end{figure}', '', true)
            }}
            title={isZh ? '插入图片环境 (figure)' : 'Insert Figure'}
          >
            <ImageIcon size={13} />
          </button>
          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => {
              ev.preventDefault()
              wrapSelection('\\begin{table}[t]\n  \\centering\n  \\caption{', '}\n  \\label{tab:}\n  \\begin{tabular}{lcc}\n    \\toprule\n    Method & Metric A & Metric B \\\\\n    \\midrule\n    Ours & 0.0 & 0.0 \\\\\n    \\bottomrule\n  \\end{tabular}\n\\end{table}')
            }}
            title={isZh ? '插入三线表环境 (table)' : 'Insert Table'}
          >
            <Table2 size={13} />
          </button>
          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => { ev.preventDefault(); wrapSelection('\\begin{itemize}\n  \\item ', '\n\\end{itemize}') }}
            title={isZh ? '无序列表 (itemize)' : 'Bulleted List'}
          >
            <List size={13} />
          </button>
          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => { ev.preventDefault(); wrapSelection('\\begin{enumerate}\n  \\item ', '\n\\end{enumerate}') }}
            title={isZh ? '有序列表 (enumerate)' : 'Numbered List'}
          >
            <ListOrdered size={13} />
          </button>
          <button
            type="button"
            className="dsh-lw-fmt-btn"
            onMouseDown={ev => { ev.preventDefault(); toggleLatexComment() }}
            title={isZh ? '注释 / 取消注释选中行 (%)' : 'Toggle Line Comment (%)'}
          >
            <Percent size={12} />
          </button>

          <div className="dsh-lw-fmt-spacer" />

          {onFormat ? (
            <button
              type="button"
              className="dsh-lw-fmt-btn"
              onMouseDown={ev => { ev.preventDefault(); onFormat() }}
              title={isZh ? '格式化当前 LaTeX 文档' : 'Format Document'}
            >
              <Wand2 size={13} />
            </button>
          ) : null}
        </div>
      ) : null}

      <div
        ref={hostRef}
        className={`dsh-lw-editor-wrap ${translationMode ? 'dsh-lw-editor-translate-mode' : ''}`}
        style={{ position: 'relative' }}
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

      {selectionPopup && (onQuoteSelection || onQuoteSideChat || onAddAnnotation || onTranslateSelection) ? (
        <div
          className="dsh-lw-quote-bar"
          style={{ top: selectionPopup.top, left: selectionPopup.left }}
        >
          {onQuoteSelection ? (
            <button
              type="button"
              className="dsh-lw-quote-bar-btn"
              title={isZh ? '将选中内容引用到主对话输入框' : 'Quote selection to main chat composer'}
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
              <span>{isZh ? '引用到对话' : 'Quote'}</span>
            </button>
          ) : null}
          {onQuoteSelection && onQuoteSideChat ? <span className="dsh-lw-quote-bar-sep" /> : null}
          {onQuoteSideChat ? (
            <button
              type="button"
              className="dsh-lw-quote-bar-btn"
              title={isZh ? '将选中内容引用到侧边聊天' : 'Quote selection to side chat'}
              onMouseDown={ev => {
                ev.preventDefault()
                onQuoteSideChat({
                  text: selectionPopup.text,
                  startLine: selectionPopup.startLine,
                  endLine: selectionPopup.endLine,
                })
                setSelectionPopup(null)
              }}
            >
              <MessagesSquare size={13} />
              <span>{isZh ? '引用到侧边聊天' : 'Side Chat'}</span>
            </button>
          ) : null}
          {(onQuoteSelection || onQuoteSideChat) && onAddAnnotation ? <span className="dsh-lw-quote-bar-sep" /> : null}
          {onAddAnnotation ? (
            <button
              type="button"
              className="dsh-lw-quote-bar-btn"
              title={isZh ? '为选中内容添加仅存插件的审阅备注' : 'Add plugin-only review note'}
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
              <span>{isZh ? '添加备注' : 'Note'}</span>
            </button>
          ) : null}
          {(onQuoteSelection || onQuoteSideChat || onAddAnnotation) && onTranslateSelection ? <span className="dsh-lw-quote-bar-sep" /> : null}
          {onTranslateSelection ? (
            <button
              type="button"
              className="dsh-lw-quote-bar-btn"
              title={isZh ? '翻译选中内容并渲染 LaTeX 公式' : 'Translate selected LaTeX with math rendering'}
              onMouseDown={ev => {
                ev.preventDefault()
                onTranslateSelection({
                  text: selectionPopup.text,
                  startLine: selectionPopup.startLine,
                  endLine: selectionPopup.endLine,
                  from: selectionPopup.from,
                  to: selectionPopup.to,
                })
                setSelectionPopup(null)
              }}
            >
              <Languages size={13} />
              <span>{isZh ? '翻译' : 'Translate'}</span>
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

      {aiCompletionEnabled && aiStatus !== 'idle' ? (
        <div
          className={`dsh-lw-ai-ghost-pill ${aiStatus} ${aiStatus === 'loading' ? 'icon-only' : ''} ${aiAnchor ? 'anchored' : ''} ${aiAnchor?.below ? 'below' : 'above'}`}
          style={aiAnchor ? { top: aiAnchor.top, left: aiAnchor.left } : undefined}
          title={
            aiStatus === 'loading'
              ? (lang === 'zh' ? 'AI 补全生成中…' : 'AI suggesting…')
              : (aiErrorMsg ?? undefined)
          }
          onMouseDown={ev => ev.preventDefault()}
        >
          {aiStatus === 'loading' ? (
            <span className="dsh-lw-ai-icon-loader" aria-hidden="true">
              <Sparkles size={12} className="dsh-lw-ai-sparkle-pulse" />
            </span>
          ) : aiStatus === 'active' ? (
            <>
              <Sparkles size={11} />
              <span className="dsh-lw-ai-accept-row">
                <button
                  type="button"
                  className="dsh-lw-ai-kbd-btn"
                  onClick={() => {
                    const v = viewRef.current
                    if (!v) return
                    const ghost = v.state.field(ghostTextField, false)
                    if (!ghost || !ghost.text || ghost.pending) return
                    if (completionStatus(v.state) !== null) closeCompletion(v)
                    v.dispatch({
                      changes: { from: ghost.pos, to: ghost.pos, insert: ghost.text },
                      selection: { anchor: acceptedCaret(ghost) },
                      effects: setGhostTextEffect.of(null),
                    })
                    setAiStatus('idle')
                    setAiAnchor(null)
                    v.focus()
                  }}
                >
                  <kbd>Tab</kbd> {lang === 'zh' ? '接受' : 'Accept'}
                </button>
                <span className="dsh-lw-ai-sep">·</span>
                <span><kbd>⌘→</kbd> {lang === 'zh' ? '逐词' : 'Word'}</span>
                <span className="dsh-lw-ai-sep">·</span>
                <span><kbd>Esc</kbd></span>
              </span>
            </>
          ) : (
            <>
              <Sparkles size={11} />
              <span>{lang === 'zh' ? `AI 补全异常: ${aiErrorMsg ?? ''}` : `AI error: ${aiErrorMsg ?? ''}`}</span>
            </>
          )}
        </div>
      ) : null}
      </div>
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
    if (onQuoteSideRef.current) {
      const hasBothSideChats =
        availableSideChats.includes('side-chat') && availableSideChats.includes('better-sidebar')
      if (hasBothSideChats) {
        items.push({
          type: 'item',
          id: 'quote-sidechat-dsh',
          label: isZh ? '引用到侧边对话 (Side Chat)' : 'Quote to Side Chat',
          icon: <MessagesSquare size={13} />,
          disabled: !effectiveText,
          onSelect: () => {
            if (!effectiveText) return
            onQuoteSideRef.current?.(
              { text: effectiveText, startLine: ctx.startLine, endLine: ctx.endLine },
              'side-chat',
            )
          },
        })
        items.push({
          type: 'item',
          id: 'quote-sidechat-better-sidebar',
          label: isZh ? '引用到增强侧边栏 (Better Sidebar)' : 'Quote to Better Sidebar',
          icon: <MessagesSquare size={13} />,
          disabled: !effectiveText,
          onSelect: () => {
            if (!effectiveText) return
            onQuoteSideRef.current?.(
              { text: effectiveText, startLine: ctx.startLine, endLine: ctx.endLine },
              'better-sidebar',
            )
          },
        })
      } else {
        items.push({
          type: 'item',
          id: 'quote-sidechat',
          label: isZh ? '引用到侧边聊天' : 'Quote to Side Chat',
          icon: <MessagesSquare size={13} />,
          disabled: !effectiveText,
          onSelect: () => {
            if (!effectiveText) return
            onQuoteSideRef.current?.(
              { text: effectiveText, startLine: ctx.startLine, endLine: ctx.endLine },
              availableSideChats.length === 1 ? availableSideChats[0] : undefined,
            )
          },
        })
      }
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
    if (aiEnabledRef.current) {
      items.push({
        type: 'item',
        id: 'trigger-ai-complete',
        label: isZh ? '触发 AI 智能补全' : 'Trigger AI Completion',
        shortcut: '⌥\\',
        icon: <Sparkles size={13} />,
        onSelect: () => {
          view.focus()
          requestAiCompletionRef.current(view, true)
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

function buildEditorTheme(fontSize: number, fontFamily = '') {
  const resolvedFont = fontFamily.trim()
    || 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Monaco, Consolas, monospace'
  return EditorView.theme({
    '&': {
      height: '100%',
      fontSize: `${fontSize}px`,
      backgroundColor: 'var(--lw-bg)',
      color: 'var(--lw-fg)',
    },
    '.cm-scroller': {
      fontFamily: resolvedFont,
      lineHeight: '1.58',
    },
    '.cm-content': {
      caretColor: 'var(--lw-accent)',
      padding: '6px 0',
      fontFamily: resolvedFont,
    },
    '.cm-gutters': {
      backgroundColor: 'var(--lw-bg)',
      color: 'var(--lw-fg-tertiary)',
      borderRight: '0.5px solid var(--lw-border)',
      minWidth: '0',
      fontVariantNumeric: 'tabular-nums',
    },
    '.cm-lineNumbers .cm-gutterElement': {
      padding: '0 4px 0 6px',
      minWidth: '0',
      fontSize: '0.88em',
    },
    '.cm-foldGutter .cm-gutterElement': {
      padding: '0 2px 0 0',
      minWidth: '10px',
      fontSize: '10px',
      opacity: '0.65',
    },
    '.cm-gutter-lint': {
      width: '12px',
      minWidth: '12px',
      maxWidth: '12px',
      flexShrink: '0',
    },
    '.cm-gutter-lint .cm-gutterElement': {
      width: '12px',
      minWidth: '12px',
      padding: '0',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
    },
    '.cm-gutter-lint .cm-lint-marker': {
      width: '10px',
      height: '10px',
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
