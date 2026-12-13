/**
 * English Word Completion Dictionary Engine:
 * - Zero-download built-in academic core dictionary (~260+ high-frequency paper words)
 * - Optional one-click download of open-source ECDICT (skywind3000/ECDICT, MIT License),
 *   stream-parsed into a compact sorted local TSV index (~60,000+ clean English words with
 *   IPA phonetics, Chinese translation, English definition, exam tags, and frequency rank).
 * - Sub-millisecond binary-search prefix lookup + AI word-suggestion JSON parser.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import type { DictionaryStatus, DictionaryWordEntry } from '../../shared/types.js'
import { BUILTIN_ACADEMIC_DICTIONARY } from './academic-core-dict.js'

export const ECDICT_SOURCE_NAME = 'ECDICT (skywind3000/ECDICT)'
export const ECDICT_LICENSE = 'MIT'
export const ECDICT_RAW_URL = 'https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv'

const MAX_CORE_INDEXED_WORDS = 80_000
const MAX_FULL_INDEXED_WORDS = 450_000
const CLEAN_WORD_RE = /^[a-zA-Z][a-zA-Z'-]{1,28}$/
const USER_FREQ_HALF_LIFE_DAYS = 7
const USER_FREQ_MAX_ENTRIES = 800
const USER_FREQ_ACTIVE_THRESHOLD = 0.4

interface UserWordFreqRecord {
  count: number
  lastUsedAt: number
}

/**
 * Exponentially decayed frecency score (7-day half-life) so recently & frequently used words
 * naturally float to the top of word completions and gradually fade when unused.
 */
export function computeUserWordFrecency(count: number, lastUsedAt: number, now = Date.now()): number {
  if (!Number.isFinite(count) || count <= 0) return 0
  const ageDays = Math.max(0, (now - lastUsedAt) / 86_400_000)
  return count * Math.pow(0.5, ageDays / USER_FREQ_HALF_LIFE_DAYS)
}

interface StoredDictEntry {
  lower: string
  word: string
  phonetic: string
  translation: string
  definition: string
  tag: string
  rank: number
}

interface DictMetaFile {
  sourceName: string
  license: string
  sourceUrl: string
  wordCount: number
  updatedAt: number
}

/**
 * Parses a single RFC-4180 CSV line (handles quoted commas and escaped `""`).
 */
export function parseCsvRow(line: string): string[] {
  const fields: string[] = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          cur += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cur += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      fields.push(cur)
      cur = ''
    } else {
      cur += ch
    }
  }
  fields.push(cur)
  return fields
}

function sanitizeTsvField(raw: string): string {
  return raw
    .replace(/\t/g, ' ')
    .replace(/\r/g, '')
    .replace(/\n/g, '\\n')
    .trim()
}

function restoreNewlines(raw: string): string {
  return raw.replace(/\\n/g, '\n').trim()
}

function formatExamTags(rawTag: string, oxford: string, collins: string): string {
  const labels: string[] = []
  const tokenSet = new Set(rawTag.toLowerCase().split(/\s+/).filter(Boolean))
  if (oxford === '1') labels.push('Oxford')
  const ordered: ReadonlyArray<readonly [string, string]> = [
    ['cet4', 'CET4'],
    ['cet6', 'CET6'],
    ['ielts', 'IELTS'],
    ['toefl', 'TOEFL'],
    ['gre', 'GRE'],
    ['ky', '考研'],
    ['gk', '高考'],
    ['zk', '中考'],
  ]
  for (const [key, label] of ordered) {
    if (tokenSet.has(key) && !labels.includes(label)) {
      labels.push(label)
      if (labels.length >= 3) break
    }
  }
  const colNum = Number.parseInt(collins, 10)
  if (Number.isFinite(colNum) && colNum >= 3 && labels.length < 3) {
    labels.push(`Collins ${colNum}★`)
  }
  return labels.slice(0, 3).join(' · ')
}

