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

describe('Figure Tab completion', () => {
  const prefix = '\\begin{figure}\n  \\includegraphics[width=\\linewidth]{figures/cancellation.pdf}\n  '
  const suffix = '\n\\end{figure}\n\\section{Introduction}'
  const label = '\\label{fig:cancellation}'
  const template = `\\caption{}\n  ${label}`

  it('requests a caption instead of another sentence after a graphic', () => {
    const plan = inlinePrompt(prefix, suffix)
    expect(plan.mode).toBe('figure')
    expect(plan.system).toContain('\\caption{...}')
    expect(plan.system).not.toContain('Finish ONE')
    expect(insert('must continue scanning until a unique hypothesis is confirmed.', prefix, suffix)).toBe(template)
    expect(insert('\\caption{Cancellation}', prefix, suffix, true)).toBe('')
    expect(insert('\\caption{Loss $x_i$}', prefix, suffix)).toBe(`\\caption{Loss $x_i$}\n  ${label}`)
    expect(insert('\\caption{A\\_B}', prefix, suffix)).toBe(`\\caption{A\\_B}\n  ${label}`)
    expect(insert('\\caption{Cancellation}', prefix, suffix)).toBe(`\\caption{Cancellation}\n  ${label}`)
  })
  it('isolates the image subject and rejects a copied sentence', () => {
    const unrelated = 'The controller is evaluated in simulation.'
    const context = unrelated + '\n见图\\ref{fig:cancellation}。\n' + prefix
    const { userText } = inlinePrompt(context, suffix)
    expect(userText).toContain('Image filename: cancellation.pdf')
    expect(userText).toContain('Chinese')
    expect(userText).toContain('见图\\ref{fig:cancellation}')
    expect(userText).not.toContain(unrelated)
    expect(insert(`\\caption{${unrelated}}`, context, suffix)).toBe(template)
    expect(inlinePrompt('i$ ends a truncated formula.\n' + prefix, suffix).mode).toBe('figure')
    expect(inlinePrompt(prefix + '\\[\n  ', '\n\\]' + suffix).mode).toBe('tex')
  })
  it.each(['', '\\label{other}', '\n  \\label{other}'])('keeps formatted text but owns the key: %s', extra => {
    const caption = '\\caption{A \\textbf{short} caption.}'
    expect(insert(caption + extra, prefix, suffix)).toBe(`${caption}\n  ${label}`)
  })
  it.each(['', '\\cap', '\\caption{unfinished', '\\caption{extra} text', '\\caption{a}\\section{b}',
    '\\caption{a}\\caption{b}', '\\caption{a%}', '\\caption{a $x}', '\\caption{\\input{other}}',
    '\\caption{...}', '\\caption{raw_name}', `\\caption{${'a'.repeat(420)}}`])('offers an editable fallback for invalid reply %#', raw => {
    expect(insert(raw, prefix, suffix)).toBe(template)
  })
  it('checks both sides, respects unnumbered captions and ignores comments', () => {
    expect(insert('', prefix + '\\caption{A}\n  ', suffix)).toBe(label)
    expect(insert('', prefix + '\\caption*{A}\n  ', suffix)).toBe('')
    expect(insert('', prefix + '\\caption{A}\n  ', `\n${label}${suffix}`)).toBe('')
    expect(insert('', prefix + label + '\n  ', suffix)).toBe('\\caption{}')
    expect(insert('', prefix, `\n${label}${suffix}`)).toBe('\\caption{}')
    expect(insert('', prefix, '\n\\caption{A}' + suffix)).toBe('')
    expect(insert('', prefix + '% \\caption{ignore}\n  ', '\n% \\label{ignore}' + suffix)).toBe(template)
    expect(insert('', prefix.replace('{figure}', '{figure*}'), suffix.replace('{figure}', '{figure*}'))).toBe(template)
  })
  it('does not offer prose or a premature caption before the last graphic or an unseen end', () => {
    for (const after of ['', '\n  \\includegraphics{next}' + suffix, '\n\\begin{subfigure}{1cm}\\includegraphics{next}\\end{subfigure}' + suffix]) {
      expect(insert('More unrelated prose.', prefix, after)).toBe('')
    }
    expect(insert('More unrelated prose.', '\\begin{figure}\n  ', suffix)).toBe('')
  })
  it('keeps subfigure commands local and ignores commands outside the target', () => {
    const sub = '\\begin{subfigure}{.5\\linewidth}\n\\includegraphics{a.pdf}\n'
    const end = '\n\\end{subfigure}'
    expect(insert('', prefix + sub, end + '\n\\caption{Main}' + suffix)).toBe('\\caption{}\n\\label{fig:a}')
    expect(insert('', prefix + sub + '\\caption{Sub}\\label{fig:a}' + end + '\n', suffix)).toBe('\\caption{}\n\\label{fig:a}')
    expect(insert('', prefix, suffix + '\n\\caption{Other}')).toBe(template)
    expect(inlinePrompt(prefix + '\\begin{equation}\n', '\n\\end{equation}' + suffix).mode).toBe('tex')
    expect(inlinePrompt(prefix + suffix + '\n\nHowe', '').mode).toBe('word')
    expect(inlinePrompt(prefix + '\\cap', suffix).mode).toBe('tex')
    expect(inlinePrompt(prefix + '\\caption{A\n  ', '\n}' + suffix).mode).toBe('prose')
  })
})
