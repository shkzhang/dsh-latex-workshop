/**
 * Standalone LaTeX file history & line-level diff engine.
 * Stores content-addressed snapshots under `$DSH_HOME/dsh-latex-workshop/history/<workspace-hash>/`
 * so the user's paper repository stays completely clean (zero untracked clutter).
 */
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { DiffLine, HistorySource, LatexHistoryDiff, LatexHistoryEntry } from '../shared/types.js'

const MAX_AUTO_ENTRIES = 300
const MAX_DIFF_LINES_FOR_EXACT_LCS = 1600

export interface RecordHistoryOptions {
  autoSave?: boolean
  force?: boolean
  now?: number
}

export interface SnapshotThrottleInput {
  source: HistorySource
  autoSave?: boolean
  force?: boolean
  hasPrevious: boolean
  sameHash: boolean
  addedLines: number
  removedLines: number
  charDelta: number
  elapsedMs: number
}

/**
 * Computes true single-span edit magnitude (characters inserted/deleted after trimming
 * matching prefix & suffix) so a 1-char typo on a 700-char wrapped LaTeX paragraph
 * yields ~1 instead of 700, while rewriting or adding a paragraph yields its real size.
 */
export function computeTextChangeMagnitude(before: string, after: string): number {
  if (before === after) return 0
  let prefix = 0
  const minLen = Math.min(before.length, after.length)
  while (prefix < minLen && before.charCodeAt(prefix) === after.charCodeAt(prefix)) {
    prefix++
  }
  let suffix = 0
  while (
    suffix < minLen - prefix &&
    before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)
  ) {
    suffix++
  }
  const removedMid = before.length - prefix - suffix
  const addedMid = after.length - prefix - suffix
  return Math.max(removedMid, addedMid)
}

/**
 * Smart version snapshot policy:
 * - Prevents auto-save / rapid manual-save / auto-build from flooding paper history.
 * - Always preserves initial baselines, manual checkpoints, restore backups, and external/AI edits.
 * - Records editor saves / builds only when edits are substantial OR enough time has elapsed.
 */
export function shouldRecordVersionSnapshot(input: SnapshotThrottleInput): boolean {
  if (input.sameHash && input.source !== 'checkpoint') return false
  if (!input.hasPrevious || input.force) return true
  if (
    input.source === 'checkpoint' ||
    input.source === 'restore-backup' ||
    input.source === 'ai-change'
  ) {
    return true
  }

  const changedLines = input.addedLines + input.removedLines
  if (input.source === 'save' && input.autoSave) {
    return changedLines >= 15 || input.charDelta >= 500 || input.elapsedMs >= 5 * 60 * 1000
  }
  if (input.source === 'save') {
    return changedLines >= 8 || input.charDelta >= 300 || input.elapsedMs >= 2 * 60 * 1000
  }
  if (input.source === 'build') {
    return changedLines >= 8 || input.charDelta >= 300 || input.elapsedMs >= 3 * 60 * 1000
  }
  return true
}

export class LatexHistoryStore {
  private readonly dir: string
  private readonly blobsDir: string
  private readonly indexPath: string
  private entries: LatexHistoryEntry[]

  constructor(
    private readonly workspace: string,
    dshHome?: string,
  ) {
    const baseHome = dshHome || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
    const wsHash = crypto.createHash('sha1').update(path.resolve(workspace)).digest('hex').slice(0, 16)
    this.dir = path.join(baseHome, 'dsh-latex-workshop', 'history', wsHash)
    this.blobsDir = path.join(this.dir, 'blobs')
    this.indexPath = path.join(this.dir, 'index.json')
    this.entries = this.loadIndex()
  }