/**
 * Computes dictionary frequency-first rank score:
 * - Primary (1000..10000): ECDICT real corpus frequency (`frq` contemporary corpus + `bnc` British National Corpus).
 *   Lower corpus rank number (e.g. 1..500) => higher frequency => strictly higher score.
 * - Secondary (0..425): Collins stars / Oxford 3000 / exam tags for tie-breaking & unranked words.
 */
export function computeEcdictRank(
  oxford: string,
  collins: string,
  rawTag: string,
  bnc: string,
  frq: string,
): number {
  const bncNum = Number.parseInt(bnc, 10)
  const frqNum = Number.parseInt(frq, 10)
  const hasBnc = Number.isFinite(bncNum) && bncNum > 0
  const hasFrq = Number.isFinite(frqNum) && frqNum > 0

  let freqScore = 0
  if (hasFrq || hasBnc) {
    const effFreq = hasFrq && hasBnc
      ? frqNum * 0.55 + bncNum * 0.45
      : hasFrq
        ? frqNum * 1.15
        : bncNum * 1.15
    freqScore = Math.max(1000, Math.round(10_000 - Math.log10(effFreq + 1) * 1800))
  }

  let secondary = 0
  const colNum = Number.parseInt(collins, 10)
  if (Number.isFinite(colNum) && colNum > 0) secondary += colNum * 45
  if (oxford === '1') secondary += 120
  if (rawTag.trim()) secondary += 60

  return freqScore + secondary
}

/**
 * Parses an ECDICT CSV line (`word,phonetic,definition,translation,pos,collins,oxford,tag,bnc,frq,...`)
 * into a compact StoredDictEntry.
 * - `includeRare = false`: core edition (only words with corpus frequency / exam / Oxford / Collins tags).
 * - `includeRare = true`: full extended edition (includes rare, domain-specific, and specialized single words).
 */
export function parseEcdictRow(line: string, includeRare = false): StoredDictEntry | null {
  if (!line || line.startsWith('word,')) return null
  const cols = parseCsvRow(line)
  if (cols.length < 10) return null
  const word = (cols[0] ?? '').trim()
  if (!CLEAN_WORD_RE.test(word)) return null

  const phonetic = (cols[1] ?? '').trim()
  const definition = (cols[2] ?? '').trim()
  const translation = (cols[3] ?? '').trim()
  const collins = (cols[5] ?? '').trim()
  const oxford = (cols[6] ?? '').trim()
  const rawTag = (cols[7] ?? '').trim()
  const bnc = (cols[8] ?? '').trim()
  const frq = (cols[9] ?? '').trim()

  if (!translation && !definition) return null

  const bncNum = Number.parseInt(bnc, 10) || 0
  const frqNum = Number.parseInt(frq, 10) || 0
  const colNum = Number.parseInt(collins, 10) || 0
  const hasImportance = oxford === '1' || colNum > 0 || rawTag.length > 0 || bncNum > 0 || frqNum > 0
  if (!includeRare && !hasImportance) return null

  let rank = computeEcdictRank(oxford, collins, rawTag, bnc, frq)
  if (rank === 0 && translation && definition) {
    rank = 20
  } else if (rank === 0 && translation) {
    rank = 10
  }

  return {
    lower: word.toLowerCase(),
    word,
    phonetic,
    translation: restoreNewlines(translation),
    definition: restoreNewlines(definition),
    tag: formatExamTags(rawTag, oxford, collins),
    rank,
  }
}

export class WordDictionaryService {
  private readonly dir: string
  private readonly indexPath: string
  private readonly metaPath: string
  private readonly userFreqPath: string
  private readonly bundledIndexPath: string | null
  private readonly builtinEntries: StoredDictEntry[]
  private ecdictEntries: StoredDictEntry[] | null = null
  private loadedFromDisk = false
  private loadedSource: 'downloaded' | 'bundled' | null = null
  private bundledEntryCount = 0
  private meta: DictMetaFile | null = null
  private userFreqMap = new Map<string, UserWordFreqRecord>()
  private userFreqSaveTimer: ReturnType<typeof setTimeout> | null = null

