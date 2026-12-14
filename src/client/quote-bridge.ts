/**
 * DSH Native Quote Reference Chip Bridge (`dsh-latex-quote`):
 * - Registers an `InputTriggerSource` with `codec.serialize` on `ctx.inputTriggers`
 *   so inserting a quote from LaTeX / PDF / HTML renders as DSH's native blue `“` inline chip:
 *     “ @ main.tex:L11-L13: content preview…
 * - Submitting the message expands the chip via `codec.serialize` into full structured context for the AI.
 * - Clicking the chip jumps back to the exact file/line in LaTeX Workbench.
 */
import type { Context } from '@deepseek-ai/cordis'

export const LATEX_QUOTE_SOURCE_NAME = 'dsh-latex-quote'
const STORAGE_KEY = 'dsh-latex-workshop:quotes:v1'
const MAX_STORED_QUOTES = 120

export interface LatexQuotePayload {
  sourceView: 'latex' | 'pdf' | 'html'
  workspace?: string
  file?: string
  displayName: string
  startLine?: number
  endLine?: number
  page?: number
  heading?: string
  text: string
}

interface StoredQuoteRecord extends LatexQuotePayload {
  ref: string
  label: string
  clipboardText: string
  modelText: string
  createdAt: number
}

const quoteStore = new Map<string, StoredQuoteRecord>()
let quoteSeq = 0
let hydrated = false
let triggerRegistered = false

function hydrateQuotes(): void {
  if (hydrated) return
  hydrated = true
  try {
    if (typeof sessionStorage === 'undefined') return
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as StoredQuoteRecord[]
    if (!Array.isArray(parsed)) return
    for (const item of parsed) {
      if (item && typeof item.ref === 'string') {
        quoteStore.set(item.ref, item)
      }
    }
  } catch {
    // Ignore storage read failures.
  }
}

function persistQuotes(): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    const list = [...quoteStore.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_STORED_QUOTES)
    quoteStore.clear()
    for (const item of list) quoteStore.set(item.ref, item)
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    // Ignore quota failures.
  }
}

export function formatQuoteLabel(q: LatexQuotePayload): string {
  const snippet = q.text.replace(/\s+/g, ' ').trim()
  const preview = snippet.length > 34 ? `${snippet.slice(0, 34)}…` : snippet

  let loc = q.displayName || 'LaTeX'
  if (q.sourceView === 'latex') {
    if (q.startLine !== undefined) {
      const range = q.endLine && q.endLine !== q.startLine
        ? `L${q.startLine}-L${q.endLine}`
        : `L${q.startLine}`
      loc = `${q.displayName}:${range}`
    }
  } else if (q.sourceView === 'pdf') {
    loc = q.page ? `${q.displayName}:P${q.page}` : q.displayName
  } else if (q.sourceView === 'html') {
    loc = q.heading ? `HTML·${q.heading.slice(0, 18)}` : 'HTML'
  }

  return preview ? `@ ${loc}: ${preview}` : `@ ${loc}`
}

export function formatQuoteModelText(q: LatexQuotePayload): string {
  const attrs: string[] = [`source="${q.sourceView}"`]
  if (q.file) attrs.push(`file="${q.file}"`)
  if (q.startLine !== undefined) {
    const lines = q.endLine && q.endLine !== q.startLine ? `${q.startLine}-${q.endLine}` : String(q.startLine)
    attrs.push(`lines="${lines}"`)
  }
  if (q.page !== undefined) attrs.push(`page="${q.page}"`)
  if (q.heading) attrs.push(`heading="${q.heading.replace(/"/g, "'")}"`)

  return `<latex-quote ${attrs.join(' ')}>\n${q.text.trim()}\n</latex-quote>`
}

export function storeLatexQuote(q: LatexQuotePayload): StoredQuoteRecord {
  hydrateQuotes()
  const ref = `lq-${Date.now().toString(36)}-${(++quoteSeq).toString(36)}`
  const label = formatQuoteLabel(q)
  const modelText = formatQuoteModelText(q)
  const record: StoredQuoteRecord = {
    ...q,
    ref,
    label,
    clipboardText: `[${label}]`,
    modelText,
    createdAt: Date.now(),
  }
  quoteStore.set(ref, record)
  persistQuotes()
  return record
}

export function getStoredLatexQuote(ref: string): StoredQuoteRecord | undefined {
  hydrateQuotes()
  return quoteStore.get(ref)
}

