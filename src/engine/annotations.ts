/**
 * Plugin-only bidirectional LaTeX review annotations store (AI <-> User).
 * - Stored strictly under `$DSH_HOME/dsh-latex-workshop/annotations/<ws-hash>.json`
 *   (never modifies `.tex` source files or generated PDFs).
 * - Anchors survive small edits & recompiles via anchorText + context line relocation.
 */
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type {
  AnnotationAuthor,
  AnnotationCategory,
  AnnotationStatus,
  LatexAnnotation,
} from '../shared/types.js'

export interface AddAnnotationInput {
  file: string
  line: number
  endLine?: number
  anchorText?: string
  targetView?: 'latex' | 'pdf' | 'html'
  pdfPage?: number
  author: AnnotationAuthor
  content: string
  category?: AnnotationCategory
}

export class LatexAnnotationStore {
  private readonly storePath: string
  private annotations: LatexAnnotation[]

  constructor(
    private readonly workspace: string,
    dshHome?: string,
  ) {
    const baseHome = dshHome || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
    const wsHash = crypto.createHash('sha1').update(path.resolve(workspace)).digest('hex').slice(0, 16)
    this.storePath = path.join(baseHome, 'dsh-latex-workshop', 'annotations', `${wsHash}.json`)
    this.annotations = this.load()
  }

  list(filter?: {
    file?: string
    author?: AnnotationAuthor
    status?: AnnotationStatus
  }): LatexAnnotation[] {
    const absFilter = filter?.file ? path.resolve(filter.file) : undefined
    return this.annotations
      .filter(a => {
        if (absFilter && path.resolve(a.file) !== absFilter) return false
        if (filter?.author && a.author !== filter.author) return false
        if (filter?.status && a.status !== filter.status) return false
        return true
      })
      .map(a => ({ ...a }))
  }