  private downloading = false
  private phase: DictionaryStatus['phase'] = 'idle'
  private downloadedBytes = 0
  private totalBytes = 0
  private parsedCount = 0
  private lastError: string | undefined
  private activeAbort: AbortController | null = null

  constructor(dshHome?: string, bundledDataDir?: string) {
    const baseHome = dshHome || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
    this.dir = path.join(baseHome, 'dsh-latex-workshop', 'dictionaries')
    this.indexPath = path.join(this.dir, 'ecdict-index.tsv')
    this.metaPath = path.join(this.dir, 'meta.json')
    this.userFreqPath = path.join(this.dir, 'user-word-freq.json')
    this.bundledIndexPath = bundledDataDir
      ? path.join(bundledDataDir, 'ecdict-index.tsv.gz')
      : null
    this.builtinEntries = BUILTIN_ACADEMIC_DICTIONARY.map(item => ({
      lower: item.word.toLowerCase(),
      word: item.word,
      phonetic: item.phonetic ?? '',
      translation: item.translation,
      definition: item.definition ?? '',
      tag: item.tag ?? 'Academic',
      rank: item.rank ?? 500,
    }))
    this.readMetaFromDisk()
    this.loadUserFreqFromDisk()
  }

  private loadUserFreqFromDisk(): void {
    try {
      if (!fs.existsSync(this.userFreqPath)) return
      const parsed = JSON.parse(fs.readFileSync(this.userFreqPath, 'utf-8')) as Record<string, UserWordFreqRecord>
      if (!parsed || typeof parsed !== 'object') return
      for (const [k, v] of Object.entries(parsed)) {
        if (
          typeof k === 'string' &&
          v &&
          typeof v.count === 'number' &&
          typeof v.lastUsedAt === 'number' &&
          Number.isFinite(v.count) &&
          v.count > 0
        ) {
          this.userFreqMap.set(k.toLowerCase(), { count: v.count, lastUsedAt: v.lastUsedAt })
        }
      }
    } catch {
      // Ignore malformed user frequency file.
    }
  }

  private persistUserFreqNow(now = Date.now()): void {
    try {
      if (this.userFreqMap.size > USER_FREQ_MAX_ENTRIES) {
        const sorted = [...this.userFreqMap.entries()]
          .map(([k, rec]) => ({ k, rec, score: computeUserWordFrecency(rec.count, rec.lastUsedAt, now) }))
          .sort((a, b) => b.score - a.score)
          .slice(0, USER_FREQ_MAX_ENTRIES)
        this.userFreqMap = new Map(sorted.map(x => [x.k, x.rec]))
      }
      fs.mkdirSync(this.dir, { recursive: true })
      const obj: Record<string, UserWordFreqRecord> = {}
      for (const [k, v] of this.userFreqMap) {
        obj[k] = v
      }
      const tmp = `${this.userFreqPath}.tmp-${process.pid}`
      fs.writeFileSync(tmp, JSON.stringify(obj), 'utf-8')
      fs.renameSync(tmp, this.userFreqPath)
    } catch {
      // Ignore disk write errors for usage telemetry.
    }
  }

  recordWordUsage(wordRaw: string, weight = 1, now = Date.now(), immediateFlush = false): void {
    const clean = wordRaw.trim().toLowerCase()
    if (!CLEAN_WORD_RE.test(clean)) return
    const delta = Math.max(0.25, Math.min(10, Number.isFinite(weight) ? weight : 1))
    const prev = this.userFreqMap.get(clean)
    const decayedPrev = prev ? computeUserWordFrecency(prev.count, prev.lastUsedAt, now) : 0
    this.userFreqMap.set(clean, {
      count: Math.min(500, +(decayedPrev + delta).toFixed(3)),
      lastUsedAt: now,
    })
    if (immediateFlush) {
      if (this.userFreqSaveTimer) {
        clearTimeout(this.userFreqSaveTimer)
        this.userFreqSaveTimer = null
      }
      this.persistUserFreqNow(now)
      return
    }
    if (!this.userFreqSaveTimer) {
      this.userFreqSaveTimer = setTimeout(() => {
        this.userFreqSaveTimer = null
        this.persistUserFreqNow()
      }, 600)
    }
  }

