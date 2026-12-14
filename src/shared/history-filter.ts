import type { HistoryChangedFile, LatexHistoryEntry } from './types.js'

export interface HistoryFileRevisionMatch {
  reason: 'changed' | 'baseline' | 'checkpoint' | 'legacy'
  change?: HistoryChangedFile
}

export interface HistoryFilterFileOption {
  relativePath: string
  name: string
  revisionCount: number
  binary: boolean
}

const byFilterPath = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function normalizeHistoryRelPath(rel: string): string {
  return rel
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '')
}

function samePaperDir(a?: string, b?: string): boolean {
  if (!a || !b) return true
  return a.replace(/[\\/]+$/, '') === b.replace(/[\\/]+$/, '')
}

export function findImmediateOlderProjectEntry(
  entryIndex: number,
  allEntries: LatexHistoryEntry[],
): LatexHistoryEntry | null {
  const cur = allEntries[entryIndex]
  if (!cur || cur.scope !== 'project') return null
  for (let i = entryIndex + 1; i < allEntries.length; i++) {
    const cand = allEntries[i]!
    if (cand.scope === 'project' && samePaperDir(cur.paperDir, cand.paperDir)) {
      return cand
    }
  }
  return null
}

export function isInitialProjectBaseline(
  entry: LatexHistoryEntry,
  allEntries: LatexHistoryEntry[],
): boolean {
  if (entry.scope !== 'project') return false
  const idx = allEntries.findIndex(e => e.id === entry.id)
  if (idx < 0) return false
  if (findImmediateOlderProjectEntry(idx, allEntries)) return false
  const totalFiles = entry.files ? Object.keys(entry.files).length : 0
  const changed = entry.changedFiles ?? []
  if (changed.length === 0) return true
  // Recognize legacy persisted baseline snapshots created before baseline semantics were fixed.
  return totalFiles > 0 && changed.length === totalFiles && changed.every(c => c.status === 'added')
}

/**
 * Determines whether a history snapshot (whole-paper or legacy single-file) is relevant
 * when filtering version history to a single relative file path.
 */
export function getFileRevisionMatch(
  entry: LatexHistoryEntry,
  allEntries: LatexHistoryEntry[],
  fileRel: string,
): HistoryFileRevisionMatch | null {
  const targetRel = normalizeHistoryRelPath(fileRel)
  if (!targetRel) return null

  if (entry.scope !== 'project') {
    const entryRel = normalizeHistoryRelPath(entry.relativePath)
    if (entryRel !== targetRel) return null
    return {
      reason: 'legacy',
      change: {
        relativePath: targetRel,
        status: 'modified',
        binary: false,
        added: entry.added,
        removed: entry.removed,
      },
    }
  }

  const idx = allEntries.findIndex(e => e.id === entry.id)
  if (idx < 0) return null

  const prevProj = findImmediateOlderProjectEntry(idx, allEntries)
  const curMeta = entry.files?.[targetRel]
  const explicitChange = entry.changedFiles?.find(
    c => normalizeHistoryRelPath(c.relativePath) === targetRel,
  )

  if (!prevProj) {
    if (!curMeta && !explicitChange) return null
    return { reason: 'baseline' }
  }

  const prevMeta = prevProj.files?.[targetRel]
  if (!prevMeta && curMeta) {
    return {
      reason: 'changed',
      change: explicitChange ?? {
        relativePath: targetRel,
        status: 'added',
        binary: Boolean(curMeta.binary),
      },
    }
  }
  if (prevMeta && !curMeta) {
    return {
      reason: 'changed',
      change: explicitChange ?? {
        relativePath: targetRel,
        status: 'deleted',
        binary: Boolean(prevMeta.binary),
      },
    }
  }
  if (prevMeta && curMeta && prevMeta.hash !== curMeta.hash) {
    return {
      reason: 'changed',
      change: explicitChange ?? {
        relativePath: targetRel,
        status: 'modified',
        binary: Boolean(curMeta.binary || prevMeta.binary),
      },
    }
  }
  if (explicitChange) {
    return {
      reason: 'changed',
      change: explicitChange,
    }
  }

  // Keep pure milestone labels created on an unchanged paper state if the file exists in that snapshot.
  const isNamedMilestone = entry.source === 'checkpoint' || Boolean(entry.label)
  if (isNamedMilestone && (entry.changedFiles?.length ?? 0) === 0 && Boolean(curMeta)) {
    return { reason: 'checkpoint' }
  }

  return null
}

export function filterHistoryEntriesByFile(
  entries: LatexHistoryEntry[],
  fileRel: string | null | undefined,
): LatexHistoryEntry[] {
  const targetRel = fileRel ? normalizeHistoryRelPath(fileRel) : ''
  if (!targetRel) return entries
  return entries.filter(entry => getFileRevisionMatch(entry, entries, targetRel) !== null)
}

export function collectHistoryFilterFiles(entries: LatexHistoryEntry[]): HistoryFilterFileOption[] {
  const fileBinary = new Map<string, boolean>()

  for (const entry of entries) {
    if (entry.scope === 'project') {
      if (entry.files) {
        for (const [rel, meta] of Object.entries(entry.files)) {
          const norm = normalizeHistoryRelPath(rel)
          if (!norm) continue
          if (!fileBinary.has(norm)) fileBinary.set(norm, Boolean(meta.binary))
        }
      }
      if (entry.changedFiles) {
        for (const ch of entry.changedFiles) {
          const norm = normalizeHistoryRelPath(ch.relativePath)
          if (!norm) continue
          if (!fileBinary.has(norm)) fileBinary.set(norm, Boolean(ch.binary))
        }
      }
    } else if (entry.relativePath) {
      const norm = normalizeHistoryRelPath(entry.relativePath)
      if (norm && !fileBinary.has(norm)) fileBinary.set(norm, false)
    }
  }

  const options: HistoryFilterFileOption[] = []
  for (const [rel, binary] of fileBinary) {
    let revisionCount = 0
    for (const entry of entries) {
      if (getFileRevisionMatch(entry, entries, rel) !== null) {
        revisionCount++
      }
    }
    if (revisionCount > 0) {
      options.push({
        relativePath: rel,
        name: rel.split('/').pop() ?? rel,
        revisionCount,
        binary,
      })
    }
  }

  options.sort((a, b) => byFilterPath.compare(a.relativePath, b.relativePath))
  return options
}

/**
 * Finds the previous comparable revision for a selected snapshot.
 * When `fileFilterRel` is active, walks back to the previous revision that actually touched
 * (or baselined) that file so "This Revision" diffs match the filtered timeline cleanly.
 */
export function findPreviousComparableEntry(
  selectedEntry: LatexHistoryEntry | null,
  allEntries: LatexHistoryEntry[],
  fileFilterRel?: string | null,
): LatexHistoryEntry | null {
  if (!selectedEntry) return null
  const idx = allEntries.findIndex(e => e.id === selectedEntry.id)
  if (idx < 0) return null

  const normFilter = fileFilterRel ? normalizeHistoryRelPath(fileFilterRel) : ''

  if (selectedEntry.scope === 'project') {
    for (let i = idx + 1; i < allEntries.length; i++) {
      const cand = allEntries[i]!
      if (cand.scope !== 'project' || !samePaperDir(selectedEntry.paperDir, cand.paperDir)) continue
      if (!normFilter) return cand
      if (getFileRevisionMatch(cand, allEntries, normFilter) !== null) {
        return cand
      }
    }
    return null
  }

  for (let i = idx + 1; i < allEntries.length; i++) {
    const cand = allEntries[i]!
    if (cand.file === selectedEntry.file) return cand
  }
  return null
}
