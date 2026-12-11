/**
 * Pure bidirectional source <-> HTML anchor matching engine (zero Node/DOM deps).
 * Shared by Host (`/api/sync/html-to-source`) and Client (`LaTeX/PDF -> HTML`).
 */
import type {
  HtmlSyncAnchor,
  HtmlSyncSourceResult,
  HtmlSyncTarget,
  OutlineNode,
} from './types.js'

const HEADING_RE = /\\(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph|title|icmltitle)\*?\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/
const LABEL_RE = /\\label\s*\{([^}]+)\}/

const UNWRAP_COMMANDS = [
  'part',
  'chapter',
  'section',
  'subsection',
  'subsubsection',
  'paragraph',
  'subparagraph',
  'title',
  'icmltitle',
  'caption',
  'textbf',
  'textit',
  'emph',
  'underline',
  'texttt',
  'textrm',
  'textsf',
  'textsc',
  'textnormal',
  'text',
  'mbox',
  'hbox',
  'mathrm',
  'mathbf',
  'mathit',
  'mathcal',
  'mathbb',
  'item',
]

const UNWRAP_RE = new RegExp(
  `\\\\(?:${UNWRAP_COMMANDS.join('|')})\\*?\\s*(?:\\[[^\\]]*\\])?\\s*\\{([^{}]*)\\}`,
  'g',
)