  getUserWordFrecency(wordLower: string, now = Date.now()): number {
    const rec = this.userFreqMap.get(wordLower)
    if (!rec) return 0
    return computeUserWordFrecency(rec.count, rec.lastUsedAt, now)
  }

  private hasBundledArchive(): boolean {
    return Boolean(this.bundledIndexPath && fs.existsSync(this.bundledIndexPath))
  }

  private parseTsvText(raw: string): StoredDictEntry[] {
    const lines = raw.split('\n')
    const entries: StoredDictEntry[] = []
    for (const line of lines) {
      if (!line) continue
      const parts = line.split('\t')
      const word = parts[0]
      if (!word) continue
      entries.push({
        lower: word.toLowerCase(),
        word,
        phonetic: parts[1] ?? '',
        translation: restoreNewlines(parts[2] ?? ''),
        definition: restoreNewlines(parts[3] ?? ''),
        tag: parts[4] ?? '',
        rank: Number.parseInt(parts[5] ?? '0', 10) || 0,
      })
    }
    return entries
  }

  private readMetaFromDisk(): void {
    try {
      if (fs.existsSync(this.metaPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.metaPath, 'utf-8')) as DictMetaFile
        if (parsed && typeof parsed.wordCount === 'number') {
          this.meta = parsed
          return
        }
      }
    } catch {
      // Ignore corrupt meta file.
    }
    this.meta = null
  }

  private ensureDiskIndexLoaded(): void {
    if (this.loadedFromDisk) return
    this.loadedFromDisk = true
    if (fs.existsSync(this.indexPath)) {
      try {
        const raw = fs.readFileSync(this.indexPath, 'utf-8')
        const entries = this.parseTsvText(raw)
        if (entries.length > 0) {
          this.ecdictEntries = entries
          this.loadedSource = 'downloaded'
          return
        }
      } catch {
        // Fall through to bundled archive if downloaded file is corrupt.
      }
    }
    if (this.bundledIndexPath && fs.existsSync(this.bundledIndexPath)) {
      try {
        const gz = fs.readFileSync(this.bundledIndexPath)
        const raw = zlib.gunzipSync(gz).toString('utf-8')
        const entries = this.parseTsvText(raw)
        if (entries.length > 0) {
          this.ecdictEntries = entries
          this.bundledEntryCount = entries.length
          this.loadedSource = 'bundled'
          return
        }
      } catch {
        // Ignore bundled read errors and fall back to built-in academic core.
      }
    }
    this.ecdictEntries = null
    this.loadedSource = null
  }

  getStatus(): DictionaryStatus {
    const hasDownloaded = fs.existsSync(this.indexPath)
    const hasBundled = this.hasBundledArchive()
    const installed = hasDownloaded || hasBundled
    let bundledBytes = 0
    if (hasBundled && this.bundledIndexPath) {
      try {
        bundledBytes = fs.statSync(this.bundledIndexPath).size
      } catch {
        bundledBytes = 0
      }
    }
    let diskBytes = 0
    if (hasDownloaded) {
      try {
        diskBytes = fs.statSync(this.indexPath).size
      } catch {
        diskBytes = 0
      }
    } else if (hasBundled) {
      diskBytes = bundledBytes
      if (!this.loadedFromDisk) {
        this.ensureDiskIndexLoaded()
      }
    }
    const wordCount = hasDownloaded
      ? (this.loadedSource === 'downloaded' && this.ecdictEntries ? this.ecdictEntries.length : (this.meta?.wordCount ?? 0))
      : hasBundled
        ? (this.bundledEntryCount || this.ecdictEntries?.length || 58199)
        : this.builtinEntries.length
    return {
      installed,
      bundled: hasBundled && !hasDownloaded,
      edition: hasDownloaded ? 'full' : (hasBundled ? 'bundled' : 'builtin'),
      bundledWordCount: hasBundled ? (this.bundledEntryCount || this.ecdictEntries?.length || 58199) : 0,
      bundledBytes,
      source: installed ? 'ecdict' : 'builtin',
      wordCount,
      builtinCount: this.builtinEntries.length,
      diskBytes,
      updatedAt: hasDownloaded ? this.meta?.updatedAt : undefined,
      downloading: this.downloading,
      phase: this.downloading ? this.phase : (installed ? 'ready' : (this.lastError ? 'error' : 'idle')),
      downloadedBytes: this.downloadedBytes,
      totalBytes: this.totalBytes,
      parsedCount: this.parsedCount,
      error: this.lastError,
      license: ECDICT_LICENSE,
      sourceName: ECDICT_SOURCE_NAME,
      sourceUrl: ECDICT_RAW_URL,
    }
  }

  /**
   * Fast binary-search prefix lookup across installed ECDICT + built-in academic core words.
   * Ranking priority:
   * 1. User's recent high-frequency words (exponentially decayed frecency)
   * 2. Exact match (among non-user-boosted words)
   * 3. Dictionary corpus frequency (`frq` + `bnc` rank)
   * 4. Word length & alphabetical tie-breaker
   */
  lookup(prefixRaw: string, limit = 25, now = Date.now()): { items: DictionaryWordEntry[]; source: 'ecdict' | 'builtin' } {
    const prefix = prefixRaw.trim().toLowerCase()
    const cap = Math.max(1, Math.min(60, limit))
    if (prefix.length < 2) {
      return { items: [], source: this.ecdictEntries ? 'ecdict' : 'builtin' }
    }

    this.ensureDiskIndexLoaded()
    const hasEcdict = Boolean(this.ecdictEntries && this.ecdictEntries.length > 0)
    const merged = new Map<string, StoredDictEntry>()

    const collectPrefix = (sortedList: StoredDictEntry[], rankBonus: number, preserveExistingRank = false): void => {
      let lo = 0
      let hi = sortedList.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (sortedList[mid]!.lower < prefix) lo = mid + 1
        else hi = mid
      }
      // Generous scan cap so full 300k+ word dictionary never misses high-frequency words on common prefixes (e.g. "pro", "con")
      const scanCap = Math.min(sortedList.length, lo + 25_000)
      for (let i = lo; i < scanCap; i++) {
        const item = sortedList[i]!
        if (!item.lower.startsWith(prefix)) break
        const existing = merged.get(item.lower)
        const boostedRank = item.rank + rankBonus
        if (!existing) {
          merged.set(item.lower, { ...item, rank: boostedRank })
        } else if (!preserveExistingRank && boostedRank > existing.rank) {
          merged.set(item.lower, {
            ...item,
            rank: boostedRank,
            translation: item.translation || existing.translation || '',
            definition: item.definition || existing.definition || '',
            phonetic: item.phonetic || existing.phonetic || '',
            tag: item.tag || existing.tag || '',
          })
        } else {
          // Enrich missing fields without distorting corpus frequency rank
          merged.set(item.lower, {
            ...existing,
            translation: existing.translation || item.translation || '',
            definition: existing.definition || item.definition || '',
            phonetic: existing.phonetic || item.phonetic || '',
            tag: existing.tag || item.tag || '',
          })
        }
      }
    }

    if (hasEcdict && this.ecdictEntries) {
      collectPrefix(this.ecdictEntries, 0, false)
      // Enrich with built-in academic definitions without overriding real ECDICT corpus frequency
      collectPrefix(this.builtinEntries, 0, true)
    } else {
      collectPrefix(this.builtinEntries, 0, false)
    }

    const scored = [...merged.values()].map(entry => {
      const userScore = this.getUserWordFrecency(entry.lower, now)
      return { entry, userScore }
    })

    const ranked = scored
      .sort((a, b) => {
        const aBoost = a.userScore >= USER_FREQ_ACTIVE_THRESHOLD ? a.userScore : 0
        const bBoost = b.userScore >= USER_FREQ_ACTIVE_THRESHOLD ? b.userScore : 0
        if (aBoost !== bBoost) return bBoost - aBoost
        if (b.entry.rank !== a.entry.rank) return b.entry.rank - a.entry.rank
        const aExact = a.entry.lower === prefix ? 1 : 0
        const bExact = b.entry.lower === prefix ? 1 : 0
        if (aExact !== bExact) return bExact - aExact
        if (a.entry.word.length !== b.entry.word.length) return a.entry.word.length - b.entry.word.length
        return a.entry.lower.localeCompare(b.entry.lower)
      })
      .slice(0, cap)
      .map(
        ({ entry: e, userScore }): DictionaryWordEntry => ({
          word: e.word,
          phonetic: e.phonetic || undefined,
          translation: e.translation,
          definition: e.definition || undefined,
          tag: e.tag || undefined,
          rank: e.rank,
          userFreq: userScore >= USER_FREQ_ACTIVE_THRESHOLD ? +userScore.toFixed(2) : undefined,
        }),
      )

    return {
      items: ranked,
      source: hasEcdict ? 'ecdict' : 'builtin',
    }
  }

  /**
   * Starts streaming download + indexing of open-source ECDICT CSV.
   * Returns immediately with current status while running in background so Settings UI
   * can smoothly poll live download progress without hitting HTTP timeouts.
   */
  startDownload(customUrl?: string, includeRare = true): DictionaryStatus {
    if (this.downloading) {
      return this.getStatus()
    }
    const url = (customUrl && /^https?:\/\//i.test(customUrl.trim()))
      ? customUrl.trim()
      : ECDICT_RAW_URL
    this.downloading = true
    this.phase = 'downloading'
    this.downloadedBytes = 0
    this.totalBytes = 0
    this.parsedCount = 0
    this.lastError = undefined
    const ac = new AbortController()
    this.activeAbort = ac

    void this.runDownloadTask(url, ac.signal, includeRare)
    return this.getStatus()
  }

  async downloadAndIndexNow(customUrl?: string, includeRare = true): Promise<DictionaryStatus> {
    const url = (customUrl && /^https?:\/\//i.test(customUrl.trim()))
      ? customUrl.trim()
      : ECDICT_RAW_URL
    if (this.downloading) {
      return this.getStatus()
    }
    this.downloading = true
    this.phase = 'downloading'
    this.downloadedBytes = 0
    this.totalBytes = 0
    this.parsedCount = 0
    this.lastError = undefined
    const ac = new AbortController()
    this.activeAbort = ac
    await this.runDownloadTask(url, ac.signal, includeRare)
    return this.getStatus()
  }

  private async runDownloadTask(url: string, signal: AbortSignal, includeRare = true): Promise<void> {
    try {
      const resp = await fetch(url, {
        signal,
        headers: {
          Accept: 'text/csv,text/plain,*/*',
          'User-Agent': 'dsh-latex-workshop/1.0',
        },
      })
      if (!resp.ok || !resp.body) {
        throw new Error(`HTTP ${resp.status} while downloading dictionary`)
      }
      const cl = Number.parseInt(resp.headers.get('content-length') || '0', 10)
      this.totalBytes = Number.isFinite(cl) && cl > 0 ? cl : 0

      const reader = resp.body.getReader()
      const decoder = new TextDecoder('utf-8')
      let leftover = ''
      const dedup = new Map<string, StoredDictEntry>()

      const ingestLine = (line: string): void => {
        const entry = parseEcdictRow(line, includeRare)
        if (!entry) return
        const prev = dedup.get(entry.lower)
        if (!prev || entry.rank > prev.rank) {
          dedup.set(entry.lower, entry)
        }
        this.parsedCount = dedup.size
      }

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        if (value) {
          this.downloadedBytes += value.byteLength
          const text = leftover + decoder.decode(value, { stream: true })
          let start = 0
          for (let i = 0; i < text.length; i++) {
            if (text.charCodeAt(i) === 10) {
              const line = i > start && text.charCodeAt(i - 1) === 13
                ? text.slice(start, i - 1)
                : text.slice(start, i)
              ingestLine(line)
              start = i + 1
            }
          }
          leftover = text.slice(start)
        }
      }
      const tail = leftover + decoder.decode()
      if (tail.trim()) ingestLine(tail.replace(/\r$/, ''))

      if (dedup.size < 100) {
        throw new Error(`Downloaded CSV contained too few valid dictionary entries (${dedup.size})`)
      }

      this.phase = 'indexing'
      const maxWords = includeRare ? MAX_FULL_INDEXED_WORDS : MAX_CORE_INDEXED_WORDS
      const topRanked = [...dedup.values()]
        .sort((a, b) => b.rank - a.rank)
        .slice(0, maxWords)
        .sort((a, b) => a.lower.localeCompare(b.lower))

      fs.mkdirSync(this.dir, { recursive: true })
      const tmpPath = `${this.indexPath}.tmp`
      const tsvLines = topRanked.map(e =>
        [
          sanitizeTsvField(e.word),
          sanitizeTsvField(e.phonetic),
          sanitizeTsvField(e.translation),
          sanitizeTsvField(e.definition),
          sanitizeTsvField(e.tag),
          String(e.rank),
        ].join('\t'),
      )
      fs.writeFileSync(tmpPath, tsvLines.join('\n'), 'utf-8')
      fs.renameSync(tmpPath, this.indexPath)

      const nextMeta: DictMetaFile = {
        sourceName: ECDICT_SOURCE_NAME,
        license: ECDICT_LICENSE,
        sourceUrl: url,
        wordCount: topRanked.length,
        updatedAt: Date.now(),
      }
      fs.writeFileSync(this.metaPath, JSON.stringify(nextMeta, null, 2), 'utf-8')

      this.meta = nextMeta
      this.ecdictEntries = topRanked
      this.loadedSource = 'downloaded'
      this.loadedFromDisk = true
      this.parsedCount = topRanked.length
      this.phase = 'ready'
      this.lastError = undefined
    } catch (err) {
      if (signal.aborted) {
        this.phase = 'idle'
        this.lastError = undefined
      } else {
        this.phase = 'error'
        this.lastError = err instanceof Error ? err.message : String(err)
      }
    } finally {
      this.downloading = false
      if (this.activeAbort?.signal === signal) {
        this.activeAbort = null
      }
    }
  }

  deleteDownloaded(): DictionaryStatus {
    if (this.activeAbort) {
      this.activeAbort.abort()
      this.activeAbort = null
    }
    this.downloading = false
    this.phase = 'idle'
    this.downloadedBytes = 0
    this.totalBytes = 0
    this.parsedCount = 0
    this.lastError = undefined
    this.ecdictEntries = null
    this.loadedSource = null
    this.meta = null
    this.loadedFromDisk = false
    for (const p of [this.indexPath, `${this.indexPath}.tmp`, this.metaPath]) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p)
      } catch {
        // Ignore cleanup errors.
      }
    }
    return this.getStatus()
  }
}

