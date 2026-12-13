/** Numbered command arguments. Empty hints and optional brackets are decorations, not document text. */
import { EditorState, StateEffect, StateField, type Transaction } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { closeCompletion, startCompletion } from '@codemirror/autocomplete'

interface Slot {
  index: number
  hint: string
  optional: boolean
  from: number
  to: number
}

interface Snippet {
  slots: Slot[]
  active: number
  end: number
}

const setSnippet = StateEffect.define<Snippet | null>()

function bounds(slot: Slot) {
  const bracket = slot.optional && slot.from !== slot.to ? 1 : 0
  return { from: slot.from + bracket, to: slot.to - bracket }
}

function inside(tr: Transaction, { from, to }: { from: number; to: number }) {
  let contained = true
  tr.changes.iterChangedRanges((a, b) => { if (a < from || b > to) contained = false })
  return contained
}

class Hint extends WidgetType {
  constructor(readonly text: string, readonly id: number, readonly active: boolean) { super() }
  override eq(other: Hint) { return this.text === other.text && this.id === other.id && this.active === other.active }
  override toDOM(view: EditorView) {
    const span = document.createElement('span')
    span.className = 'cm-lw-argument-hint' + (this.active ? ' cm-lw-argument-active' : '')
    span.textContent = this.text
    span.setAttribute('aria-hidden', 'true')
    span.onmousedown = event => {
      event.preventDefault()
      const snippet = view.state.field(commandFields)
      if (snippet) selectSlot(view, snippet, this.id)
    }
    return span
  }
}

/** Active command fields, in document order so adjacent virtual options can share an offset. */
export const commandFields = StateField.define<Snippet | null>({
  create: () => null,
  update(snippet, tr) {
    for (const effect of tr.effects) if (effect.is(setSnippet)) return effect.value
    if (!snippet || tr.isUserEvent('undo') || tr.isUserEvent('redo') || tr.newSelection.ranges.length !== 1) return null
    const { active, slots, end } = snippet
    if (tr.docChanged) {
      const current = slots[active]!
      const delta = tr.newDoc.length - tr.startState.doc.length
      // Clearing the last character also removes the surrounding optional brackets.
      const cleared = current.optional && current.to + delta === current.from
      if (!inside(tr, cleared ? current : bounds(current))) return null
      snippet = { active, end: end + delta, slots: slots.map((s, i) => i < active ? s : {
        ...s, from: i === active ? s.from : s.from + delta, to: s.to + delta,
      }) }
    }
    const { from, to } = bounds(snippet.slots[active]!)
    const sel = tr.newSelection.main
    return sel.from >= from && sel.to <= to ? snippet : null
  },
  provide: field => EditorView.decorations.from(field, snippet => {
    if (!snippet) return Decoration.none
    const hints = snippet.slots.flatMap((s, i) => {
      if (s.from !== s.to || (!s.hint && !s.optional)) return []
      const text = s.optional ? `[${s.hint}]` : s.hint
      const side = i < snippet.active ? i - snippet.slots.length : i + 1
      return [Decoration.widget({ widget: new Hint(text, i, i === snippet.active), side }).range(s.from)]
    })
    return Decoration.set(hints, true)
  }),
})

/** Insert or remove both brackets in the same undo step as the first or last option character. */
export const optionalArguments = EditorState.transactionFilter.of(tr => {
  if (!tr.docChanged || !(tr.isUserEvent('input') || tr.isUserEvent('delete'))) return tr
  const snippet = tr.startState.field(commandFields)
  const slot = snippet?.slots[snippet.active]
  if (!slot?.optional || !inside(tr, bounds(slot)) || tr.newSelection.ranges.length !== 1) return tr
  const { from, to } = slot
  const delta = tr.newDoc.length - tr.startState.doc.length
  if (from === to && delta > 0) {
    const { anchor, head } = tr.newSelection.main
    return [tr, { sequential: true, changes: [{ from, insert: '[' }, { from: from + delta, insert: ']' }],
      selection: { anchor: anchor + 1, head: head + 1 } }]
  }
  if (from !== to && to + delta === from + 2) {
    return [tr, { sequential: true, changes: { from, to: from + 2 }, selection: { anchor: from } }]
  }
  return tr
})

function selectSlot(view: EditorView, snippet: Snippet, active: number) {
  closeCompletion(view)
  const slot = snippet.slots[active]
  const { from, to } = slot ? bounds(slot) : { from: snippet.end, to: snippet.end }
  view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true,
    effects: setSnippet.of(slot ? { ...snippet, active } : null) })
}

/**
 * @param view Editor receiving Tab or Shift+Tab.
 * @param direction Traverse by argument number rather than source position.
 * @returns Whether a command consumed the key.
 */
export function moveArgument(view: EditorView, direction: 1 | -1): boolean {
  const snippet = view.state.field(commandFields)
  if (!snippet) return false
  const order = snippet.slots.map((_, i) => i).sort((a, b) => snippet.slots[a]!.index - snippet.slots[b]!.index)
  const next = order.indexOf(snippet.active) + direction
  if (next >= 0) selectSlot(view, snippet, order[next] ?? -1)
  return true
}

/**
 * @param view Editor whose argument hints should be dismissed.
 * @returns Whether a command was active.
 */
export function dismissArguments(view: EditorView): boolean {
  if (!view.state.field(commandFields)) return false
  closeCompletion(view)
  view.dispatch({ effects: setSnippet.of(null) })
  return true
}

/**
 * @param view Editor accepting a command from the catalog.
 * @param template Command with VS Code numbered tab stops.
 * @param from Beginning of the typed command.
 * @param to End of the typed command.
 * @param suggest Open the argument picker after insertion.
 */
export function applyCommandSnippet(view: EditorView, template: string, from: number, to: number, suggest: boolean): void {
  // The environment picker inserts the body and matching end after the user chooses a name.
  if (template.startsWith('\\begin{$1}\n') && template.endsWith('\\end{$1}')) template = '\\begin{$1}'
  const slots: Slot[] = []
  let text = '', offset = 0, end: number | undefined
  for (const m of template.matchAll(/\$\{(\d+)(?::([^}]*))?\}|\$(\d+)/g)) {
    const index = Number(m[1] ?? m[3])
    const after = m.index + m[0].length
    const optional = template[m.index - 1] === '[' && template[after] === ']' && template[m.index - 2] !== '\\'
    text += template.slice(offset, m.index - (optional ? 1 : 0))
    offset = after + (optional ? 1 : 0)
    const pos = from + text.length
    if (!index) end = pos
    else slots.push({ index, hint: (m[2] ?? '').split('%')[0]!, optional, from: pos, to: pos })
  }
  text += template.slice(offset)
  const active = slots.reduce((best, slot, i) => slot.index < slots[best]!.index ? i : best, 0)
  const finish = end ?? from + text.length
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: slots[active]?.from ?? finish },
    effects: setSnippet.of(slots.length ? { slots, active, end: finish } : null), userEvent: 'input.complete' })
  if (suggest) {
    const { state } = view
    queueMicrotask(() => {
      if (view.hasFocus && view.state.doc === state.doc && view.state.selection.eq(state.selection)
        && view.state.field(commandFields) === state.field(commandFields)) startCompletion(view)
    })
  }
}