  add(input: AddAnnotationInput): LatexAnnotation {
    const abs = path.resolve(input.file)
    const rel = path.relative(this.workspace, abs).split(path.sep).join('/')
    const startLine = Math.max(1, Math.floor(input.line))
    const endLine = Math.max(startLine, Math.floor(input.endLine ?? startLine))

    const lines = readLinesSafe(abs)
    const lineText = lines[startLine - 1]?.trim() ?? ''
    const anchorText = (input.anchorText?.trim() || lineText).slice(0, 240)
    const contextBefore = startLine > 1 ? lines[startLine - 2]?.trim().slice(0, 140) : undefined
    const contextAfter = endLine < lines.length ? lines[endLine]?.trim().slice(0, 140) : undefined

    const now = Date.now()
    const item: LatexAnnotation = {
      id: `ann-${now.toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      file: abs,
      relativePath: rel,
      line: startLine,
      endLine,
      anchorText,
      contextBefore: contextBefore || undefined,
      contextAfter: contextAfter || undefined,
      targetView: input.targetView ?? 'latex',
      pdfPage: input.pdfPage,
      author: input.author,
      content: input.content.trim(),
      category: input.category ?? 'comment',
      status: 'open',
      createdAt: now,
      updatedAt: now,
    }

    this.annotations.unshift(item)
    this.persist()
    return { ...item }
  }

  resolve(id: string, status: AnnotationStatus = 'resolved', resolutionNote?: string): LatexAnnotation {
    const item = this.annotations.find(a => a.id === id)
    if (!item) {
      throw new Error(`Annotation not found: ${id}`)
    }
    const now = Date.now()
    item.status = status
    item.updatedAt = now
    if (status === 'resolved') {
      item.resolvedAt = now
      if (resolutionNote !== undefined) item.resolutionNote = resolutionNote.trim()
    } else {
      delete item.resolvedAt
      if (resolutionNote !== undefined) item.resolutionNote = resolutionNote.trim()
    }
    this.persist()
    return { ...item }
  }

  delete(id: string): boolean {
    const idx = this.annotations.findIndex(a => a.id === id)
    if (idx < 0) return false
    this.annotations.splice(idx, 1)
    this.persist()
    return true
  }

  /**
   * Relocate annotations in a modified file so they survive small edits & recompiles.
   * Returns true if any annotation line range moved.
   */
  relocateForFile(filePath: string, content?: string): boolean {
    const abs = path.resolve(filePath)
    const matching = this.annotations.filter(a => path.resolve(a.file) === abs)
    if (matching.length === 0) return false

    const raw = content !== undefined ? content : readFileSafe(abs)
    if (raw === null) return false
    const lines = raw.split(/\r?\n/)
    if (lines.length === 0) return false

    let changed = false
    for (const ann of matching) {
      const span = Math.max(0, ann.endLine - ann.line)
      const needle = normalizeAnchor(ann.anchorText)
      if (!needle) {
        const clamped = Math.max(1, Math.min(lines.length, ann.line))
        if (clamped !== ann.line) {
          ann.line = clamped
          ann.endLine = Math.min(lines.length, clamped + span)
          changed = true
        }
        continue
      }

      // 1. Check current position first (fast path)
      const currentLine = lines[ann.line - 1]
      if (currentLine !== undefined && lineMatchesAnchor(currentLine, needle)) {
        continue
      }

      // 2. Search outward from previous line to find closest anchor match
      const bestLine = findBestRelocatedLine(lines, ann.line, needle, ann.contextBefore, ann.contextAfter)
      if (bestLine !== null && bestLine !== ann.line) {
        ann.line = bestLine
        ann.endLine = Math.min(lines.length, bestLine + span)
        ann.updatedAt = Date.now()
        changed = true
      } else if (ann.line > lines.length) {
        ann.line = lines.length
        ann.endLine = lines.length
        changed = true
      }
    }

    if (changed) {
      this.persist()
    }
    return changed
  }

  private load(): LatexAnnotation[] {
    try {
      if (fs.existsSync(this.storePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.storePath, 'utf-8'))
        if (Array.isArray(parsed)) return parsed as LatexAnnotation[]
      }
    } catch {
      // Corrupt store starts clean.
    }
    return []
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.storePath), { recursive: true })
    const tmp = `${this.storePath}.tmp-${process.pid}`
    fs.writeFileSync(tmp, JSON.stringify(this.annotations, null, 2) + '\n', 'utf-8')
    fs.renameSync(tmp, this.storePath)
  }
}

function readFileSafe(abs: string): string | null {
  try {
    return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf-8') : null
  } catch {
    return null
  }
}

function readLinesSafe(abs: string): string[] {
  const raw = readFileSafe(abs)
  return raw === null ? [] : raw.split(/\r?\n/)
}

function normalizeAnchor(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function lineMatchesAnchor(line: string, normalizedAnchor: string): boolean {
  const normLine = normalizeAnchor(line)
  if (!normLine) return false
  if (normLine.includes(normalizedAnchor)) return true
  if (normalizedAnchor.length >= 12 && normLine.length >= 12 && normalizedAnchor.includes(normLine)) return true
  return false
}

function findBestRelocatedLine(
  lines: string[],
  origLine: number,
  needle: string,
  contextBefore?: string,
  contextAfter?: string,
): number | null {
  const normBefore = contextBefore ? normalizeAnchor(contextBefore) : ''
  const normAfter = contextAfter ? normalizeAnchor(contextAfter) : ''

  let bestIdx = -1
  let bestScore = -Infinity

  for (let i = 0; i < lines.length; i++) {
    if (!lineMatchesAnchor(lines[i]!, needle)) continue
    const dist = Math.abs((i + 1) - origLine)
    let score = 1000 - dist
    if (normBefore && i > 0 && lineMatchesAnchor(lines[i - 1]!, normBefore)) score += 250
    if (normAfter && i + 1 < lines.length && lineMatchesAnchor(lines[i + 1]!, normAfter)) score += 250
    if (score > bestScore) {
      bestScore = score
      bestIdx = i
    }
  }

  return bestIdx >= 0 ? bestIdx + 1 : null
}