function normalizeAiWordItem(rawItem: unknown, idx: number): DictionaryWordEntry | null {
  if (!rawItem || typeof rawItem !== 'object') return null
  const obj = rawItem as Record<string, unknown>
  const word = (
    (typeof obj.word === 'string' && obj.word) ||
    (typeof obj.candidate === 'string' && obj.candidate) ||
    (typeof obj.text === 'string' && obj.text) ||
    ''
  ).trim()
  if (!word || !/^[a-zA-Z][a-zA-Z' -]{0,36}$/.test(word)) return null
  const translation =
    (typeof obj.translation === 'string' && obj.translation.trim()) ||
    (typeof obj.meaning === 'string' && obj.meaning.trim()) ||
    (typeof obj.explanation === 'string' && obj.explanation.trim()) ||
    (typeof obj.zh === 'string' && obj.zh.trim()) ||
    (typeof obj.definition === 'string' && obj.definition.trim()) ||
    ''
  const definition =
    typeof obj.definition === 'string' && obj.definition.trim() !== translation
      ? obj.definition.trim()
      : (typeof obj.en === 'string' ? obj.en.trim() : undefined)
  const phonetic = typeof obj.phonetic === 'string'
    ? obj.phonetic.trim().replace(/^\/|\/$/g, '')
    : (typeof obj.ipa === 'string' ? obj.ipa.trim().replace(/^\/|\/$/g, '') : undefined)
  return {
    word,
    phonetic: phonetic || undefined,
    translation,
    definition: definition || undefined,
    tag: 'AI',
    rank: 1000 - idx * 10,
  }
}

function extractBalancedJsonObjects(text: string): unknown[] {
  const results: unknown[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') {
      if (depth === 0) start = i
      depth++
    } else if (ch === '}' && depth > 0) {
      depth--
      if (depth === 0 && start >= 0) {
        const snippet = text.slice(start, i + 1)
        try {
          results.push(JSON.parse(snippet))
        } catch {
          // Ignore malformed individual object fragment.
        }
        start = -1
      }
    }
  }
  return results
}

function extractPlainTextWordSuggestions(raw: string, maxItems: number): DictionaryWordEntry[] {
  const out: DictionaryWordEntry[] = []
  const seen = new Set<string>()
  const lines = raw.split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim().replace(/^(?:[-*•]|\d+[.)、])\s*/, '')
    if (!trimmed) continue
    const m = /^\*{0,2}([a-zA-Z][a-zA-Z'-]{1,32})\*{0,2}(?:\s*(?:\(|\[)?\/([^/\])]+)\/(?:\)|\])?)?\s*(?:[-–—:：|]\s*(.+))?$/.exec(trimmed)
    if (!m) continue
    const word = m[1]!.trim()
    const key = word.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      word,
      phonetic: m[2]?.trim() || undefined,
      translation: (m[3] ?? '').trim(),
      tag: 'AI',
      rank: 1000 - out.length * 10,
    })
    if (out.length >= maxItems) break
  }
  return out
}

