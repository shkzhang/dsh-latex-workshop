/**
 * Auto-hide controller for the floating DSH composer overlay in the LaTeX tab.
 * Subscribes to official DSH session + conversation.input state so that whenever
 * the user submits a message (idle send, queued/steered follow-up, attachment-only
 * send, or slash command), the composer smoothly collapses back to the floating
 * AI orb button — without false triggers on IME Enter, Shift+Enter, Stop, or
 * opening the composer while AI is already running.
 */

export interface PendingSubmissionLike {
  readonly requestId?: string
  readonly time?: number
  readonly text?: string
}

export interface SessionSnapshotLike {
  readonly running?: boolean
  readonly pendingSubmissions?: readonly (PendingSubmissionLike | unknown)[]
  readonly lastAgentError?: string | null
}

export interface SessionFaceLike {
  getSnapshot(): SessionSnapshotLike
  subscribe(listener: () => void): () => void
}

export interface InputStateSnapshotLike {
  readonly draft?: string
  readonly phase?: 'plain' | 'adjudicating' | 'claimed' | 'submitting' | string
  readonly queue?: readonly { readonly id?: string; readonly text?: string }[]
}

export interface InputStateFaceLike {
  getSnapshot(): InputStateSnapshotLike
  subscribe?(listener: () => void): () => void
}

export interface ComposerAutoHideOptions {
  sessionFace?: SessionFaceLike
  inputState?: InputStateFaceLike
  isComposerVisible: () => boolean
  isEnabled: () => boolean
  onHide: () => void
  /** Injectable scheduler (defaults to requestAnimationFrame / setTimeout 0). */
  schedule?: (fn: () => void) => () => void
  /** Optional blur hook executed right before hiding to avoid typing into hidden DOM. */
  blurComposer?: () => void
}

function defaultSchedule(fn: () => void): () => void {
  if (typeof requestAnimationFrame === 'function') {
    const id = requestAnimationFrame(fn)
    return () => cancelAnimationFrame(id)
  }
  const timer = setTimeout(fn, 0)
  return () => clearTimeout(timer)
}

export function blurActiveComposerElement(): void {
  if (typeof document === 'undefined') return
  const active = document.activeElement as HTMLElement | null
  if (!active || typeof active.blur !== 'function') return
  if (
    active.closest?.('[data-composer-seat]') ||
    active.closest?.('[data-dsh-style-plus-part~="composer-seat"]') ||
    active.matches?.('[data-composer-input]')
  ) {
    active.blur()
  }
}

export function focusActiveComposerElement(focusApi?: () => void): void {
  const run = (): void => {
    try {
      focusApi?.()
    } catch {
      // Fall through to DOM focus.
    }
    if (typeof document !== 'undefined') {
      const editor = document.querySelector<HTMLElement>('[data-composer-input]')
      editor?.focus()
    }
  }
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      run()
    })
  } else {
    setTimeout(run, 0)
  }
}

function extractPendingKeys(items?: readonly unknown[]): string[] {
  if (!Array.isArray(items) || items.length === 0) return []
  return items.map((item, idx) => {
    if (item && typeof item === 'object') {
      const rec = item as PendingSubmissionLike
      if (typeof rec.requestId === 'string' && rec.requestId) return `req:${rec.requestId}`
      if (typeof rec.time === 'number') return `t:${rec.time}:${rec.text ?? ''}`
    }
    return `idx:${idx}`
  })
}

function extractQueueKeys(items?: readonly { readonly id?: string; readonly text?: string }[]): string[] {
  if (!Array.isArray(items) || items.length === 0) return []
  return items.map((item, idx) => {
    if (item && typeof item.id === 'string' && item.id) return `q:${item.id}`
    return `qidx:${idx}:${item?.text ?? ''}`
  })
}

