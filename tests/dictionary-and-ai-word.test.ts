import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '../src/shared/defaults.js'
import {
  WordDictionaryService,
  parseAiWordSuggestions,
  parseEcdictRow,
} from '../src/engine/completion/dictionary.js'
import { sanitizeAiCompletion } from '../src/host/routes.js'
import { preserveWordCase } from '../src/client/editor/LatexCodeEditor.js'
import { LATEX_WORKSHOP_CSS } from '../src/client/styles.js'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // Ignore cleanup errors.
    }
  }
})

describe('English word completion (Dictionary + AI), ECDICT parser & mid-word AI streaming', () => {
  it('enables dictionary word completion by default and serves built-in academic definitions immediately', () => {
    expect(DEFAULT_CONFIG['dsh.completion.dictionary.enabled']).toBe(true)
    expect(DEFAULT_CONFIG['dsh.completion.dictionary.source']).toBe('dictionary')

    const dshHome = makeTempDir('dsh-dict-home-')
    const svc = new WordDictionaryService(dshHome)
    const status = svc.getStatus()
    expect(status.installed).toBe(false)
    expect(status.source).toBe('builtin')
    expect(status.builtinCount).toBeGreaterThan(150)

    const res = svc.lookup('howev', 10)
    expect(res.source).toBe('builtin')
    expect(res.items.length).toBeGreaterThan(0)
    expect(res.items[0]?.word).toBe('however')
    expect(res.items[0]?.phonetic).toBeTruthy()
    expect(res.items[0]?.translation).toContain('然而')
    expect(res.items[0]?.definition).toBeTruthy()
  })

  it('parses ECDICT CSV rows accurately with quoted commas, newlines, phonetics, and exam tags', () => {
    const row = 'however,"haʊ\'evə","adv. in whatever way, to whatever extent\\nconj. nevertheless","adv. 然而；不管怎样\\nconj. 然而，可是",,5,1,zk gk cet4 cet6,120,98,,,'
    const parsed = parseEcdictRow(row)
    expect(parsed).toBeTruthy()
    expect(parsed?.word).toBe('however')
    expect(parsed?.phonetic).toBe("haʊ'evə")
    expect(parsed?.translation).toContain('然而')
    expect(parsed?.definition).toContain('nevertheless')
    expect(parsed?.tag).toContain('Oxford')
    expect(parsed?.tag).toContain('CET4')
    expect(parsed?.rank).toBeGreaterThan(500)

    // Noisy symbols / non-words should be filtered out
    expect(parseEcdictRow("'-gate,geɪt,,n. 门,,,,,0,0,,,")).toBeNull()
  })

  it('parses AI contextual word suggestions (including typo-corrected words and fenced JSON)', () => {
    const raw = [
      '```json',
      '[',
      '  {"word":"however","phonetic":"/haʊˈevə(r)/","translation":"adv. 然而；但是","definition":"used to introduce a contrasting statement"},',
      '  {"word":"howsoever","phonetic":"ˌhaʊsəʊˈevə(r)","translation":"adv. 无论如何"}',
      ']',
      '```',
    ].join('\n')
    const parsed = parseAiWordSuggestions(raw, 5)
    expect(parsed).toHaveLength(2)
    expect(parsed[0]).toMatchObject({
      word: 'however',
      phonetic: 'haʊˈevə(r)',
      translation: 'adv. 然而；但是',
      tag: 'AI',
    })
  })

  it('preserves user capitalization and prevents mid-word streaming prefix echo flicker', () => {
    expect(preserveWordCase('Howev', 'however')).toBe('However')
    expect(preserveWordCase('HOWEV', 'however')).toBe('HOWEVER')
    expect(preserveWordCase('howev', 'however')).toBe('however')

    // Streaming chunk 1 echoes "How" while prefix ends with "Howev" -> wait instead of flashing "HowevHow"
    expect(sanitizeAiCompletion('How', 'We study perception. Howev', '', true)).toBe('')
    // Full echoed word strips "Howev" cleanly (even case-insensitively) -> returns "er, this method works."
    expect(sanitizeAiCompletion('However, this method works.', 'We study perception. Howev', '', true)).toBe('er, this method works.')
    expect(sanitizeAiCompletion('however, this method works.', 'We study perception. Howev', '', false)).toBe('er, this method works.')
    // Non-echoed continuation passes straight through
    expect(sanitizeAiCompletion('er, our approach resolves ambiguity.', 'We study perception. Howev', '', true)).toBe('er, our approach resolves ambiguity.')
  })

  it('includes icon-only AI loading badge and word completion badge styles', () => {
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-ai-ghost-pill.icon-only')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-ai-icon-loader')
    expect(LATEX_WORKSHOP_CSS).toContain('.cm-completionIcon-word')
    expect(LATEX_WORKSHOP_CSS).toContain('.cm-completionIcon-aiword')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-dict-card')
  })
})