/**
 * Parses AI word-completion output into clean DictionaryWordEntry items.
 * Resilient to markdown fences, wrapped JSON objects (`{"words":[...]}`),
 * truncated JSON arrays, and numbered plain-text fallback lists.
 */
export function parseAiWordSuggestions(raw: string, maxItems = 8): DictionaryWordEntry[] {
  if (!raw) return []
  let cleaned = raw.trim()
  const fence = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence?.[1]) {
    cleaned = fence[1].trim()
  } else if (cleaned.startsWith('```')) {
    // Handle truncated fenced block (opening ```json without closing ```)
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').trim()
  }

  let candidateList: unknown[] = []
  const tryParseJson = (src: string): unknown | null => {
    try {
      return JSON.parse(src)
    } catch {
      return null
    }
  }

  const parsedDirect = tryParseJson(cleaned)
  if (Array.isArray(parsedDirect)) {
    candidateList = parsedDirect
  } else if (parsedDirect && typeof parsedDirect === 'object') {
    const obj = parsedDirect as Record<string, unknown>
    for (const key of ['words', 'candidates', 'suggestions', 'items', 'results', 'data']) {
      if (Array.isArray(obj[key])) {
        candidateList = obj[key] as unknown[]
        break
      }
    }
  }

  if (candidateList.length === 0) {
    const start = cleaned.indexOf('[')
    const end = cleaned.lastIndexOf(']')
    if (start >= 0 && end > start) {
      const sliced = tryParseJson(cleaned.slice(start, end + 1))
      if (Array.isArray(sliced)) {
        candidateList = sliced
      }
    }
  }

  // Fallback 1: recover all complete JSON objects even if the trailing JSON array was truncated
  if (candidateList.length === 0 && cleaned.includes('{')) {
    candidateList = extractBalancedJsonObjects(cleaned)
  }

  const out: DictionaryWordEntry[] = []
  const seen = new Set<string>()
  for (const item of candidateList) {
    const normalized = normalizeAiWordItem(item, out.length)
    if (!normalized) continue
    const key = normalized.word.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(normalized)
    if (out.length >= maxItems) break
  }

  if (out.length > 0) return out
  // Fallback 2: plain numbered/bulleted text lines
  return extractPlainTextWordSuggestions(cleaned, maxItems)
}
