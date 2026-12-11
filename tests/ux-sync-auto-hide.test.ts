import { describe, expect, it } from 'vitest'
import {
  attachComposerAutoHide,
  type InputStateSnapshotLike,
  type SessionSnapshotLike,
} from '../src/client/composer-auto-hide.js'
import {
  extractSourceSyncTarget,
  locateHtmlAnchorInFiles,
  stripLatexToPlainText,
} from '../src/shared/html-sync.js'
import {
  loadPersistedPdfViewState,
  savePersistedPdfViewState,
} from '../src/client/preview/PdfPreviewPane.js'
import type { OutlineNode } from '../src/shared/types.js'

function createMockStore<T>(initial: T) {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => state,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    set: (next: T) => {
      state = next
      for (const fn of listeners) fn()
    },
  }
}

const syncSchedule = (fn: () => void): (() => void) => {
  fn()
  return () => {}
}

describe('attachComposerAutoHide', () => {
  it('hides composer on new pendingSubmission when idle and while already running', () => {
    const session = createMockStore<SessionSnapshotLike>({ running: false, pendingSubmissions: [] })
    let visible = true
    let hideCount = 0
    let blurCount = 0

    const dispose = attachComposerAutoHide({
      sessionFace: session,
      isComposerVisible: () => visible,
      isEnabled: () => true,
      onHide: () => {
        visible = false
        hideCount++
      },
      blurComposer: () => { blurCount++ },
      schedule: syncSchedule,
    })

    // 1. Idle send -> pendingSubmission arrives -> hides immediately
    session.set({ running: false, pendingSubmissions: [{ requestId: 'req-1', time: 100 }] })
    expect(visible).toBe(false)
    expect(hideCount).toBe(1)
    expect(blurCount).toBe(1)

    // 2. User immediately re-opens composer BEFORE delayed running=true arrives for req-1
    visible = true
    session.set({ running: true, pendingSubmissions: [{ requestId: 'req-1', time: 100 }] })
    // Must NOT yank the newly-reopened composer closed!
    expect(visible).toBe(true)
    expect(hideCount).toBe(1)

    // 3. User sends a follow-up while AI is already running -> new pendingSubmission req-2 -> hides!
    session.set({
      running: true,
      pendingSubmissions: [{ requestId: 'req-1', time: 100 }, { requestId: 'req-2', time: 200 }],
    })
    expect(visible).toBe(false)
    expect(hideCount).toBe(2)

    dispose()
  })

  it('does not auto-hide when opened while AI is already running or when stopped/disabled', () => {
    const session = createMockStore<SessionSnapshotLike>({
      running: true,
      pendingSubmissions: [{ requestId: 'existing-1', time: 10 }],
    })
    let visible = true
    let enabled = true
    let hideCount = 0

    const dispose = attachComposerAutoHide({
      sessionFace: session,
      isComposerVisible: () => visible,
      isEnabled: () => enabled,
      onHide: () => {
        visible = false
        hideCount++
      },
      blurComposer: () => {},
      schedule: syncSchedule,
    })

    // Existing running state / pending retirement / stop -> no hide
    session.set({ running: true, pendingSubmissions: [] })
    session.set({ running: false, pendingSubmissions: [] })
    expect(hideCount).toBe(0)
    expect(visible).toBe(true)

    // Disabled -> new submission does NOT hide
    enabled = false
    session.set({ running: true, pendingSubmissions: [{ requestId: 'req-disabled', time: 300 }] })
    expect(hideCount).toBe(0)
    expect(visible).toBe(true)

    dispose()
  })

  it('hides composer on slash command settlement and new queued input item', () => {
    const input = createMockStore<InputStateSnapshotLike>({ draft: '/compact', phase: 'plain', queue: [] })
    let visible = true
    let hideCount = 0

    const dispose = attachComposerAutoHide({
      inputState: input,
      isComposerVisible: () => visible,
      isEnabled: () => true,
      onHide: () => {
        visible = false
        hideCount++
      },
      blurComposer: () => {},
      schedule: syncSchedule,
    })

    // Manual draft clearing while plain must NOT hide
    input.set({ draft: '', phase: 'plain', queue: [] })
    expect(hideCount).toBe(0)

    // Slash command submitting -> settled to plain with empty draft -> hides
    input.set({ draft: '/compact', phase: 'submitting', queue: [] })
    expect(hideCount).toBe(0)
    input.set({ draft: '', phase: 'plain', queue: [] })
    expect(hideCount).toBe(1)
    expect(visible).toBe(false)

    // Reopen and queue a message -> hides
    visible = true
    input.set({ draft: '', phase: 'plain', queue: [{ id: 'q-1', text: 'Next step' }] })
    expect(hideCount).toBe(2)
    expect(visible).toBe(false)

    dispose()
  })
})