interface InputTriggersServiceLike {
  registerSource?(source: Record<string, unknown>): () => void
}

export function registerLatexQuoteSource(
  ctx: Context,
  onJumpToQuote?: (record: StoredQuoteRecord) => void,
): () => void {
  let innerDispose: (() => void) | null = null

  const mount = (owner: Context): void => {
    const triggers = owner.get('inputTriggers') as InputTriggersServiceLike | undefined
    if (!triggers || typeof triggers.registerSource !== 'function') return
    try {
      innerDispose = triggers.registerSource({
        trigger: '@',
        name: LATEX_QUOTE_SOURCE_NAME,
        order: 999,
        showGroupTitle: false,
        async candidates() {
          return []
        },
        onPick() {
          return undefined
        },
        openReference(_session: unknown, reference: { ref?: string }) {
          if (!reference?.ref) return false
          const rec = getStoredLatexQuote(reference.ref)
          if (!rec) return false
          onJumpToQuote?.(rec)
          return true
        },
        codec: {
          clipboardText(ref: string) {
            return getStoredLatexQuote(ref)?.clipboardText ?? ref
          },
          async serialize(ref: string) {
            return getStoredLatexQuote(ref)?.modelText ?? ref
          },
        },
      })
      triggerRegistered = true
    } catch {
      triggerRegistered = false
    }
  }

  ;(ctx.inject as unknown as (services: string[], cb: (owner: Context) => void) => void)(
    ['inputTriggers'],
    owner => {
      mount(owner)
      owner.effect(() => () => {
        triggerRegistered = false
        innerDispose?.()
        innerDispose = null
      }, 'dsh-latex-workshop: quote trigger source')
    },
  )

  return () => {
    triggerRegistered = false
    innerDispose?.()
    innerDispose = null
  }
}

export interface ComposerInputLike {
  insertReference?(
    ref: {
      source: string
      ref: string
      label: string
      appearance?: 'session' | 'file' | 'folder'
      clipboardText: string
    },
    span: { start: number; end: number; draftRev: number },
  ): boolean
  setDraft?(text: string): void
  focus?(): void
  state?: {
    getSnapshot(): {
      draft?: string
      draftRev?: number
      phase?: string
      occurrences?: ReadonlyArray<{ length?: number }>
      queue?: ReadonlyArray<{ id?: string; text?: string }>
    }
    subscribe?(listener: () => void): () => void
  }
}

export function insertLatexQuoteIntoComposer(
  input: ComposerInputLike | undefined,
  quote: LatexQuotePayload,
): boolean {
  const record = storeLatexQuote(quote)

  if (input && triggerRegistered && typeof input.insertReference === 'function' && input.state) {
    try {
      const snap = input.state.getSnapshot()
      const draft = snap.draft ?? ''
      const draftRev = snap.draftRev ?? 0
      const occurrences = Array.isArray(snap.occurrences) ? snap.occurrences : []
      // Every chip occupies 1 U+FFFC in detectText while expanding to `o.length` in clipboardText
      const detectEnd = Math.max(
        0,
        draft.length - occurrences.reduce((acc, o) => acc + Math.max(0, (o.length ?? 1) - 1), 0),
      )
      const applied = input.insertReference(
        {
          source: LATEX_QUOTE_SOURCE_NAME,
          ref: record.ref,
          label: record.label,
          appearance: 'session',
          clipboardText: record.clipboardText,
        },
        { start: detectEnd, end: detectEnd, draftRev },
      )
      if (applied) {
        input.focus?.()
        setTimeout(() => { input.focus?.() }, 50)
        return true
      }
    } catch {
      // Fall through to plain draft fallback below.
    }
  }

  // Graceful fallback when native chip API is unavailable
  const fallbackBlock = `${record.label}\n${quote.text.trim().split(/\r?\n/).map(l => `> ${l}`).join('\n')}`
  if (input && typeof input.setDraft === 'function') {
    const existing = input.state?.getSnapshot?.().draft ?? ''
    const nextDraft = existing.trim()
      ? `${existing.replace(/\s+$/, '')}\n\n${fallbackBlock}\n`
      : `${fallbackBlock}\n`
    input.setDraft(nextDraft)
    input.focus?.()
    return true
  }

  return false
}

