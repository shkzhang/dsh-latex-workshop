/**
 * Fast, scoped project-wide full-text search (case-sensitive / regex / whole-word)
 * and TODO comment / `\todo{...}` scanner across LaTeX paper source files.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { isTexFamilyPath } from '../shared/routes.js'
import type {
  ProjectFileEntry,
  ProjectSearchFileGroup,
  ProjectSearchMatch,
  ProjectSearchResponse,
  TodoCommentItem,
  TodoCommentKind,
} from '../shared/types.js'

export interface ProjectSearchOptions {
  query: string
  caseSensitive?: boolean
  regex?: boolean
  wholeWord?: boolean
  maxMatches?: number
  bufferOverrides?: Record<string, string>
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isSearchableFile(entry: ProjectFileEntry): boolean {
  if (isTexFamilyPath(entry.path)) return true
  const lower = entry.name.toLowerCase()
  return lower.endsWith('.md') || lower.endsWith('.txt') || lower.endsWith('.cfg')
}

function readSourceContent(filePath: string, overrides?: Record<string, string>): string | null {
  if (overrides && typeof overrides[filePath] === 'string') {
    return overrides[filePath]!
  }
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return null
    return fs.readFileSync(filePath, 'utf-8')
  } catch {
    return null
  }
}

export function searchProjectFiles(
  files: ProjectFileEntry[],
  opts: ProjectSearchOptions,
): ProjectSearchResponse {
  const query = opts.query ?? ''
  if (!query) {
    return { query, totalMatches: 0, fileCount: 0, truncated: false, files: [] }
  }

  let patternSource = opts.regex ? query : escapeRegExp(query)
  if (opts.wholeWord) {
    patternSource = `\\b(?:${patternSource})\\b`
  }

  let matcher: RegExp
  try {
    matcher = new RegExp(patternSource, opts.caseSensitive ? 'g' : 'gi')
  } catch (err) {
    return {
      query,
      totalMatches: 0,
      fileCount: 0,
      truncated: false,
      error: err instanceof Error ? err.message : 'Invalid regular expression',
      files: [],
    }
  }

  const maxMatches = Math.max(20, Math.min(2000, opts.maxMatches ?? 500))
  const groups: ProjectSearchFileGroup[] = []
  let totalMatches = 0
  let truncated = false

  const candidates = files
    .filter(isSearchableFile)
    .sort((a, b) => (a.isCurrentRoot ? -1 : b.isCurrentRoot ? 1 : a.relativePath.localeCompare(b.relativePath)))

  for (const entry of candidates) {
    if (totalMatches >= maxMatches) {
      truncated = true
      break
    }
    const content = readSourceContent(entry.path, opts.bufferOverrides)
    if (content === null) continue

    const lines = content.split(/\r?\n/)
    const fileMatches: ProjectSearchMatch[] = []

    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i]!
      matcher.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = matcher.exec(lineText)) !== null) {
        const matchLen = m[0].length
        if (matchLen === 0) {
          matcher.lastIndex++
          if (matcher.lastIndex > lineText.length) break
          continue
        }
        fileMatches.push({
          line: i + 1,
          column: m.index,
          matchLength: matchLen,
          text: lineText,
        })
        totalMatches++
        if (totalMatches >= maxMatches) {
          truncated = true
          break
        }
      }
      if (truncated) break
    }

    if (fileMatches.length > 0) {
      groups.push({
        file: entry.path,
        relativePath: entry.relativePath,
        name: entry.name || path.basename(entry.path),
        matches: fileMatches,
      })
    }
  }

  return {
    query,
    totalMatches,
    fileCount: groups.length,
    truncated,
    files: groups,
  }
}

const COMMENT_TODO_RE = /(?:^|[^\\])%\s*(TODO|FIXME|XXX|NOTE|HACK)\b[:\s-]*(.*)$/i
const MACRO_TODO_RE = /\\(todo|TODO|fixme|FIXME|fxnote|fxwarning|fxerror)(?:\[[^\]]*\])?\{([^}]*)\}/g

export function scanProjectTodos(
  files: ProjectFileEntry[],
  bufferOverrides?: Record<string, string>,
): TodoCommentItem[] {
  const items: TodoCommentItem[] = []
  const candidates = files
    .filter(isSearchableFile)
    .sort((a, b) => (a.isCurrentRoot ? -1 : b.isCurrentRoot ? 1 : a.relativePath.localeCompare(b.relativePath)))

  for (const entry of candidates) {
    const content = readSourceContent(entry.path, bufferOverrides)
    if (content === null) continue
    const lines = content.split(/\r?\n/)
    const fileName = entry.name || path.basename(entry.path)

    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i]!
      const lineNum = i + 1

      // 1. Check % TODO / FIXME / XXX / NOTE / HACK comments
      const commentHit = COMMENT_TODO_RE.exec(lineText)
      if (commentHit) {
        const kind = commentHit[1]!.toUpperCase() as TodoCommentKind
        const body = (commentHit[2] ?? '').trim() || kind
        const col = Math.max(0, lineText.indexOf('%', Math.max(0, commentHit.index)))
        items.push({
          id: `${entry.path}:${lineNum}:c:${col}`,
          file: entry.path,
          relativePath: entry.relativePath,
          name: fileName,
          line: lineNum,
          column: col,
          kind,
          text: body,
          rawLine: lineText.trim(),
        })
      }

      // 2. Check \todo{...} / \fixme{...} commands outside pure comments
      const commentPos = findUnescapedPercent(lineText)
      const codePart = commentPos >= 0 ? lineText.slice(0, commentPos) : lineText
      MACRO_TODO_RE.lastIndex = 0
      let macroHit: RegExpExecArray | null
      while ((macroHit = MACRO_TODO_RE.exec(codePart)) !== null) {
        const cmd = macroHit[1]!.toLowerCase()
        const body = (macroHit[2] ?? '').trim() || `\\${macroHit[1]}`
        const kind: TodoCommentKind = cmd.includes('fix') || cmd.includes('err') ? 'FIXME' : 'LATEX_TODO'
        items.push({
          id: `${entry.path}:${lineNum}:m:${macroHit.index}`,
          file: entry.path,
          relativePath: entry.relativePath,
          name: fileName,
          line: lineNum,
          column: macroHit.index,
          kind,
          text: body,
          rawLine: lineText.trim(),
        })
      }
    }
  }

  return items
}

function findUnescapedPercent(line: string): number {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '%') {
      let backslashes = 0
      for (let j = i - 1; j >= 0 && line[j] === '\\'; j--) backslashes++
      if (backslashes % 2 === 0) return i
    }
  }
  return -1
}