describe('html-sync 3-way matching engine', () => {
  const mainTex = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Introduction}\\label{sec:intro}',
    'There is a second difficulty even if acquisition works well.',
    'A proficient expert may obtain high-value views without errors.',
    '\\input{sections/method}',
    '\\end{document}',
  ].join('\n')

  const methodTex = [
    '\\section{Methodology}\\label{sec:method}',
    'Our \\textbf{adaptive sampling} framework minimizes \\emph{counterfactual bias} \\cite{smith2024}.',
    '本文提出了一种面向复杂观测机制的自适应采样方法。',
    '\\begin{equation}',
    'L(\\theta) = \\sum_{i=1}^N \\ell_i(\\theta)',
    '\\end{equation}',
  ].join('\n')

  const outline: OutlineNode[] = [
    { id: '1', label: 'Introduction', kind: 'section', file: '/ws/main.tex', line: 3, children: [] },
    { id: '2', label: 'Methodology', kind: 'section', file: '/ws/sections/method.tex', line: 1, children: [] },
  ]

  const files = [
    { file: '/ws/main.tex', content: mainTex },
    { file: '/ws/sections/method.tex', content: methodTex },
  ]

  it('extracts clean forward sync context (heading, label, lineText, paragraphText)', () => {
    expect(stripLatexToPlainText('Our \\textbf{adaptive sampling} \\cite{a}')).toBe('Our adaptive sampling')
    const target = extractSourceSyncTarget(methodTex, 2, '/ws/sections/method.tex', outline)
    expect(target.heading).toBe('Methodology')
    expect(target.isHeading).toBe(false)
    expect(target.label).toBe('sec:method')
    expect(target.lineText).toContain('adaptive sampling')
    expect(target.paragraphText).toContain('自适应采样方法')
  })

  it('locates HTML anchors accurately by label, heading, English/CJK paragraph across subfiles, and fallback', () => {
    // 1. Label match
    const byLabel = locateHtmlAnchorInFiles({ elementId: 'sec:method', tagName: 'SECTION' }, files, outline)
    expect(byLabel).toEqual({ file: '/ws/sections/method.tex', line: 1, column: 0, matchedBy: 'label' })

    // 2. Heading click
    const byHeading = locateHtmlAnchorInFiles({ tagName: 'H2', blockText: 'Introduction' }, files, outline)
    expect(byHeading).toEqual({ file: '/ws/main.tex', line: 3, column: 0, matchedBy: 'heading' })

    // 3. Subfile English paragraph click with formatting & citations stripped
    const byEnText = locateHtmlAnchorInFiles(
      {
        tagName: 'P',
        heading: 'Methodology',
        clickedSentence: 'Our adaptive sampling framework minimizes counterfactual bias [1].',
        blockText: 'Our adaptive sampling framework minimizes counterfactual bias [1].',
      },
      files,
      outline,
    )
    expect(byEnText).toEqual({ file: '/ws/sections/method.tex', line: 2, column: 0, matchedBy: 'text' })

    // 4. Subfile CJK sentence click
    const byZhText = locateHtmlAnchorInFiles(
      {
        tagName: 'P',
        heading: 'Methodology',
        clickedSentence: '本文提出了一种面向复杂观测机制的自适应采样方法。',
      },
      files,
      outline,
    )
    expect(byZhText).toEqual({ file: '/ws/sections/method.tex', line: 3, column: 0, matchedBy: 'text' })

    // 5. Fallback to ratio when anchor has no text/heading
    const byRatio = locateHtmlAnchorInFiles({ docRatio: 0.5 }, files, outline)
    expect(byRatio?.file).toBe('/ws/main.tex')
    expect(byRatio?.matchedBy).toBe('ratio')
  })
})

describe('PDF view-state persistence', () => {
  it('persists and restores custom zoom scale and page layout modes', () => {
    const backing = new Map<string, string>()
    const originalStorage = globalThis.localStorage
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => backing.get(k) ?? null,
        setItem: (k: string, v: string) => { backing.set(k, v) },
        removeItem: (k: string) => { backing.delete(k) },
      },
    })

    try {
      expect(loadPersistedPdfViewState('/ws/paper-a')).toEqual({
        fitMode: 'page-fit',
        scaleValue: 'page-fit',
      })

      savePersistedPdfViewState('/ws/paper-a', {
        fitMode: 'manual',
        scaleValue: '1.35',
        scrollMode: 2,
        spreadMode: 1,
        rotation: 90,
      })

      expect(loadPersistedPdfViewState('/ws/paper-a')).toEqual({
        fitMode: 'manual',
        scaleValue: '1.35',
        scrollMode: 2,
        spreadMode: 1,
        rotation: 90,
      })

      // New workspace inherits last used layout preference
      expect(loadPersistedPdfViewState('/ws/paper-b')).toEqual({
        fitMode: 'manual',
        scaleValue: '1.35',
        scrollMode: 2,
        spreadMode: 1,
        rotation: 90,
      })
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: originalStorage,
      })
    }
  })
})
