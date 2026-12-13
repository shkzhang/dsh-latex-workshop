import { describe, expect, it } from 'vitest'
import { inlinePrompt, sanitizeAiCompletion as insert } from '../src/engine/completion/inline.js'

describe('LaTeX Tab completion', () => {
  const suffix = '\n\nLet $s_i$ denote the state at step $i$.'
  it('keeps caret-adjacent text separate from context and asks for the full word', () => {
    const plan = inlinePrompt('Results.\n\nHowe', suffix)
    expect(plan).toMatchObject({ mode: 'word', fragment: 'Howe', hint: 'however' })
    expect(plan.userText).toContain('Word fragment: Howe')
    expect(plan.userText).toContain(suffix)
    expect(inlinePrompt('We use ', 'the data.').userText).toBe('We use <<<CURSOR>>>the data.')
  })
  it.each([
    ['Howe', ' However, the results differ.', 'ver, the results differ.'],
    ['Althou', 'Although this works, it is slow.', 'gh this works, it is slow.'],
    ['Theref', 'Therefore, we repeat the trial.', 'ore, we repeat the trial.'],
    ['The method', 'method works well.', ' works well.'],
    ['We use data', 'data from cohort A.', ' from cohort A.'],
    ['We propose', 'propose a simple model.', ' a simple model.'],
    ['We ', ' measure $x_i$ at 0.5 s intervals. Next sentence.', 'measure $x_i$ at 0.5 s intervals.'],
    ['因此，', '方法有效。下一句。', '方法有效。'],
  ])('inserts only the missing part after %s', (prefix, raw, expected) => {
    expect(insert(raw, prefix, suffix)).toBe(expected)
  })
  it.each([
    ['Howe', '_i)$ as the state at step $i$.'], ['Howe', 'Specifically, the estimate changes.'],
    ['Howe', 'HoweSpecifically, the results differ.'], ['Howe', 'Howe, et al.'], ['Howe', 'Howe$M_i$ is observed.'], ['Howe', 'However, we observe $x_i.'],
    ['Althou', 'Althoughough this works, it is slow.'], ['Theref', 'Thereforefore, we repeat the trial.'],
    ['Howe', 'However, this is'], ['Howe', 'However, the value is 0.35'], ['Howe', 'However, we use \\textbf{data.'],
    ['Howe', 'However, ' + 'words '.repeat(90) + 'done.'], ['We ', 'one\ntwo\nthree\nfour\nfive\nsix\nseven.'],
  ])('withdraws malformed or incomplete output for %s', (prefix, raw) => {
    expect(insert(raw, prefix, suffix)).toBe('')
  })
  it('waits for the first word and distinguishes a preview from a final insertion', () => {
    for (const raw of ['H', 'Ho', 'Howe', 'However', 'Wrong word.']) expect(insert(raw, 'Howe', '', true)).toBe('')
    expect(insert('However, the hardware test is', 'Howe', '', true)).toBe('ver, the hardware test is')
    expect(insert('However, the hardware test is', 'Howe', '')).toBe('')
    expect(insert('However, it works. ' + 'more '.repeat(120), 'Howe', '')).toBe('ver, it works.')
  })
  it('rejects a copied sentence after a transition but allows new implications', () => {
    const prefix = 'The model has only been evaluated in simulation.\n\nHowe'
    expect(insert('However, the model has only been evaluated in simulation.', prefix, '')).toBe('')
    expect(insert('However, transfer to hardware remains uncertain.', prefix, '')).toBe('ver, transfer to hardware remains uncertain.')
  })
  it('respects text already to the right of the caret', () => {
    expect(insert('How' + 'e'.repeat(500) + 'ver', 'How', 'ver')).toBe('')
    expect(insert('However, we test it.', 'How', 'ver, we test it.')).toBe('e')
    expect(insert('However, we test it.', 'Howe', ', we test it.')).toBe('ver')
    expect(insert('a compact model', 'We propose ', ' for this task.')).toBe('a compact model')
  })
  it('does not apply the English word protocol inside a formula or a command', () => {
    for (const prefix of ['\\beg', '$alpha', '\\(alpha', '\\[alpha', '\\begin{align*}\nalpha', '\\frac{alpha']) {
      expect(inlinePrompt(prefix, '').mode).toBe('tex')
    }
    expect(inlinePrompt('i$ ends a previous paragraph.\n\nHowe', '').mode).toBe('word')
    expect(inlinePrompt('It costs \\$3. Howe', '').fragment).toBe('Howe')
    expect(insert('x_i$', 'Let $', '$ be a state.')).toBe('x_i')
    expect(insert('\\frac{a}{b', '$', '$')).toBe('')
    expect(insert('\\begin{align} x', '\\[', '\\]')).toBe('')
  })
})
