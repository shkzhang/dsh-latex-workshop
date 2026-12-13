import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '../src/shared/defaults.js'
import {
  WordDictionaryService,
  computeEcdictRank,
  computeUserWordFrecency,
  parseAiWordSuggestions,
  parseEcdictRow,
} from '../src/engine/completion/dictionary.js'
import {
  lookupHostInlineAiCache,
  lookupHostWordAiCache,
  sanitizeAiCompletion,
  storeHostInlineAiCache,
  storeHostWordAiCache,
  type HostInlineAiCacheEntry,
  type HostWordAiCacheEntry,
} from '../src/host/routes.js'
import {
  lookupClientInlineAiCache,
  lookupClientWordAiCache,
  preserveWordCase,
  recordClientWordUsage,
  rerankEntriesWithUserFrecency,
  storeClientInlineAiCache,
  storeClientWordAiCache,
  type ClientInlineAiCacheEntry,
  type ClientUserWordFreqEntry,
  type ClientWordAiCacheEntry,
} from '../src/client/editor/LatexCodeEditor.js'
import { LATEX_WORKSHOP_CSS } from '../src/client/styles.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(__dirname, '..')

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

  it('bundles compressed ECDICT (<10MB) inside assets/data and serves 50k+ words offline out of the box', () => {
    const bundledPath = path.join(PLUGIN_ROOT, 'assets', 'data', 'ecdict-index.tsv.gz')
    expect(fs.existsSync(bundledPath)).toBe(true)
    const sizeBytes = fs.statSync(bundledPath).size
    expect(sizeBytes).toBeGreaterThan(1_000_000)
    expect(sizeBytes).toBeLessThan(10 * 1024 * 1024)

    const dshHome = makeTempDir('dsh-dict-bundled-')
    const svc = new WordDictionaryService(dshHome, path.join(PLUGIN_ROOT, 'assets', 'data'))
    const status = svc.getStatus()
    expect(status.installed).toBe(true)
    expect(status.bundled).toBe(true)
    expect(status.source).toBe('ecdict')
    expect(status.wordCount).toBeGreaterThan(50_000)

    const academic = svc.lookup('howev', 5)
    expect(academic.source).toBe('ecdict')
    expect(academic.items[0]?.word).toBe('however')

    // Non-academic general word should also resolve immediately from bundled ECDICT
    const general = svc.lookup('umbr', 5)
    expect(general.items.some(i => i.word === 'umbrella')).toBe(true)
  })

  it('recovers valid AI word suggestions from wrapped objects, truncated JSON, and plain text lists', () => {
    const wrapped = JSON.stringify({
      words: [
        { word: 'however', phonetic: 'haʊˈevər', translation: 'adv. 然而' },
        { word: 'hover', phonetic: 'ˈhʌvər', translation: 'v. 盘旋；悬停' },
      ],
    })
    expect(parseAiWordSuggestions(wrapped, 5).map(i => i.word)).toEqual(['however', 'hover'])

    // Truncated mid-array JSON (e.g. hit maxTokens before closing ])
    const truncated =
      '[{"word":"however","phonetic":"haʊˈevər","translation":"adv. 然而"},{"word":"howsoever","translation":"adv. 无论如何"},{"word":"hov'
    expect(parseAiWordSuggestions(truncated, 5).map(i => i.word)).toEqual(['however', 'howsoever'])

    // Numbered plain-text fallback
    const plain = '1. however (/haʊˈevər/) - adv. 然而；但是\n2. hover - v. 悬停'
    const parsedPlain = parseAiWordSuggestions(plain, 5)
    expect(parsedPlain.map(i => i.word)).toEqual(['however', 'hover'])
    expect(parsedPlain[0]?.phonetic).toBe('haʊˈevər')
    expect(parsedPlain[0]?.translation).toContain('然而')
  })

  it('supports dedicated Word AI model config and hits client + host context caches with prefix filtering', () => {
    expect(DEFAULT_CONFIG['dsh.completion.dictionary.ai.provider']).toBe('')
    expect(DEFAULT_CONFIG['dsh.completion.dictionary.ai.model']).toBe('')

    const clientCache = new Map<string, ClientWordAiCacheEntry>()
    const items = [
      { word: 'however', translation: 'adv. 然而', tag: 'AI' },
      { word: 'hover', translation: 'v. 悬停', tag: 'AI' },
    ]
    storeClientWordAiCache(clientCache, {
      modelKey: 'openai::gpt-4o-mini',
      lang: 'zh',
      beforeWord: 'Our method outperforms baselines. ',
      afterWord: ' the variance remains small.',
      typedLower: 'how',
      items,
    })

    // Exact hit
    const exact = lookupClientWordAiCache(clientCache, {
      modelKey: 'openai::gpt-4o-mini',
      lang: 'zh',
      beforeWord: 'Our method outperforms baselines. ',
      afterWord: ' the variance remains small.',
      typedLower: 'how',
    })
    expect(exact?.kind).toBe('exact')
    expect(exact?.items).toHaveLength(2)

    // Prefix continuation hit (same context, longer prefix narrows candidates at 0ms)
    const prefixHit = lookupClientWordAiCache(clientCache, {
      modelKey: 'openai::gpt-4o-mini',
      lang: 'zh',
      beforeWord: 'Our method outperforms baselines. ',
      afterWord: ' the variance remains small.',
      typedLower: 'howe',
    })
    expect(prefixHit?.kind).toBe('prefix')
    expect(prefixHit?.items.map(i => i.word)).toEqual(['however'])

    // Different model key isolates cache
    expect(
      lookupClientWordAiCache(clientCache, {
        modelKey: 'deepseek::deepseek-chat',
        lang: 'zh',
        beforeWord: 'Our method outperforms baselines. ',
        afterWord: ' the variance remains small.',
        typedLower: 'how',
      }),
    ).toBeNull()

    // Host cache exact + prefix match
    const hostCache = new Map<string, HostWordAiCacheEntry>()
    storeHostWordAiCache(hostCache, {
      modelKey: 'openai::gpt-4o-mini',
      lang: 'zh',
      beforeTail: 'Our method outperforms baselines. ',
      afterHead: ' the variance remains small.',
      typedLower: 'how',
      items,
      provider: 'openai',
      model: 'gpt-4o-mini',
    })
    const hostHit = lookupHostWordAiCache(hostCache, {
      modelKey: 'openai::gpt-4o-mini',
      lang: 'zh',
      beforeTail: 'Our method outperforms baselines. ',
      afterHead: ' the variance remains small.',
      typedLower: 'howev',
    })
    expect(hostHit?.kind).toBe('prefix')
    expect(hostHit?.items.map(i => i.word)).toEqual(['however'])
  })

  it('uses all the text sent to the model and accounts for the sliding prefix window', () => {
    const client = new Map<string, ClientInlineAiCacheEntry>()
    const host = new Map<string, HostInlineAiCacheEntry>()
    const entry = { modelKey: 'test', prefix: 'A'.repeat(3196) + 'Howe', suffix: '\n'.repeat(90) + 'Next.', completion: 'ver, we agree.' }
    storeClientInlineAiCache(client, entry)
    storeHostInlineAiCache(host, entry)
    for (const query of [{ ...entry, prefix: 'B' + entry.prefix.slice(1) }, { ...entry, suffix: entry.suffix + ' More.' }]) {
      expect(lookupClientInlineAiCache(client, query)).toBeNull()
      expect(lookupHostInlineAiCache(host, query)).toBeNull()
    }
    const typed = { ...entry, prefix: entry.prefix.slice(1) + 'v' }
    expect(lookupClientInlineAiCache(client, typed)?.completion).toBe('er, we agree.')
    expect(lookupHostInlineAiCache(host, typed)?.completion).toBe('er, we agree.')
  })

  it('hits Tab AI context cache on exact match, prefix continuation, and suppresses re-prediction on exact exhaustion', () => {
    const clientCache = new Map<string, ClientInlineAiCacheEntry>()
    const hostCache = new Map<string, HostInlineAiCacheEntry>()

    const basePrefix = 'We study active perception. How'
    const suffix = '\n\\end{abstract}'
    const completion = 'ever, our method remains robust.'

    storeClientInlineAiCache(clientCache, {
      modelKey: 'deepseek::deepseek-chat',
      prefix: basePrefix,
      suffix,
      completion,
    })
    storeHostInlineAiCache(hostCache, {
      modelKey: 'deepseek::deepseek-chat',
      prefix: basePrefix,
      suffix,
      completion,
      provider: 'deepseek',
      model: 'deepseek-chat',
    })

    // Exact context hit
    expect(
      lookupClientInlineAiCache(clientCache, { modelKey: 'deepseek::deepseek-chat', prefix: basePrefix, suffix }),
    ).toEqual({ kind: 'exact', completion })

    // User types "ev" matching AI prediction -> 0ms continuation slice, zero API call
    expect(
      lookupClientInlineAiCache(clientCache, { modelKey: 'deepseek::deepseek-chat', prefix: `${basePrefix}ev`, suffix }),
    ).toEqual({ kind: 'continuation', completion: 'er, our method remains robust.' })
    expect(
      lookupHostInlineAiCache(hostCache, { modelKey: 'deepseek::deepseek-chat', prefix: `${basePrefix}ev`, suffix }),
    ).toMatchObject({ kind: 'continuation', completion: 'er, our method remains robust.' })

    // User finishes typing the exact full AI prediction -> exhausted (no re-prediction until new content)
    expect(
      lookupClientInlineAiCache(clientCache, {
        modelKey: 'deepseek::deepseek-chat',
        prefix: `${basePrefix}${completion}`,
        suffix,
      }),
    ).toEqual({ kind: 'exhausted', completion: '' })
    expect(
      lookupHostInlineAiCache(hostCache, {
        modelKey: 'deepseek::deepseek-chat',
        prefix: `${basePrefix}${completion}`,
        suffix,
      }),
    ).toMatchObject({ kind: 'exhausted', completion: '' })

    // User types genuinely new text after the prediction -> cache miss, ready for new prediction
    expect(
      lookupClientInlineAiCache(clientCache, {
        modelKey: 'deepseek::deepseek-chat',
        prefix: `${basePrefix}${completion} Next`,
        suffix,
      }),
    ).toBeNull()
  })

  it('keeps lintGutter permanently mounted with fixed width so compilation diagnostics never shift editor width', () => {
    const editorSrc = fs.readFileSync(
      path.join(PLUGIN_ROOT, 'src', 'client', 'editor', 'LatexCodeEditor.tsx'),
      'utf-8',
    )
    expect(editorSrc).toContain('lintGutter(),')
    expect(editorSrc).not.toContain('lintGutterCompartment')
    expect(editorSrc).toContain("minWidth: '12px'")
    expect(editorSrc).toContain("maxWidth: '12px'")
    expect(editorSrc).toContain('onDocChange: true')
    expect(editorSrc).toContain('matchedPrevGhost')

    // Ensure Settings config saves immediately sync all open/idle WorkspaceClientStore instances and refresh on return
    const apiSrc = fs.readFileSync(
      path.join(PLUGIN_ROOT, 'src', 'client', 'api.ts'),
      'utf-8',
    )
    expect(apiSrc).toContain('syncStoresAfterConfigSave')
    expect(apiSrc).toContain('if (wasIdle)')
    expect(apiSrc).toContain('void this.refreshConfig()')
  })

  it('supports full extended edition rare/specialized words and ranks strictly by corpus frequency + user recent high-frequency usage', () => {
    // Rare/specialized word without frequency/exam tags is excluded in core mode but included in full mode
    const rareRow = 'eigenvalue,"ˈaɪɡənˌvæljuː","n. characteristic root of a matrix","n. [数] 特征值；本征值",,0,0,,0,0,,,'
    expect(parseEcdictRow(rareRow, false)).toBeNull()
    const fullParsed = parseEcdictRow(rareRow, true)
    expect(fullParsed?.word).toBe('eigenvalue')
    expect(fullParsed?.translation).toContain('特征值')

    // Corpus frequency dominates exam tags: high-frequency word (frq=80, bnc=90) beats rarer Oxford word (frq=15000, bnc=18000)
    const highFreqRank = computeEcdictRank('0', '0', '', '90', '80')
    const rarerOxfordRank = computeEcdictRank('1', '3', 'cet4 cet6', '18000', '15000')
    expect(highFreqRank).toBeGreaterThan(rarerOxfordRank)

    // Bundled ECDICT ranks high-frequency words first (e.g. `problem` before `pro`, `expect` before `exp`)
    const dshHome = makeTempDir('dsh-dict-freq-')
    const bundledDir = path.join(PLUGIN_ROOT, 'assets', 'data')
    const svc = new WordDictionaryService(dshHome, bundledDir)
    expect(svc.getStatus().edition).toBe('bundled')

    const beforePro = svc.lookup('pro', 8)
    expect(beforePro.items[0]?.word).toBe('problem')
    expect(beforePro.items.slice(0, 4).map(i => i.word)).toContain('provide')
    const beforeExp = svc.lookup('exp', 8)
    expect(beforeExp.items[0]?.word).toBe('expect')

    // User recently & frequently uses `probabilistic` -> promoted to #1 and persisted across service reload!
    const now = Date.now()
    svc.recordWordUsage('probabilistic', 3, now, true)
    svc.recordWordUsage('probabilistic', 3, now + 1000, true)
    const afterPro = svc.lookup('pro', 8, now + 2000)
    expect(afterPro.items[0]?.word).toBe('probabilistic')
    expect(afterPro.items[0]?.userFreq).toBeGreaterThan(5)

    // Persisted on disk for next session
    const svcReloaded = new WordDictionaryService(dshHome, bundledDir)
    const reloadedPro = svcReloaded.lookup('pro', 8, now + 3000)
    expect(reloadedPro.items[0]?.word).toBe('probabilistic')

    // Recency decay: 7 days later frecency halves naturally
    const freshScore = computeUserWordFrecency(4, now, now)
    const weekOldScore = computeUserWordFrecency(4, now, now + 7 * 86_400_000)
    expect(weekOldScore).toBeCloseTo(freshScore / 2, 2)

    // Client-side frecency rerank promotes user's recently used word to the front
    const clientFreq = new Map<string, ClientUserWordFreqEntry>()
    recordClientWordUsage(clientFreq, 'propagation', 4, now)
    const reranked = rerankEntriesWithUserFrecency(
      [
        { word: 'problem', translation: 'n. 问题', rank: 6400 },
        { word: 'propagation', translation: 'n. 传播', rank: 3100 },
      ],
      clientFreq,
      now + 500,
    )
    expect(reranked[0]?.word).toBe('propagation')
    expect(reranked[0]?.userFreq).toBeGreaterThan(3)
  })
})
