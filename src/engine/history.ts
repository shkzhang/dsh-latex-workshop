/**
 * Standalone LaTeX file history & line-level diff engine.
 * Stores content-addressed snapshots under `$DSH_HOME/dsh-latex-workshop/history/<workspace-hash>/`
 * so the user's paper repository stays completely clean (zero untracked clutter).
 */
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import type {
  DiffLine,
  HistoryChangedFile,
  HistoryFileSnapshot,
  HistorySource,
  LatexHistoryDiff,
  LatexHistoryEntry,
  LatexHistoryPruneResult,
  LatexHistoryStorageStats,
} from '../shared/types.js'

export const DEFAULT_MAX_AUTO_ENTRIES = 200
export const DEFAULT_MAX_DISK_BYTES = 50 * 1024 * 1024 // 50 MiB per workspace (includes deduplicated paper figures)
export const MAX_BINARY_ASSET_BYTES = 10 * 1024 * 1024 // 10 MiB max per individual binary figure/PDF
export const DEFAULT_RETENTION_DAYS = 30
export const DEFAULT_AI_COALESCE_MS = 10_000
const MAX_DIFF_LINES_FOR_EXACT_LCS = 1600
const DAY_MS = 24 * 60 * 60 * 1000

export interface ProjectSnapshotFileInput {
  absPath: string
  relativePath: string
  binary: boolean
  text?: string
  buffer?: Buffer
}

export interface HistoryStoreOptions {
  maxAutoEntries?: number
  maxDiskBytes?: number
  retentionDays?: number
  aiCoalesceMs?: number
}

export interface PruneHistoryOptions {
  keepLatestAuto?: number
  maxAgeDays?: number
  now?: number
}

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
  structuralChange?: boolean
  addedLines: number
  removedLines: number
  charDelta: number
  elapsedMs: number
}

const STRUCTURAL_MARKER_RE = /\\(?:part|chapter|section|subsection|subsubsection|paragraph)\*?\{[^}\n]{1,120}\}|\\(?:begin|end)\{(?:figure|table|equation|align|gather|theorem|lemma|proposition|corollary|proof|algorithm|abstract)\*?\}|\\bibliography\{[^}\n]+\}/g

/**
 * Detects whether an edit added, removed, or renamed a structural LaTeX landmark
 * (section headings, key math/float/theorem environments, or bibliography) so
 * history checkpoints align cleanly with real paper milestones.
 */
