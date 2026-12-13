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

const MAX_INDEXED_WORDS = 80_000
const CLEAN_WORD_RE = /^[a-zA-Z][a-zA-Z'-]{1,28}$/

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

function computeEcdictRank(oxford: string, collins: string, rawTag: string, bnc: string, frq: string): number {
  let score = 0
  if (oxford === '1') score += 400
  const colNum = Number.parseInt(collins, 10)
  if (Number.isFinite(colNum) && colNum > 0) score += colNum * 70
  if (rawTag.trim()) score += 160
  const bncNum = Number.parseInt(bnc, 10)
  if (Number.isFinite(bncNum) && bncNum > 0) {
    score += Math.max(10, Math.round(320 - Math.min(300, Math.log10(bncNum + 1) * 70)))
  }
  const frqNum = Number.parseInt(frq, 10)
  if (Number.isFinite(frqNum) && frqNum > 0) {
    score += Math.max(10, Math.round(300 - Math.min(280, Math.log10(frqNum + 1) * 65)))
  }
  return score
}

/**
 * Parses an ECDICT CSV line (`word,phonetic,definition,translation,pos,collins,oxford,tag,bnc,frq,...`)
 * into a compact StoredDictEntry, filtering out noisy abbreviations and empty entries.
 */
export function parseEcdictRow(line: string): StoredDictEntry | null {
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
  if (!hasImportance) return null

  return {
    lower: word.toLowerCase(),
    word,
    phonetic,
    translation: restoreNewlines(translation),
    definition: restoreNewlines(definition),
    tag: formatExamTags(rawTag, oxford, collins),
    rank: computeEcdictRank(oxford, collins, rawTag, bnc, frq),
  }
}

export class WordDictionaryService {
  private readonly dir: string
  private readonly indexPath: string
  private readonly metaPath: string
  private readonly bundledIndexPath: string | null
  private readonly builtinEntries: StoredDictEntry[]
  private ecdictEntries: StoredDictEntry[] | null = null
  private loadedFromDisk = false
  private loadedSource: 'downloaded' | 'bundled' | null = null
  private bundledEntryCount = 0
  private meta: DictMetaFile | null = null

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
   * Returns entries sorted by exact-match priority, frequency/importance rank, and word length.
   */
  lookup(prefixRaw: string, limit = 25): { items: DictionaryWordEntry[]; source: 'ecdict' | 'builtin' } {
    const prefix = prefixRaw.trim().toLowerCase()
    const cap = Math.max(1, Math.min(60, limit))
    if (prefix.length < 2) {
      return { items: [], source: this.ecdictEntries ? 'ecdict' : 'builtin' }
    }

    this.ensureDiskIndexLoaded()
    const hasEcdict = Boolean(this.ecdictEntries && this.ecdictEntries.length > 0)
    const merged = new Map<string, StoredDictEntry>()

    const collectPrefix = (sortedList: StoredDictEntry[], rankBonus: number): void => {
      let lo = 0
      let hi = sortedList.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (sortedList[mid]!.lower < prefix) lo = mid + 1
        else hi = mid
      }
      // Scan bounded window of matching prefix entries (enough to find highest-frequency words)
      const scanCap = Math.min(sortedList.length, lo + 800)
      for (let i = lo; i < scanCap; i++) {
        const item = sortedList[i]!
        if (!item.lower.startsWith(prefix)) break
        const existing = merged.get(item.lower)
        const boostedRank = item.rank + rankBonus
        if (!existing || boostedRank > existing.rank) {
          merged.set(item.lower, {
            ...item,
            rank: boostedRank,
            translation: item.translation || existing?.translation || '',
            definition: item.definition || existing?.definition || '',
            phonetic: item.phonetic || existing?.phonetic || '',
            tag: item.tag || existing?.tag || '',
          })
        }
      }
    }

    if (hasEcdict && this.ecdictEntries) {
      collectPrefix(this.ecdictEntries, 0)
    }
    // Always merge built-in academic vocabulary with a mild relevance boost for paper writing
    collectPrefix(this.builtinEntries, 140)

    const ranked = [...merged.values()]
      .sort((a, b) => {
        const aExact = a.lower === prefix ? 1 : 0
        const bExact = b.lower === prefix ? 1 : 0
        if (aExact !== bExact) return bExact - aExact
        if (b.rank !== a.rank) return b.rank - a.rank
        if (a.word.length !== b.word.length) return a.word.length - b.word.length
        return a.lower.localeCompare(b.lower)
      })
      .slice(0, cap)
      .map(
        (e): DictionaryWordEntry => ({
          word: e.word,
          phonetic: e.phonetic || undefined,
          translation: e.translation,
          definition: e.definition || undefined,
          tag: e.tag || undefined,
          rank: e.rank,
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
  startDownload(customUrl?: string): DictionaryStatus {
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

    void this.runDownloadTask(url, ac.signal)
    return this.getStatus()
  }

  async downloadAndIndexNow(customUrl?: string): Promise<DictionaryStatus> {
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
    await this.runDownloadTask(url, ac.signal)
    return this.getStatus()
  }

  private async runDownloadTask(url: string, signal: AbortSignal): Promise<void> {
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
        const entry = parseEcdictRow(line)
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
      const topRanked = [...dedup.values()]
        .sort((a, b) => b.rank - a.rank)
        .slice(0, MAX_INDEXED_WORDS)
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