export function attachComposerAutoHide(options: ComposerAutoHideOptions): () => void {
  const {
    sessionFace,
    inputState,
    isComposerVisible,
    isEnabled,
    onHide,
    schedule = defaultSchedule,
    blurComposer = blurActiveComposerElement,
  } = options

  let disposed = false
  let cancelScheduled: (() => void) | null = null
  let expectingRunFromPending = false
  let pendingExpectTimer: ReturnType<typeof setTimeout> | null = null

  const clearPendingExpect = (): void => {
    expectingRunFromPending = false
    if (pendingExpectTimer) {
      clearTimeout(pendingExpectTimer)
      pendingExpectTimer = null
    }
  }

  const triggerHide = (fromPendingSubmission = false): void => {
    if (disposed) return
    if (!isEnabled() || !isComposerVisible()) return
    if (fromPendingSubmission) {
      clearPendingExpect()
      expectingRunFromPending = true
      pendingExpectTimer = setTimeout(() => {
        expectingRunFromPending = false
        pendingExpectTimer = null
      }, 6000)
    }
    if (cancelScheduled) return
    let finished = false
    const cancel = schedule(() => {
      finished = true
      cancelScheduled = null
      if (disposed) return
      if (!isEnabled() || !isComposerVisible()) return
      blurComposer()
      onHide()
    })
    if (!finished) {
      cancelScheduled = cancel
    }
  }

  const unsubs: Array<() => void> = []

  if (sessionFace) {
    const initial = sessionFace.getSnapshot()
    let wasRunning = Boolean(initial.running)
    let prevPendingKeys = new Set(extractPendingKeys(initial.pendingSubmissions))
    let prevPendingCount = initial.pendingSubmissions?.length ?? 0

    const unsubSession = sessionFace.subscribe(() => {
      const snap = sessionFace.getSnapshot()
      const running = Boolean(snap.running)
      const nextKeys = extractPendingKeys(snap.pendingSubmissions)
      const nextCount = snap.pendingSubmissions?.length ?? 0

      const hasNewPending =
        nextKeys.some(key => !prevPendingKeys.has(key)) || nextCount > prevPendingCount
      const startedRunning = running && !wasRunning

      wasRunning = running
      prevPendingKeys = new Set(nextKeys)
      prevPendingCount = nextCount

      if (hasNewPending) {
        triggerHide(true)
        return
      }

      if (startedRunning) {
        if (expectingRunFromPending) {
          // Already collapsed on the matching pendingSubmission; do not re-close if user reopened.
          clearPendingExpect()
          return
        }
        triggerHide(false)
      }
    })
    unsubs.push(unsubSession)
  }

  if (inputState && typeof inputState.subscribe === 'function') {
    const initial = inputState.getSnapshot()
    let prevPhase = initial.phase ?? 'plain'
    let prevQueueKeys = new Set(extractQueueKeys(initial.queue))
    let prevQueueCount = initial.queue?.length ?? 0

    const unsubInput = inputState.subscribe(() => {
      const snap = inputState.getSnapshot()
      const nextPhase = snap.phase ?? 'plain'
      const nextDraft = (snap.draft ?? '').trim()
      const nextQueueKeys = extractQueueKeys(snap.queue)
      const nextQueueCount = snap.queue?.length ?? 0

      const hasNewQueue =
        nextQueueKeys.some(key => !prevQueueKeys.has(key)) || nextQueueCount > prevQueueCount
      const commandSubmitted =
        (prevPhase === 'submitting' || prevPhase === 'adjudicating') &&
        nextPhase === 'plain' &&
        nextDraft.length === 0

      prevPhase = nextPhase
      prevQueueKeys = new Set(nextQueueKeys)
      prevQueueCount = nextQueueCount

      if (hasNewQueue || commandSubmitted) {
        triggerHide(false)
      }
    })
    unsubs.push(unsubInput)
  }

  return () => {
    disposed = true
    cancelScheduled?.()
    cancelScheduled = null
    clearPendingExpect()
    for (const unsub of unsubs) {
      try {
        unsub()
      } catch {
        // Ignore cleanup errors.
      }
    }
  }
}