export function hasStructuralLatexChange(before: string, after: string): boolean {
  const prevMarks = before.match(STRUCTURAL_MARKER_RE) ?? []
  const nextMarks = after.match(STRUCTURAL_MARKER_RE) ?? []
  if (prevMarks.length !== nextMarks.length) return true
  for (let i = 0; i < prevMarks.length; i++) {
    if (prevMarks[i] !== nextMarks[i]) return true
  }
  return false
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
    input.source === 'ai-change' ||
    input.structuralChange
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
  private readonly maxAutoEntries: number
  private readonly maxDiskBytes: number
  private readonly retentionDays: number
  private readonly aiCoalesceMs: number
  private entries: LatexHistoryEntry[]

  constructor(
    private readonly workspace: string,
    dshHome?: string,
    options?: HistoryStoreOptions,
  ) {
    const baseHome = dshHome || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
    const wsHash = crypto.createHash('sha1').update(path.resolve(workspace)).digest('hex').slice(0, 16)
    this.dir = path.join(baseHome, 'dsh-latex-workshop', 'history', wsHash)
    this.blobsDir = path.join(this.dir, 'blobs')
    this.indexPath = path.join(this.dir, 'index.json')
    this.maxAutoEntries = Math.max(1, Math.floor(options?.maxAutoEntries ?? DEFAULT_MAX_AUTO_ENTRIES))
    this.maxDiskBytes = Math.max(1024, Math.floor(options?.maxDiskBytes ?? DEFAULT_MAX_DISK_BYTES))
    this.retentionDays = Math.max(1, Math.floor(options?.retentionDays ?? DEFAULT_RETENTION_DAYS))
    this.aiCoalesceMs = Math.max(0, Math.floor(options?.aiCoalesceMs ?? DEFAULT_AI_COALESCE_MS))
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

    const prevIdx = this.entries.findIndex(e => e.file === abs)
    const prevForFile = prevIdx >= 0 ? this.entries[prevIdx] : undefined
    const sameHash = Boolean(prevForFile && prevForFile.hash === hash)
    if (sameHash && source !== 'checkpoint') {
      return null
    }

    // Burst coalescing for rapid external/AI edits: if the latest entry for this file
    // was also an unlabeled `ai-change` within `aiCoalesceMs`, update it in place so
    // external scripts/formatters never flood history or disk space.
    if (
      source === 'ai-change' &&
      !options?.force &&
      !label &&
      prevForFile &&
      prevForFile.source === 'ai-change' &&
      !prevForFile.label &&
      now - prevForFile.timestamp >= 0 &&
      now - prevForFile.timestamp < this.aiCoalesceMs
    ) {
      const priorIdx = this.entries.findIndex((e, idx) => idx > prevIdx && e.file === abs)
      const priorEntry = priorIdx >= 0 ? this.entries[priorIdx] : undefined
      let added = 0
      let removed = 0
      if (priorEntry) {
        const priorContent = this.readBlob(priorEntry.hash) ?? ''
        const stats = countLineDelta(priorContent, content)
        added = stats.added
        removed = stats.removed
      } else {
        added = content.length === 0 ? 0 : content.split(/\r?\n/).length
      }

      this.writeBlob(hash, content)
      const updated: LatexHistoryEntry = {
        ...prevForFile,
        timestamp: now,
        hash,
        bytes: Buffer.byteLength(content, 'utf-8'),
        added,
        removed,
      }
      this.entries.splice(prevIdx, 1)
      this.entries.unshift(updated)
      this.enforceLimits(now, updated.id)
      this.saveIndex()
      return updated
    }

    let added = 0
    let removed = 0
    let charDelta = 0
    let structuralChange = false
    if (prevForFile) {
      const prevContent = this.readBlob(prevForFile.hash) ?? ''
      const stats = countLineDelta(prevContent, content)
      added = stats.added
      removed = stats.removed
      charDelta = computeTextChangeMagnitude(prevContent, content)
      structuralChange = hasStructuralLatexChange(prevContent, content)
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
        structuralChange,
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
    this.enforceLimits(now, entry.id)
    this.saveIndex()
    return entry
  }

  /**
   * Records a whole-paper (project-level) snapshot capturing all source files and binary
   * figures/images under `paperDir` with SHA-256 content-addressed deduplication.
   */
  recordProjectSnapshot(input: {
    paperDir: string
    primaryFile: string
    source: HistorySource
    label?: string
    files: ProjectSnapshotFileInput[]
    options?: RecordHistoryOptions
  }): LatexHistoryEntry | null {
    const now = input.options?.now ?? Date.now()
    const absPaperDir = path.resolve(input.paperDir)
    const primaryAbs = path.resolve(input.primaryFile)
    const primaryRel = path.relative(absPaperDir, primaryAbs).split(path.sep).join('/')

    const manifest: Record<string, HistoryFileSnapshot> = {}
    const pendingTextWrites = new Map<string, string>()
    const pendingBinWrites = new Map<string, Buffer>()
    let primaryHash = ''
    let primaryBytes = 0
    let totalBytes = 0

    for (const item of input.files) {
      const rel = item.relativePath.split(path.sep).join('/')
      if (!rel) continue
      if (item.binary) {
        const buf = item.buffer
        if (!buf || buf.length > MAX_BINARY_ASSET_BYTES) continue
        const hash = crypto.createHash('sha256').update(buf).digest('hex')
        manifest[rel] = { hash, bytes: buf.length, binary: true }
        pendingBinWrites.set(hash, buf)
        totalBytes += buf.length
        if (rel === primaryRel) {
          primaryHash = hash
          primaryBytes = buf.length
        }
      } else {
        const text = item.text ?? ''
        const hash = crypto.createHash('sha256').update(text, 'utf-8').digest('hex')
        const bytes = Buffer.byteLength(text, 'utf-8')
        manifest[rel] = { hash, bytes, binary: false }
        pendingTextWrites.set(hash, text)
        totalBytes += bytes
        if (rel === primaryRel) {
          primaryHash = hash
          primaryBytes = bytes
        }
      }
    }

    const sortedKeys = Object.keys(manifest).sort()
    const manifestDigest = crypto
      .createHash('sha256')
      .update(sortedKeys.map(k => `${k}:${manifest[k]!.hash}`).join('\n'), 'utf-8')
      .digest('hex')

    const prevProject = this.entries.find(e => e.scope === 'project' && (!e.paperDir || path.resolve(e.paperDir) === absPaperDir))
    const prevManifest = prevProject?.files ?? {}
    const sameProject = Boolean(
      prevProject &&
      Object.keys(prevManifest).length === sortedKeys.length &&
      sortedKeys.every(k => prevManifest[k]?.hash === manifest[k]?.hash),
    )

    if (sameProject && input.source !== 'checkpoint') {
      return null
    }

    // Compute per-file deltas against previous project snapshot.
    // For the initial whole-paper baseline (!prevProject), keep changedFiles empty and +0/-0
    // rather than marking every existing paper file as "added".
    const changedFiles: HistoryChangedFile[] = []
    let totalAdded = 0
    let totalRemoved = 0
    let maxCharDelta = 0
    let structuralChange = false
    let binaryAssetChanged = false

    if (prevProject) {
      const allKeys = new Set([...Object.keys(prevManifest), ...sortedKeys])
      for (const rel of Array.from(allKeys).sort()) {
        const prevMeta = prevManifest[rel]
        const nextMeta = manifest[rel]
        if (!prevMeta && nextMeta) {
          if (nextMeta.binary) {
            binaryAssetChanged = true
            changedFiles.push({ relativePath: rel, status: 'added', binary: true })
          } else {
            const text = pendingTextWrites.get(nextMeta.hash) ?? ''
            const lines = text.length === 0 ? 0 : text.split(/\r?\n/).length
            totalAdded += lines
            maxCharDelta = Math.max(maxCharDelta, text.length)
            if (rel.endsWith('.tex')) structuralChange = true
            changedFiles.push({ relativePath: rel, status: 'added', binary: false, added: lines, removed: 0 })
          }
        } else if (prevMeta && !nextMeta) {
          if (prevMeta.binary) {
            binaryAssetChanged = true
            changedFiles.push({ relativePath: rel, status: 'deleted', binary: true })
          } else {
            const prevText = this.readBlob(prevMeta.hash) ?? ''
            const lines = prevText.length === 0 ? 0 : prevText.split(/\r?\n/).length
            totalRemoved += lines
            maxCharDelta = Math.max(maxCharDelta, prevText.length)
            if (rel.endsWith('.tex')) structuralChange = true
            changedFiles.push({ relativePath: rel, status: 'deleted', binary: false, added: 0, removed: lines })
          }
        } else if (prevMeta && nextMeta && prevMeta.hash !== nextMeta.hash) {
          if (nextMeta.binary || prevMeta.binary) {
            binaryAssetChanged = true
            changedFiles.push({ relativePath: rel, status: 'modified', binary: true })
          } else {
            const prevText = this.readBlob(prevMeta.hash) ?? ''
            const nextText = pendingTextWrites.get(nextMeta.hash) ?? ''
            const stats = countLineDelta(prevText, nextText)
            const charDelta = computeTextChangeMagnitude(prevText, nextText)
            totalAdded += stats.added
            totalRemoved += stats.removed
            maxCharDelta = Math.max(maxCharDelta, charDelta)
            if (hasStructuralLatexChange(prevText, nextText)) structuralChange = true
            changedFiles.push({
              relativePath: rel,
              status: 'modified',
              binary: false,
              added: stats.added,
              removed: stats.removed,
            })
          }
        }
      }
    }

    const elapsedMs = prevProject ? Math.max(0, now - prevProject.timestamp) : Number.POSITIVE_INFINITY
    if (
      !shouldRecordVersionSnapshot({
        source: input.source,
        autoSave: input.options?.autoSave,
        force: input.options?.force || binaryAssetChanged,
        hasPrevious: Boolean(prevProject),
        sameHash: sameProject,
        structuralChange,
        addedLines: totalAdded,
        removedLines: totalRemoved,
        charDelta: maxCharDelta,
        elapsedMs,
      })
    ) {
      return null
    }

    // Persist deduplicated blobs
    for (const [hash, text] of pendingTextWrites) {
      this.writeBlob(hash, text)
    }
    for (const [hash, buf] of pendingBinWrites) {
      this.writeBinaryBlob(hash, buf)
    }

    const chosenRel = manifest[primaryRel]
      ? primaryRel
      : (changedFiles[0]?.relativePath ?? sortedKeys[0] ?? primaryRel)
    const chosenMeta = manifest[chosenRel]

    const entry: LatexHistoryEntry = {
      id: `${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`,
      file: path.resolve(absPaperDir, chosenRel),
      relativePath: chosenRel,
      timestamp: now,
      source: input.source,
      label: input.label?.trim() || undefined,
      hash: primaryHash || chosenMeta?.hash || manifestDigest,
      bytes: primaryBytes || chosenMeta?.bytes || totalBytes,
      added: totalAdded,
      removed: totalRemoved,
      scope: 'project',
      paperDir: absPaperDir,
      files: manifest,
      changedFiles,
    }
    this.entries.unshift(entry)
    this.enforceLimits(now, entry.id)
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

  labelEntry(id: string, label: string): LatexHistoryEntry {
    const idx = this.entries.findIndex(e => e.id === id)
    if (idx < 0) {
      throw new Error(`History snapshot "${id}" not found`)
    }
    const trimmed = label.trim()
    const current = this.entries[idx]!
    const updated: LatexHistoryEntry = {
      ...current,
      label: trimmed || undefined,
    }
    this.entries[idx] = updated
    this.saveIndex()
    return updated
  }

  readEntryContent(id: string): string | null {
    const entry = this.getEntry(id)
    if (!entry) return null
    return this.readBlob(entry.hash)
  }

  readEntryFile(
    id: string,
    relativePath?: string,
  ): { text?: string; binary?: Buffer; isBinary: boolean; relativePath: string; hash: string } | null {
    const entry = this.getEntry(id)
    if (!entry) return null
    if (entry.scope === 'project' && entry.files) {
      const rel = relativePath
        ? relativePath.split(path.sep).join('/')
        : entry.relativePath
      const meta = entry.files[rel]
      if (!meta) return null
      if (meta.binary) {
        const buf = this.readBinaryBlob(meta.hash)
        if (!buf) return null
        return { binary: buf, isBinary: true, relativePath: rel, hash: meta.hash }
      }
      const text = this.readBlob(meta.hash)
      if (text === null) return null
      return { text, isBinary: false, relativePath: rel, hash: meta.hash }
    }
    const text = this.readBlob(entry.hash)
    if (text === null) return null
    return { text, isBinary: false, relativePath: entry.relativePath, hash: entry.hash }
  }

  readBinaryBlob(hash: string): Buffer | null {
    if (!/^[a-f0-9]{64}$/i.test(hash)) return null
    try {
      const binPath = path.join(this.blobsDir, `${hash}.bin`)
      if (fs.existsSync(binPath)) {
        return fs.readFileSync(binPath)
      }
    } catch {
      // Ignore unreadable binary blob.
    }
    return null
  }

  computeDiff(
    baseId: string,
    targetId: string | 'current',
    currentContentProvider: (filePath: string) => string,
    options?: {
      relativePath?: string
      currentBinaryProvider?: (filePath: string) => Buffer | null
      currentProjectFilesProvider?: (paperDir: string) => ProjectSnapshotFileInput[]
    },
  ): LatexHistoryDiff {
    const baseEntry = this.getEntry(baseId)
    if (!baseEntry) {
      throw new Error(`History snapshot "${baseId}" not found`)
    }
    const targetEntry = targetId === 'current' ? null : this.getEntry(targetId)
    if (targetId !== 'current' && !targetEntry) {
      throw new Error(`History snapshot "${targetId}" not found`)
    }

    const baseDir = baseEntry.paperDir
      ? path.resolve(baseEntry.paperDir)
      : path.resolve(this.workspace)

    // Compute live project-wide changed files between baseEntry and target (another snapshot or live workspace)
    let compareChangedFiles: HistoryChangedFile[] | undefined
    let compareAllFiles: string[] | undefined
    if (baseEntry.scope === 'project' && baseEntry.files) {
      const baseMap = baseEntry.files
      if (targetEntry?.scope === 'project' && targetEntry.files) {
        const targetMap = targetEntry.files
        const union = Array.from(new Set([...Object.keys(baseMap), ...Object.keys(targetMap)])).sort()
        const changes: HistoryChangedFile[] = []
        for (const rel of union) {
          const bMeta = baseMap[rel]
          const tMeta = targetMap[rel]
          if (!bMeta && tMeta) {
            if (tMeta.binary) {
              changes.push({ relativePath: rel, status: 'added', binary: true })
            } else {
              const txt = this.readBlob(tMeta.hash) ?? ''
              const lines = txt.length === 0 ? 0 : txt.split(/\r?\n/).length
              changes.push({ relativePath: rel, status: 'added', binary: false, added: lines, removed: 0 })
            }
          } else if (bMeta && !tMeta) {
            if (bMeta.binary) {
              changes.push({ relativePath: rel, status: 'deleted', binary: true })
            } else {
              const txt = this.readBlob(bMeta.hash) ?? ''
              const lines = txt.length === 0 ? 0 : txt.split(/\r?\n/).length
              changes.push({ relativePath: rel, status: 'deleted', binary: false, added: 0, removed: lines })
            }
          } else if (bMeta && tMeta && bMeta.hash !== tMeta.hash) {
            if (bMeta.binary || tMeta.binary) {
              changes.push({ relativePath: rel, status: 'modified', binary: true })
            } else {
              const bTxt = this.readBlob(bMeta.hash) ?? ''
              const tTxt = this.readBlob(tMeta.hash) ?? ''
              const stats = countLineDelta(bTxt, tTxt)
              changes.push({
                relativePath: rel,
                status: 'modified',
                binary: false,
                added: stats.added,
                removed: stats.removed,
              })
            }
          }
        }
        compareChangedFiles = changes
        compareAllFiles = union
      } else if (targetId === 'current' && options?.currentProjectFilesProvider) {
        const liveFiles = options.currentProjectFilesProvider(baseDir)
        const liveMap = new Map<string, { hash: string; binary: boolean; text?: string }>()
        for (const item of liveFiles) {
          const rel = item.relativePath.split(path.sep).join('/')
          if (!rel) continue
          if (item.binary) {
            const buf = item.buffer
            if (!buf || buf.length > MAX_BINARY_ASSET_BYTES) continue
            const hash = crypto.createHash('sha256').update(buf).digest('hex')
            liveMap.set(rel, { hash, binary: true })
          } else {
            const text = item.text ?? ''
            const hash = crypto.createHash('sha256').update(text, 'utf-8').digest('hex')
            liveMap.set(rel, { hash, binary: false, text })
          }
        }
        const union = Array.from(new Set([...Object.keys(baseMap), ...liveMap.keys()])).sort()
        const changes: HistoryChangedFile[] = []
        for (const rel of union) {
          const bMeta = baseMap[rel]
          const lMeta = liveMap.get(rel)
          if (!bMeta && lMeta) {
            if (lMeta.binary) {
              changes.push({ relativePath: rel, status: 'added', binary: true })
            } else {
              const txt = lMeta.text ?? ''
              const lines = txt.length === 0 ? 0 : txt.split(/\r?\n/).length
              changes.push({ relativePath: rel, status: 'added', binary: false, added: lines, removed: 0 })
            }
          } else if (bMeta && !lMeta) {
            if (bMeta.binary) {
              changes.push({ relativePath: rel, status: 'deleted', binary: true })
            } else {
              const txt = this.readBlob(bMeta.hash) ?? ''
              const lines = txt.length === 0 ? 0 : txt.split(/\r?\n/).length
              changes.push({ relativePath: rel, status: 'deleted', binary: false, added: 0, removed: lines })
            }
          } else if (bMeta && lMeta && bMeta.hash !== lMeta.hash) {
            if (bMeta.binary || lMeta.binary) {
              changes.push({ relativePath: rel, status: 'modified', binary: true })
            } else {
              const bTxt = this.readBlob(bMeta.hash) ?? ''
              const lTxt = lMeta.text ?? ''
              const stats = countLineDelta(bTxt, lTxt)
              changes.push({
                relativePath: rel,
                status: 'modified',
                binary: false,
                added: stats.added,
                removed: stats.removed,
              })
            }
          }
        }
        compareChangedFiles = changes
        compareAllFiles = union
      }
    }

    const requestedRel = options?.relativePath?.trim()
      ? options.relativePath.split(path.sep).join('/')
      : baseEntry.relativePath

    const targetFilePath = baseEntry.scope === 'project'
      ? path.resolve(baseDir, requestedRel)
      : baseEntry.file

    const baseFileMeta = baseEntry.scope === 'project' && baseEntry.files
      ? baseEntry.files[requestedRel]
      : { hash: baseEntry.hash, bytes: baseEntry.bytes, binary: false }

    const targetFileMeta = targetEntry
      ? (targetEntry.scope === 'project' && targetEntry.files
        ? targetEntry.files[requestedRel]
        : (targetEntry.relativePath === requestedRel
          ? { hash: targetEntry.hash, bytes: targetEntry.bytes, binary: false }
          : undefined))
      : undefined

    const targetLabel = targetEntry ? formatEntryLabel(targetEntry) : '当前工作区'
    const targetTimestamp = targetEntry ? targetEntry.timestamp : Date.now()
    const resolvedTargetId = targetEntry ? targetEntry.id : 'current'

    const isBinary = Boolean(baseFileMeta?.binary || targetFileMeta?.binary || isBinaryAssetExt(requestedRel))

    if (isBinary) {
      let currentHash: string | undefined
      let currentBytes: number | undefined
      if (targetId === 'current') {
        const curBuf = options?.currentBinaryProvider
          ? options.currentBinaryProvider(targetFilePath)
          : (fs.existsSync(targetFilePath) ? fs.readFileSync(targetFilePath) : null)
        if (curBuf) {
          currentHash = crypto.createHash('sha256').update(curBuf).digest('hex')
          currentBytes = curBuf.length
        }
      }
      return {
        file: targetFilePath,
        relativePath: requestedRel,
        baseId: baseEntry.id,
        baseLabel: formatEntryLabel(baseEntry),
        baseTimestamp: baseEntry.timestamp,
        targetId: resolvedTargetId,
        targetLabel,
        targetTimestamp,
        added: 0,
        removed: 0,
        lines: [],
        isBinary: true,
        baseHash: baseFileMeta?.hash,
        baseBytes: baseFileMeta?.bytes,
        targetHash: targetEntry ? targetFileMeta?.hash : currentHash,
        targetBytes: targetEntry ? targetFileMeta?.bytes : currentBytes,
        targetIsCurrent: targetId === 'current',
        compareChangedFiles,
        compareAllFiles,
      }
    }

    const baseText = baseFileMeta ? (this.readBlob(baseFileMeta.hash) ?? '') : ''
    const targetText = targetEntry
      ? (targetFileMeta ? (this.readBlob(targetFileMeta.hash) ?? '') : '')
      : currentContentProvider(targetFilePath)

    const lines = computeLineDiff(baseText, targetText)
    let added = 0
    let removed = 0
    for (const line of lines) {
      if (line.type === 'add') added++
      else if (line.type === 'del') removed++
    }

    return {
      file: targetFilePath,
      relativePath: requestedRel,
      baseId: baseEntry.id,
      baseLabel: formatEntryLabel(baseEntry),
      baseTimestamp: baseEntry.timestamp,
      targetId: resolvedTargetId,
      targetLabel,
      targetTimestamp,
      added,
      removed,
      lines,
      compareChangedFiles,
      compareAllFiles,
    }
  }

  getStorageStats(): LatexHistoryStorageStats {
    let autoEntries = 0
    let checkpointEntries = 0
    const uniqueLogical = new Map<string, number>()
    for (const entry of this.entries) {
      if (entry.source === 'checkpoint' || Boolean(entry.label)) checkpointEntries++
      else autoEntries++
      if (entry.files) {
        for (const meta of Object.values(entry.files)) {
          if (!uniqueLogical.has(meta.hash)) {
            uniqueLogical.set(meta.hash, meta.bytes)
          }
        }
      } else if (!uniqueLogical.has(entry.hash)) {
        uniqueLogical.set(entry.hash, entry.bytes)
      }
    }
    let logicalBytes = 0
    for (const b of uniqueLogical.values()) logicalBytes += b

    let blobCount = 0
    let diskBytes = 0
    try {
      if (fs.existsSync(this.indexPath)) {
        diskBytes += fs.statSync(this.indexPath).size
      }
    } catch { /* ignore */ }
    try {
      if (fs.existsSync(this.blobsDir)) {
        for (const name of fs.readdirSync(this.blobsDir)) {
          if (!isBlobFileName(name)) continue
          try {
            const st = fs.statSync(path.join(this.blobsDir, name))
            if (st.isFile()) {
              blobCount++
              diskBytes += st.size
            }
          } catch { /* ignore */ }
        }
      }
    } catch { /* ignore */ }

    return {
      totalEntries: this.entries.length,
      autoEntries,
      checkpointEntries,
      blobCount,
      diskBytes,
      logicalBytes,
      maxDiskBytes: this.maxDiskBytes,
      maxAutoEntries: this.maxAutoEntries,
      retentionDays: this.retentionDays,
    }
  }

  prune(options: PruneHistoryOptions = {}): LatexHistoryPruneResult {
    const now = options.now ?? Date.now()
    const beforeCount = this.entries.length
    const beforeStats = this.getStorageStats()
    const keepLatestAuto = options.keepLatestAuto !== undefined
      ? Math.max(0, Math.floor(options.keepLatestAuto))
      : 0
    const maxAgeMs = options.maxAgeDays !== undefined
      ? Math.max(0, options.maxAgeDays) * DAY_MS
      : null

    let keptAuto = 0
    const kept: LatexHistoryEntry[] = []
    for (const entry of this.entries) {
      if (entry.source === 'checkpoint' || Boolean(entry.label)) {
        kept.push(entry)
        continue
      }
      if (maxAgeMs !== null) {
        if (now - entry.timestamp <= maxAgeMs) {
          kept.push(entry)
        }
      } else if (keptAuto < keepLatestAuto) {
        keptAuto++
        kept.push(entry)
      }
    }

    this.entries = kept
    const gc = this.gcOrphanBlobs()
    this.saveIndex()
    const afterStats = this.getStorageStats()
    return {
      removedEntries: Math.max(0, beforeCount - this.entries.length),
      removedBlobs: gc.removedBlobs,
      freedBytes: Math.max(gc.freedBytes, beforeStats.diskBytes - afterStats.diskBytes),
      stats: afterStats,
    }
  }

  private enforceLimits(now: number, protectedEntryId?: string): void {
    const cutoff = now - this.retentionDays * DAY_MS
    let autoCount = 0
    const kept: LatexHistoryEntry[] = []

    // 1. Retention age + entry count cap (manual checkpoints, labeled versions & just-recorded entry are protected)
    for (const entry of this.entries) {
      const isProtectedLabel = entry.source === 'checkpoint' || Boolean(entry.label)
      if (isProtectedLabel || entry.id === protectedEntryId) {
        kept.push(entry)
        if (!isProtectedLabel) autoCount++
        continue
      }
      if (entry.timestamp < cutoff) {
        continue
      }
      if (autoCount < this.maxAutoEntries) {
        autoCount++
        kept.push(entry)
      }
    }

    // 2. Hard disk byte budget: evict oldest automatic entries until referenced blob disk usage fits maxDiskBytes
    const hashRefCounts = new Map<string, number>()
    const hashDiskSizes = new Map<string, number>()
    let totalBlobDiskBytes = 0
    const getEntryHashes = (e: LatexHistoryEntry): string[] => {
      if (!e.files) return [e.hash]
      const set = new Set<string>([e.hash])
      for (const meta of Object.values(e.files)) set.add(meta.hash)
      return Array.from(set)
    }
    for (const entry of kept) {
      for (const h of getEntryHashes(entry)) {
        const prevCount = hashRefCounts.get(h) ?? 0
        hashRefCounts.set(h, prevCount + 1)
        if (prevCount === 0) {
          const size = this.getBlobDiskSize(h)
          hashDiskSizes.set(h, size)
          totalBlobDiskBytes += size
        }
      }
    }

    if (totalBlobDiskBytes > this.maxDiskBytes) {
      for (let i = kept.length - 1; i >= 0 && totalBlobDiskBytes > this.maxDiskBytes; i--) {
        const candidate = kept[i]!
        if (candidate.source === 'checkpoint' || Boolean(candidate.label) || candidate.id === protectedEntryId) continue
        kept.splice(i, 1)
        for (const h of getEntryHashes(candidate)) {
          const nextCount = (hashRefCounts.get(h) ?? 1) - 1
          if (nextCount <= 0) {
            hashRefCounts.delete(h)
            totalBlobDiskBytes -= hashDiskSizes.get(h) ?? 0
          } else {
            hashRefCounts.set(h, nextCount)
          }
        }
      }
    }

    this.entries = kept
    // 3. Garbage-collect any unreferenced blobs immediately so disk usage stays bounded
    this.gcOrphanBlobs()
  }

  gcOrphanBlobs(): { removedBlobs: number; freedBytes: number } {
    let removedBlobs = 0
    let freedBytes = 0
    if (!fs.existsSync(this.blobsDir)) return { removedBlobs, freedBytes }
    const referenced = new Set<string>()
    for (const e of this.entries) {
      referenced.add(e.hash)
      if (e.files) {
        for (const meta of Object.values(e.files)) {
          referenced.add(meta.hash)
        }
      }
    }
    let files: string[]
    try {
      files = fs.readdirSync(this.blobsDir)
    } catch {
      return { removedBlobs, freedBytes }
    }
    const gzHashes = new Set<string>()
    for (const name of files) {
      if (name.endsWith('.txt.gz')) {
        gzHashes.add(name.slice(0, -'.txt.gz'.length))
      }
    }
    for (const name of files) {
      const fullPath = path.join(this.blobsDir, name)
      if (name.includes('.tmp-')) {
        try {
          const st = fs.statSync(fullPath)
          if (Date.now() - st.mtimeMs > 60_000) {
            fs.unlinkSync(fullPath)
            freedBytes += st.size
          }
        } catch { /* ignore */ }
        continue
      }
      const hash = extractBlobHash(name)
      if (!hash) continue
      const isRedundantLegacyTxt = name.endsWith('.txt') && gzHashes.has(hash)
      if (!referenced.has(hash) || isRedundantLegacyTxt) {
        try {
          const st = fs.statSync(fullPath)
          fs.unlinkSync(fullPath)
          removedBlobs++
          freedBytes += st.size
        } catch { /* ignore */ }
      }
    }
    return { removedBlobs, freedBytes }
  }

  private getBlobDiskSize(hash: string): number {
    try {
      const gzPath = path.join(this.blobsDir, `${hash}.txt.gz`)
      if (fs.existsSync(gzPath)) return fs.statSync(gzPath).size
      const binPath = path.join(this.blobsDir, `${hash}.bin`)
      if (fs.existsSync(binPath)) return fs.statSync(binPath).size
      const txtPath = path.join(this.blobsDir, `${hash}.txt`)
      if (fs.existsSync(txtPath)) return fs.statSync(txtPath).size
    } catch { /* ignore */ }
    return 0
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
      const gzPath = path.join(this.blobsDir, `${hash}.txt.gz`)
      if (!fs.existsSync(gzPath)) {
        const compressed = zlib.gzipSync(Buffer.from(content, 'utf-8'), { level: 6 })
        const tmp = `${gzPath}.tmp-${process.pid}-${crypto.randomBytes(2).toString('hex')}`
        fs.writeFileSync(tmp, compressed)
        fs.renameSync(tmp, gzPath)
      }
      // Clean up legacy uncompressed copy if present for the same hash
      const legacyPath = path.join(this.blobsDir, `${hash}.txt`)
      if (fs.existsSync(legacyPath)) {
        try { fs.unlinkSync(legacyPath) } catch { /* ignore */ }
      }
    } catch {
      // Best-effort blob write.
    }
  }

  private writeBinaryBlob(hash: string, content: Buffer): void {
    try {
      fs.mkdirSync(this.blobsDir, { recursive: true })
      const binPath = path.join(this.blobsDir, `${hash}.bin`)
      if (!fs.existsSync(binPath)) {
        const tmp = `${binPath}.tmp-${process.pid}-${crypto.randomBytes(2).toString('hex')}`
        fs.writeFileSync(tmp, content)
        fs.renameSync(tmp, binPath)
      }
    } catch {
      // Best-effort binary blob write.
    }
  }

  private readBlob(hash: string): string | null {
    try {
      const gzPath = path.join(this.blobsDir, `${hash}.txt.gz`)
      if (fs.existsSync(gzPath)) {
        return zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf-8')
      }
      const txtPath = path.join(this.blobsDir, `${hash}.txt`)
      if (fs.existsSync(txtPath)) {
        return fs.readFileSync(txtPath, 'utf-8')
      }
    } catch {
      // Ignore unreadable blob.
    }
    return null
  }
}

function isBinaryAssetExt(relPath: string): boolean {
  return /\.(?:png|jpe?g|gif|webp|bmp|tiff?|pdf|eps)$/i.test(relPath)
}

function isBlobFileName(name: string): boolean {
  return /^[a-f0-9]{64}\.(?:txt(?:\.gz)?|bin)$/i.test(name)
}

function extractBlobHash(name: string): string | null {
  const m = /^([a-f0-9]{64})\.(?:txt(?:\.gz)?|bin)$/i.exec(name)
  return m ? m[1]! : null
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