export function formatSideChatQuoteBlock(quote: LatexQuotePayload): string {
  let loc = quote.displayName || 'LaTeX'
  if (quote.sourceView === 'latex' && quote.startLine !== undefined) {
    const range =
      quote.endLine && quote.endLine !== quote.startLine
        ? `L${quote.startLine}-L${quote.endLine}`
        : `L${quote.startLine}`
    loc = `${quote.displayName}:${range}`
  } else if (quote.sourceView === 'pdf' && quote.page !== undefined) {
    loc = `${quote.displayName}:P${quote.page}`
  } else if (quote.sourceView === 'html' && quote.heading) {
    loc = `HTML·${quote.heading}`
  }
  const quotedLines = quote.text
    .trim()
    .split(/\r?\n/)
    .map(l => `> ${l}`)
    .join('\n')
  return `[引用 ${loc}]\n${quotedLines}`
}

export function findVisibleSideChatTextarea(doc: Document = document): HTMLTextAreaElement | null {
  const candidates = Array.from(
    doc.querySelectorAll<HTMLTextAreaElement>(
      'textarea[class*="sidechatComposerInput"], [class*="sidechatComposer"] textarea',
    ),
  )
  for (const el of candidates) {
    const rect = el.getBoundingClientRect()
    if (rect.width > 20 && rect.height > 8) {
      return el
    }
  }
  return null
}

export function injectTextIntoReactTextarea(textarea: HTMLTextAreaElement, block: string): boolean {
  const existing = textarea.value ?? ''
  const nextVal = existing.trim()
    ? `${existing.replace(/\s+$/, '')}\n\n${block}\n`
    : `${block}\n`
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set
  if (setter) {
    setter.call(textarea, nextVal)
  } else {
    textarea.value = nextVal
  }
  textarea.dispatchEvent(new Event('input', { bubbles: true }))
  textarea.focus()
  try {
    textarea.setSelectionRange(nextVal.length, nextVal.length)
  } catch {
    // Ignore selection errors in detached environments.
  }
  return true
}

export interface DshSideChatServiceLike {
  readonly version?: number
  readonly pluginId?: string
  open?(opts?: { parentSessionId?: string; focus?: boolean }): Promise<string | undefined>
  insertQuote?(opts: {
    parentSessionId?: string
    quote: {
      text: string
      reference?: {
        source: string
        ref: string
        label: string
        appearance?: 'session' | 'file' | 'folder'
        clipboardText: string
      }
    }
    focus?: boolean
  }): Promise<boolean>
}

export async function insertLatexQuoteIntoDshSideChat(
  quote: LatexQuotePayload,
  dshSideChat: DshSideChatServiceLike | undefined,
  parentSessionId?: string,
): Promise<boolean> {
  const cleaned = quote.text.trim()
  if (!cleaned || !dshSideChat || typeof dshSideChat.insertQuote !== 'function') return false
  const record = storeLatexQuote(quote)
  const block = formatSideChatQuoteBlock(quote)
  try {
    const ok = await dshSideChat.insertQuote({
      parentSessionId,
      quote: {
        text: block,
        ...(triggerRegistered
          ? {
              reference: {
                source: LATEX_QUOTE_SOURCE_NAME,
                ref: record.ref,
                label: record.label,
                appearance: 'session' as const,
                clipboardText: record.clipboardText,
              },
            }
          : {}),
      },
      focus: true,
    })
    return Boolean(ok)
  } catch {
    return false
  }
}

export function insertLatexQuoteIntoSideChat(
  quote: LatexQuotePayload,
  opts?: { openSideChat?: () => void },
): boolean {
  const cleaned = quote.text.trim()
  if (!cleaned || typeof document === 'undefined') return false
  const block = formatSideChatQuoteBlock(quote)

  const existing = findVisibleSideChatTextarea()
  if (existing) {
    return injectTextIntoReactTextarea(existing, block)
  }

  // Side chat is not open yet — open it automatically and wait for its composer textarea to mount.
  opts?.openSideChat?.()
  let attempts = 0
  const maxAttempts = 36
  const poll = (): void => {
    const ta = findVisibleSideChatTextarea()
    if (ta) {
      injectTextIntoReactTextarea(ta, block)
      return
    }
    if (++attempts < maxAttempts) {
      setTimeout(poll, 65)
    } else {
      void navigator.clipboard?.writeText(block).catch(() => {})
    }
  }
  setTimeout(poll, 80)
  return true
}