export function stripLatexToPlainText(raw: string): string {
  if (!raw) return ''
  let text = raw
    // Strip unescaped % comments
    .replace(/(^|[^\\])%.*$/gm, '$1')
    // Replace \href{url}{label} -> label
    .replace(/\\href\s*\{[^}]*\}\s*\{([^{}]*)\}/g, '$1')
    // Strip citations, refs, labels, graphics, spacing
    .replace(/\\(?:label|ref|eqref|pageref|autoref|cref|Cref|cite|citep|citet|citeauthor|citeyear|nocite|includegraphics|vspace|hspace|input|include|bibliography|bibliographystyle|usepackage|documentclass)\*?\s*(?:\[[^\]]*\])*\s*\{[^}]*\}/g, ' ')
    // Strip begin/end environment markers
    .replace(/\\(?:begin|end)\s*\{[^}]*\}(?:\[[^\]]*\])?/g, ' ')

  // Iteratively unwrap nested formatting commands (\textbf{\emph{...}})
  for (let i = 0; i < 4; i++) {
    const next = text.replace(UNWRAP_RE, '$1')
    if (next === text) break
    text = next
  }

  return text
    // Strip remaining LaTeX control sequences (\alpha, \\, \noindent, etc.)
    .replace(/\\[a-zA-Z@]+\*?(?:\[[^\]]*\])?/g, ' ')
    .replace(/\\[^a-zA-Z\s]/g, ' ')
    // Strip math delimiters and braces
    .replace(/[$~{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeSyncText(text: string): string {
  if (!text) return ''
  return text
    .toLowerCase()
    .normalize('NFKC')
    // Keep letters, digits, CJK ideographs, and whitespace
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenizeWords(norm: string): Set<string> {
  const tokens = new Set<string>()
  for (const part of norm.split(' ')) {
    if (part.length >= 2) tokens.add(part)
  }
  return tokens
}

function buildBigrams(norm: string): Set<string> {
  const compact = norm.replace(/\s+/g, '')
  const set = new Set<string>()
  if (compact.length < 2) {
    if (compact) set.add(compact)
    return set
  }
  for (let i = 0; i < compact.length - 1; i++) {
    set.add(compact.slice(i, i + 2))
  }
  return set
}

function diceSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let common = 0
  const [small, big] = a.size <= b.size ? [a, b] : [b, a]
  for (const item of small) {
    if (big.has(item)) common++
  }
  return (2 * common) / (a.size + b.size)
}

function containmentRatio(needle: Set<string>, haystack: Set<string>): number {
  if (needle.size === 0 || haystack.size === 0) return 0
  let hits = 0
  for (const item of needle) {
    if (haystack.has(item)) hits++
  }
  return hits / needle.size
}

/**
 * Computes a similarity score in [0, 1] between a query snippet and a candidate line/block.
 * Tolerates minor LaTeX -> HTML formatting/math/citation differences and works for English & CJK.
 */
export function computeSyncSimilarity(queryRaw: string, candidateRaw: string): number {
  const q = normalizeSyncText(queryRaw)
  const c = normalizeSyncText(candidateRaw)
  if (!q || !c) return 0
  if (q === c) return 1.0

  const qCompact = q.replace(/\s+/g, '')
  const cCompact = c.replace(/\s+/g, '')
  const shorter = qCompact.length <= cCompact.length ? qCompact : cCompact
  const longer = qCompact.length > cCompact.length ? qCompact : cCompact

  if (shorter.length >= 8 && longer.includes(shorter)) {
    return 0.86 + 0.12 * (shorter.length / Math.max(1, longer.length))
  }

  const qWords = tokenizeWords(q)
  const cWords = tokenizeWords(c)
  const wordDice = diceSimilarity(qWords, cWords)
  const wordContain = qWords.size >= 3 ? containmentRatio(qWords, cWords) : 0

  const qBi = buildBigrams(q)
  const cBi = buildBigrams(c)
  const biDice = diceSimilarity(qBi, cBi)
  const biContain = qBi.size >= 6 ? containmentRatio(qBi, cBi) : 0

  return Math.min(0.85, Math.max(wordDice * 0.65 + biDice * 0.35, wordContain * 0.78, biContain * 0.74))
}

function flattenOutline(nodes: OutlineNode[]): OutlineNode[] {
  const out: OutlineNode[] = []
  const visit = (list: OutlineNode[]): void => {
    for (const node of list) {
      out.push(node)
      if (node.children.length > 0) visit(node.children)
    }
  }
  visit(nodes)
  return out
}

function isSectionOutlineNode(node: OutlineNode): boolean {
  return node.kind === 'section' || node.kind === 'subsection' || node.kind === 'subsubsection' || node.kind === 'frame'
}

function extractHeadingFromLine(rawLine: string): string | undefined {
  const uncommented = rawLine.replace(/(^|[^\\])%.*$/, '$1')
  const m = HEADING_RE.exec(uncommented)
  if (!m?.[1]) return undefined
  const plain = stripLatexToPlainText(m[1])
  return plain || m[1].trim()
}

function findNearestLabel(lines: string[], lineIdx0: number): string | undefined {
  const start = Math.max(0, lineIdx0 - 2)
  const end = Math.min(lines.length - 1, lineIdx0 + 2)
  // Check exact line first, then outward
  for (let delta = 0; delta <= 2; delta++) {
    for (const idx of delta === 0 ? [lineIdx0] : [lineIdx0 - delta, lineIdx0 + delta]) {
      if (idx < start || idx > end) continue
      const m = LABEL_RE.exec(lines[idx] ?? '')
      if (m?.[1]) return m[1].trim()
    }
  }
  return undefined
}

function isParagraphBreak(line: string): boolean {
  const trimmed = line.replace(/(^|[^\\])%.*$/, '$1').trim()
  if (!trimmed) return true
  if (HEADING_RE.test(trimmed)) return true
  if (/^\\(?:begin|end)\s*\{(?:document|section|figure|table|itemize|enumerate|equation|align|abstract)\*?\}/.test(trimmed)) {
    return true
  }
  return false
}

/**
 * Forward sync helper: given a `.tex` file's content and 1-based line number,
 * extracts rich heading + label + line/paragraph text + ratio context for HTML preview scrolling.
 */
export function extractSourceSyncTarget(
  content: string,
  line: number,
  file: string,
  outline: OutlineNode[] = [],
): HtmlSyncTarget {
  const lines = content.split(/\r?\n/)
  const totalLines = Math.max(1, lines.length)
  const clampedLine = Math.max(1, Math.min(totalLines, Math.floor(line || 1)))
  const idx0 = clampedLine - 1
  const rawLine = lines[idx0] ?? ''

  const directHeading = extractHeadingFromLine(rawLine)
  const isHeading = Boolean(directHeading)

  // Find nearest preceding section heading (prefer direct heading on this line)
  let heading = directHeading
  if (!heading) {
    const fileSections = flattenOutline(outline)
      .filter(n => isSectionOutlineNode(n) && n.file === file && n.line <= clampedLine)
      .sort((a, b) => b.line - a.line)
    if (fileSections[0]) {
      heading = stripLatexToPlainText(fileSections[0].label) || fileSections[0].label
    }
  }
  if (!heading) {
    for (let i = idx0; i >= 0; i--) {
      const found = extractHeadingFromLine(lines[i] ?? '')
      if (found) {
        heading = found
        break
      }
    }
  }

  const label = findNearestLabel(lines, idx0)

  // Extract plain text at line (fall back to nearest non-empty neighbor within ±2 lines)
  let lineText = stripLatexToPlainText(rawLine)
  if (lineText.length < 4) {
    for (let d = 1; d <= 2; d++) {
      const below = idx0 + d < lines.length ? stripLatexToPlainText(lines[idx0 + d] ?? '') : ''
      if (below.length >= 4) {
        lineText = below
        break
      }
      const above = idx0 - d >= 0 ? stripLatexToPlainText(lines[idx0 - d] ?? '') : ''
      if (above.length >= 4) {
        lineText = above
        break
      }
    }
  }

  // Extract enclosing paragraph text (up to ±6 lines until blank/structural break)
  let pStart = idx0
  let pEnd = idx0
  if (!isHeading) {
    while (pStart > 0 && idx0 - pStart < 6 && !isParagraphBreak(lines[pStart - 1] ?? '')) {
      pStart--
    }
    while (pEnd < lines.length - 1 && pEnd - idx0 < 6 && !isParagraphBreak(lines[pEnd + 1] ?? '')) {
      pEnd++
    }
  }
  const paragraphText = stripLatexToPlainText(lines.slice(pStart, pEnd + 1).join(' ')).slice(0, 420)

  return {
    file,
    line: clampedLine,
    heading,
    isHeading,
    label,
    lineText: lineText.slice(0, 220),
    paragraphText: paragraphText || lineText.slice(0, 220),
    lineRatio: totalLines > 1 ? (clampedLine - 1) / (totalLines - 1) : 0,
  }
}

function normalizeLabelId(id: string): string {
  return id.trim().toLowerCase().replace(/[^a-z0-9]+/g, '')
}

function findHeadingMatch(
  headingText: string,
  files: Array<{ file: string; content: string }>,
  outline: OutlineNode[],
): { file: string; line: number; score: number } | null {
  const flat = flattenOutline(outline).filter(isSectionOutlineNode)
  let best: { file: string; line: number; score: number } | null = null

  for (const node of flat) {
    const labelClean = stripLatexToPlainText(node.label) || node.label
    const score = computeSyncSimilarity(headingText, labelClean)
    if (score >= 0.58 && (!best || score > best.score)) {
      best = { file: node.file, line: node.line, score }
    }
  }

  // Also scan raw files for \title / \icmltitle / unindexed headings
  for (const entry of files) {
    const lines = entry.content.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const h = extractHeadingFromLine(lines[i] ?? '')
      if (!h) continue
      const score = computeSyncSimilarity(headingText, h)
      if (score >= 0.62 && (!best || score > best.score)) {
        best = { file: entry.file, line: i + 1, score }
      }
    }
  }

  return best
}

function findBestLineInRange(
  lines: string[],
  startIdx0: number,
  endIdx0: number,
  queries: string[],
): { line: number; score: number } | null {
  const cleanQueries = queries.map(q => q.trim()).filter(q => normalizeSyncText(q).length >= 3)
  if (cleanQueries.length === 0) return null

  const plainLines = new Array<string>(endIdx0 - startIdx0 + 1)
  for (let i = startIdx0; i <= endIdx0; i++) {
    plainLines[i - startIdx0] = stripLatexToPlainText(lines[i] ?? '')
  }

  let best: { line: number; score: number } | null = null
  for (let offset = 0; offset < plainLines.length; offset++) {
    const single = plainLines[offset] ?? ''
    if (!single) continue
    const next = offset + 1 < plainLines.length ? (plainLines[offset + 1] ?? '') : ''
    const window2 = next ? `${single} ${next}` : single

    let lineBest = 0
    for (let qi = 0; qi < cleanQueries.length; qi++) {
      const q = cleanQueries[qi]!
      // Clicked sentence (qi === 0) gets a slight priority bonus over whole-block text
      const weight = qi === 0 ? 1.0 : 0.94
      const s1 = computeSyncSimilarity(q, single) * weight
      const s2 = next ? computeSyncSimilarity(q, window2) * (weight * 0.97) : 0
      const score = Math.max(s1, s2)
      if (score > lineBest) lineBest = score
    }

    if (lineBest > 0 && (!best || lineBest > best.score)) {
      best = { line: startIdx0 + offset + 1, score: lineBest }
    }
  }

  return best
}

/**
 * Reverse sync helper: maps an HTML clicked element/sentence/heading anchor back to
 * the exact `(file, line)` across all project `.tex` files.
 */
export function locateHtmlAnchorInFiles(
  anchor: HtmlSyncAnchor,
  files: Array<{ file: string; content: string }>,
  outline: OutlineNode[] = [],
): HtmlSyncSourceResult | null {
  if (!anchor) return null

  // 1. Exact \label{...} match via HTML element id (Pandoc emits id="sec:foo" / id="fig:bar")
  if (anchor.elementId && anchor.elementId.trim()) {
    const targetId = anchor.elementId.trim()
    const normTargetId = normalizeLabelId(targetId)
    let looseHit: HtmlSyncSourceResult | null = null
    for (const entry of files) {
      const lines = entry.content.split(/\r?\n/)
      for (let i = 0; i < lines.length; i++) {
        const m = LABEL_RE.exec(lines[i] ?? '')
        if (!m?.[1]) continue
        const found = m[1].trim()
        if (found === targetId) {
          return { file: entry.file, line: i + 1, column: 0, matchedBy: 'label' }
        }
        if (!looseHit && normTargetId.length >= 4 && normalizeLabelId(found) === normTargetId) {
          looseHit = { file: entry.file, line: i + 1, column: 0, matchedBy: 'label' }
        }
      }
    }
    if (looseHit) return looseHit
  }

  // 2. Direct heading click (H1..H6)
  const isHeadingTag = Boolean(anchor.tagName && /^H[1-6]$/i.test(anchor.tagName))
  if (isHeadingTag) {
    const title = (anchor.blockText || anchor.heading || '').trim()
    if (title) {
      const hit = findHeadingMatch(title, files, outline)
      if (hit) {
        return { file: hit.file, line: hit.line, column: 0, matchedBy: 'heading' }
      }
    }
  }

  const queries: string[] = []
  if (anchor.clickedSentence && anchor.clickedSentence.trim().length >= 4) {
    queries.push(anchor.clickedSentence.trim())
  }
  if (anchor.blockText && anchor.blockText.trim().length >= 4) {
    const block = anchor.blockText.trim()
    queries.push(block.slice(0, 260))
    // Also add first clause/sentence of block for long paragraphs
    const firstSentence = block.split(/[.!?。！？\n]/)[0]?.trim()
    if (firstSentence && firstSentence.length >= 8 && firstSentence !== queries[0]) {
      queries.push(firstSentence)
    }
  }

  // 3. Section-scoped search using nearest HTML heading
  const sectionHit = anchor.heading ? findHeadingMatch(anchor.heading, files, outline) : null
  if (sectionHit && queries.length > 0) {
    const fileEntry = files.find(f => f.file === sectionHit.file)
    if (fileEntry) {
      const lines = fileEntry.content.split(/\r?\n/)
      const startIdx0 = Math.max(0, sectionHit.line - 1)
      // Find next section heading in the same file
      let endIdx0 = lines.length - 1
      for (let i = startIdx0 + 1; i < lines.length; i++) {
        if (HEADING_RE.test(lines[i] ?? '')) {
          endIdx0 = Math.max(startIdx0, i - 1)
          break
        }
      }
      const match = findBestLineInRange(lines, startIdx0, endIdx0, queries)
      if (match && match.score >= 0.36) {
        return { file: fileEntry.file, line: match.line, column: 0, matchedBy: 'text' }
      }
    }
  }

  // 4. Project-wide text search across all .tex files
  if (queries.length > 0) {
    let globalBest: { file: string; line: number; score: number } | null = null
    for (const entry of files) {
      const lines = entry.content.split(/\r?\n/)
      const match = findBestLineInRange(lines, 0, lines.length - 1, queries)
      if (match && (!globalBest || match.score > globalBest.score)) {
        globalBest = { file: entry.file, line: match.line, score: match.score }
      }
    }
    if (globalBest && globalBest.score >= 0.4) {
      return { file: globalBest.file, line: globalBest.line, column: 0, matchedBy: 'text' }
    }
  }

  // 5. Fall back to matched section heading
  if (sectionHit) {
    return { file: sectionHit.file, line: sectionHit.line, column: 0, matchedBy: 'heading' }
  }

  // 6. Last-resort proportional fallback into the first (root) file
  if (files.length > 0 && typeof anchor.docRatio === 'number' && Number.isFinite(anchor.docRatio)) {
    const primary = files[0]!
    const totalLines = Math.max(1, primary.content.split(/\r?\n/).length)
    const clampedRatio = Math.max(0, Math.min(1, anchor.docRatio))
    const line = Math.max(1, Math.min(totalLines, Math.round(1 + clampedRatio * (totalLines - 1))))
    return { file: primary.file, line, column: 0, matchedBy: 'ratio' }
  }

  return null
}