  record(
    filePath: string,
    content: string,
    source: HistorySource,
    label?: string,
    options?: RecordHistoryOptions,
  ): LatexHistoryEntry | null {
    const abs = path.resolve(filePath)
    const rel = path.relative(this.workspace, abs).split(path.sep).join('/')
    const hash = crypto.createHash('sha256').update(content, 'utf-8').digest('hex')
    const now = options?.now ?? Date.now()

    const prevForFile = this.entries.find(e => e.file === abs)
    const sameHash = Boolean(prevForFile && prevForFile.hash === hash)
    if (sameHash && source !== 'checkpoint') {
      return null
    }

    let added = 0
    let removed = 0
    let charDelta = 0
    if (prevForFile) {
      const prevContent = this.readBlob(prevForFile.hash) ?? ''
      const stats = countLineDelta(prevContent, content)
      added = stats.added
      removed = stats.removed
      charDelta = computeTextChangeMagnitude(prevContent, content)
    } else {
      added = content.length === 0 ? 0 : content.split(/\r?\n/).length
      charDelta = content.length
    }

    const elapsedMs = prevForFile ? Math.max(0, now - prevForFile.timestamp) : Number.POSITIVE_INFINITY
    if (
      !shouldRecordVersionSnapshot({
        source,
        autoSave: options?.autoSave,
        force: options?.force,
        hasPrevious: Boolean(prevForFile),
        sameHash,
        addedLines: added,
        removedLines: removed,
        charDelta,
        elapsedMs,
      })
    ) {
      return null
    }

    this.writeBlob(hash, content)
    const entry: LatexHistoryEntry = {
      id: `${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`,
      file: abs,
      relativePath: rel,
      timestamp: now,
      source,
      label: label?.trim() || undefined,
      hash,
      bytes: Buffer.byteLength(content, 'utf-8'),
      added,
      removed,
    }
    this.entries.unshift(entry)
    this.pruneAutoEntries()
    this.saveIndex()
    return entry
  }

  list(filePath?: string): LatexHistoryEntry[] {
    if (!filePath) return [...this.entries]
    const abs = path.resolve(filePath)
    return this.entries.filter(e => e.file === abs)
  }

  getEntry(id: string): LatexHistoryEntry | undefined {
    return this.entries.find(e => e.id === id)
  }

  readEntryContent(id: string): string | null {
    const entry = this.getEntry(id)
    if (!entry) return null
    return this.readBlob(entry.hash)
  }

  computeDiff(
    baseId: string,
    targetId: string | 'current',
    currentContentProvider: (filePath: string) => string,
  ): LatexHistoryDiff {
    const baseEntry = this.getEntry(baseId)
    if (!baseEntry) {
      throw new Error(`History snapshot "${baseId}" not found`)
    }
    const baseText = this.readBlob(baseEntry.hash) ?? ''
    let targetText: string
    let targetLabel: string
    let targetTimestamp: number
    let resolvedTargetId: string

    if (targetId === 'current') {
      targetText = currentContentProvider(baseEntry.file)
      targetLabel = '当前工作区'
      targetTimestamp = Date.now()
      resolvedTargetId = 'current'
    } else {
      const targetEntry = this.getEntry(targetId)
      if (!targetEntry) {
        throw new Error(`History snapshot "${targetId}" not found`)
      }
      targetText = this.readBlob(targetEntry.hash) ?? ''
      targetLabel = formatEntryLabel(targetEntry)
      targetTimestamp = targetEntry.timestamp
      resolvedTargetId = targetEntry.id
    }

    const lines = computeLineDiff(baseText, targetText)
    let added = 0
    let removed = 0
    for (const line of lines) {
      if (line.type === 'add') added++
      else if (line.type === 'del') removed++
    }

    return {
      file: baseEntry.file,
      relativePath: baseEntry.relativePath,
      baseId: baseEntry.id,
      baseLabel: formatEntryLabel(baseEntry),
      baseTimestamp: baseEntry.timestamp,
      targetId: resolvedTargetId,
      targetLabel,
      targetTimestamp,
      added,
      removed,
      lines,
    }
  }

  private pruneAutoEntries(): void {
    let autoCount = 0
    const kept: LatexHistoryEntry[] = []
    for (const entry of this.entries) {
      if (entry.source === 'checkpoint') {
        kept.push(entry)
      } else if (autoCount < MAX_AUTO_ENTRIES) {
        autoCount++
        kept.push(entry)
      }
    }
    this.entries = kept
  }

  private loadIndex(): LatexHistoryEntry[] {
    try {
      if (fs.existsSync(this.indexPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.indexPath, 'utf-8'))
        if (Array.isArray(parsed)) return parsed as LatexHistoryEntry[]
      }
    } catch {
      // Ignore corrupt index and start fresh.
    }
    return []
  }

  private saveIndex(): void {
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      const tmp = `${this.indexPath}.tmp-${process.pid}`
      fs.writeFileSync(tmp, JSON.stringify(this.entries, null, 2) + '\n', 'utf-8')
      fs.renameSync(tmp, this.indexPath)
    } catch {
      // Best-effort persistence.
    }
  }

  private writeBlob(hash: string, content: string): void {
    try {
      fs.mkdirSync(this.blobsDir, { recursive: true })
      const blobPath = path.join(this.blobsDir, `${hash}.txt`)
      if (!fs.existsSync(blobPath)) {
        fs.writeFileSync(blobPath, content, 'utf-8')
      }
    } catch {
      // Best-effort blob write.
    }
  }

  private readBlob(hash: string): string | null {
    try {
      const blobPath = path.join(this.blobsDir, `${hash}.txt`)
      if (fs.existsSync(blobPath)) {
        return fs.readFileSync(blobPath, 'utf-8')
      }
    } catch {
      // Ignore unreadable blob.
    }
    return null
  }
}

function formatEntryLabel(entry: LatexHistoryEntry): string {
  if (entry.label) return entry.label
  switch (entry.source) {
    case 'save': return '编辑器保存'
    case 'ai-change': return '外部/AI 修改'
    case 'build': return '编译快照'
    case 'checkpoint': return '手动里程碑'
    case 'restore-backup': return '恢复前自动备份'
  }
}

function countLineDelta(before: string, after: string): { added: number; removed: number } {
  const diff = computeLineDiff(before, after)
  let added = 0
  let removed = 0
  for (const line of diff) {
    if (line.type === 'add') added++
    else if (line.type === 'del') removed++
  }
  return { added, removed }
}

/**
 * Compute line-level diff between two texts using prefix/suffix trimming + exact LCS DP
 * (with graceful fallback to hunk grouping for huge files).
 */
export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split(/\r?\n/)
  const b = after === '' ? [] : after.split(/\r?\n/)

  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix++
  }

  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++
  }

  const out: DiffLine[] = []
  for (let i = 0; i < prefix; i++) {
    out.push({ type: 'equal', oldLine: i + 1, newLine: i + 1, text: a[i]! })
  }

  const midA = a.slice(prefix, a.length - suffix)
  const midB = b.slice(prefix, b.length - suffix)

  if (midA.length === 0) {
    for (let j = 0; j < midB.length; j++) {
      out.push({ type: 'add', newLine: prefix + j + 1, text: midB[j]! })
    }
  } else if (midB.length === 0) {
    for (let i = 0; i < midA.length; i++) {
      out.push({ type: 'del', oldLine: prefix + i + 1, text: midA[i]! })
    }
  } else if (midA.length + midB.length <= MAX_DIFF_LINES_FOR_EXACT_LCS && midA.length * midB.length <= 2_500_000) {
    const m = midA.length
    const n = midB.length
    const dp = new Uint32Array((m + 1) * (n + 1))
    const stride = n + 1
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midA[i] === midB[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)]! + 1
        } else {
          const down = dp[(i + 1) * stride + j]!
          const right = dp[i * stride + (j + 1)]!
          dp[i * stride + j] = down >= right ? down : right
        }
      }
    }
    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        out.push({ type: 'equal', oldLine: prefix + i + 1, newLine: prefix + j + 1, text: midA[i]! })
        i++
        j++
      } else if (dp[(i + 1) * stride + j]! >= dp[i * stride + (j + 1)]!) {
        out.push({ type: 'del', oldLine: prefix + i + 1, text: midA[i]! })
        i++
      } else {
        out.push({ type: 'add', newLine: prefix + j + 1, text: midB[j]! })
        j++
      }
    }
    while (i < m) {
      out.push({ type: 'del', oldLine: prefix + i + 1, text: midA[i]! })
      i++
    }
    while (j < n) {
      out.push({ type: 'add', newLine: prefix + j + 1, text: midB[j]! })
      j++
    }
  } else {
    for (let i = 0; i < midA.length; i++) {
      out.push({ type: 'del', oldLine: prefix + i + 1, text: midA[i]! })
    }
    for (let j = 0; j < midB.length; j++) {
      out.push({ type: 'add', newLine: prefix + j + 1, text: midB[j]! })
    }
  }

  const tailOldStart = a.length - suffix
  const tailNewStart = b.length - suffix
  for (let k = 0; k < suffix; k++) {
    out.push({
      type: 'equal',
      oldLine: tailOldStart + k + 1,
      newLine: tailNewStart + k + 1,
      text: a[tailOldStart + k]!,
    })
  }
  return out
}
