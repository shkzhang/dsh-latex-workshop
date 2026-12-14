/**
 * Headless port of LaTeX-Workshop Plus `src/preview/pdftranslation.ts`.
 * Extracts logical LaTeX source blocks around a SyncTeX target line,
 * tokenizes math/references/comments so only prose is translated,
 * and reassembles both translated LaTeX and clean HTML for PDF overlay popups.
 */
import * as fs from 'node:fs'
import {
  parseLatexRichNodes,
  protectLatexForTranslation,
  restoreLatexAfterTranslation,
  type LatexRichNode,
} from '../../shared/latex-rich-text.js'
import type { LatexWorkshopConfig, TranslationEngineName } from '../../shared/types.js'
import type { TranslationService } from './translation.js'

const MATH_ENVS = new Set([
  'align', 'align*', 'alignat', 'alignat*', 'equation', 'equation*',
  'gather', 'gather*', 'multline', 'multline*', 'displaymath', 'math',
  'eqnarray', 'eqnarray*', 'array', 'matrix', 'pmatrix', 'bmatrix',
  'Bmatrix', 'vmatrix', 'Vmatrix', 'cases', 'split', 'aligned', 'alignedat',
])

const REF_COMMANDS = new Set([
  'cite', 'citet', 'citep', 'citeauthor', 'citeyear', 'parencite', 'textcite',
  'ref', 'pageref', 'eqref', 'autoref', 'cref', 'Cref', 'label', 'url', 'path',
])

const PROTECTED_ARG_COMMANDS = new Set([
  ...REF_COMMANDS,
  'addbibresource', 'bibliography', 'graphicspath', 'includegraphics', 'input', 'include',
])

const BLOCK_BOUNDARY_RE = /^\\(?:begin|end|item|chapter|section|subsection|subsubsection|paragraph|subparagraph|caption|label|title|author|date)\*?(?:\s|\{|$)/
const MAX_BLOCK_LINES = 80
const MAX_BLOCK_LENGTH = 12000

export type LatexTokenKind = 'text' | 'syntax' | 'math' | 'reference' | 'comment'
export interface LatexToken {
  kind: LatexTokenKind
  value: string
}

export interface PdfTranslationBlock {
  source: string
  startLine: number
  endLine: number
}

export function extractLatexBlockFromFile(filePath: string, targetLine: number): PdfTranslationBlock | null {
  if (!fs.existsSync(filePath)) return null
  const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/)
  return extractLatexBlock(lines, targetLine)
}

export function extractLatexBlock(lines: string[], targetLine: number): PdfTranslationBlock | null {
  return extractLatexRange(lines, targetLine, targetLine)
}

export function extractLatexRangeFromFile(
  filePath: string,
  startLine: number,
  endLine: number,
): PdfTranslationBlock | null {
  if (!fs.existsSync(filePath)) return null
  const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/)
  return extractLatexRange(lines, startLine, endLine)
}

export function extractLatexRange(
  lines: string[],
  targetStartLine: number,
  targetEndLine: number,
): PdfTranslationBlock | null {
  if (lines.length === 0) return null
  const lo = Math.max(0, Math.min(lines.length - 1, Math.min(targetStartLine, targetEndLine) - 1))
  const hi = Math.max(0, Math.min(lines.length - 1, Math.max(targetStartLine, targetEndLine) - 1))
  let start = lo
  let end = hi

  // Walk upward from lo to paragraph/section boundary
  while (start > 0 && lo - start < MAX_BLOCK_LINES / 2) {
    const prev = lines[start - 1]!.trim()
    if (!prev || prev.startsWith('%')) break
    if (BLOCK_BOUNDARY_RE.test(lines[start]!.trim())) break
    start--
    if (BLOCK_BOUNDARY_RE.test(prev)) break
  }

  // Walk downward from hi to paragraph/section boundary
  while (end < lines.length - 1 && end - start < MAX_BLOCK_LINES) {
    const next = lines[end + 1]!.trim()
    if (!next || next.startsWith('%')) break
    if (BLOCK_BOUNDARY_RE.test(next)) break
    end++
  }

  const source = lines.slice(start, end + 1).join('\n').slice(0, MAX_BLOCK_LENGTH)
  if (!source.trim()) return null
  return { source, startLine: start + 1, endLine: end + 1 }
}

/**
 * Maps a plain-text PDF.js selection back onto the exact original LaTeX source span
 * around SyncTeX's `(startLine..endLine)` so math (`$...$`), macros (`\paragraph`, `\textbf`),
 * and references (`\cite`, `\eqref`) are preserved for translation and KaTeX rendering.
 */
export function extractLatexSelectionFromFile(
  filePath: string,
  startLine: number,
  endLine: number,
  selectedText: string,
): PdfTranslationBlock | null {
  if (!fs.existsSync(filePath)) return null
  const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/)
  return extractLatexSelection(lines, startLine, endLine, selectedText)
}

export function extractLatexSelection(
  lines: string[],
  targetStartLine: number,
  targetEndLine: number,
  selectedText: string,
): PdfTranslationBlock | null {
  if (lines.length === 0) return null
  const cleanedSel = normalizePdfSelectionText(selectedText)
  if (!cleanedSel) return extractLatexRange(lines, targetStartLine, targetEndLine)

  const loLine = Math.max(1, Math.min(targetStartLine, targetEndLine))
  const hiLine = Math.max(loLine, Math.max(targetStartLine, targetEndLine))
  const primary = extractLatexRange(lines, loLine, hiLine)
  const selWords = extractProseWords(cleanedSel)
  const longSelWords = selWords.filter(w => w.length >= 3 || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(w))

  if (primary) {
    const primaryAnchors = extractLatexWordAnchors(primary.source)
    const primaryWords = primaryAnchors.map(a => a.word)
    const primaryLongWords = primaryWords.filter(w => w.length >= 3 || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(w))

    if (longSelWords.length >= 3 && primaryLongWords.length > 0) {
      const { selCoverage, candCoverage } = computeBagOverlap(longSelWords, primaryLongWords)
      // Whole-paragraph selection: return exact paragraph source without slicing
      if (selCoverage >= 0.72 && candCoverage >= 0.72) {
        return primary
      }
      // Sub-span within the same paragraph
      if (selCoverage >= 0.6) {
        const sliced = sliceLatexBySelection(primary, primaryAnchors, selWords, longSelWords, cleanedSel, loLine)
        if (sliced) return sliced
      }
    } else if (selWords.length > 0 && primaryWords.length > 0) {
      const { selCoverage } = computeBagOverlap(selWords, primaryWords)
      if (selCoverage >= 0.65) {
        const sliced = sliceLatexBySelection(primary, primaryAnchors, selWords, longSelWords, cleanedSel, loLine)
        if (sliced) return sliced
        if (primary.source.length <= 600) return primary
      }
    } else if (selWords.length === 0) {
      // Pure formula / symbol selection: try matching a math token in the block
      const mathHit = matchPureMathInBlock(primary, cleanedSel)
      if (mathHit) return mathHit
    }
  }

  // Expand search window around SyncTeX lines (handles multi-paragraph selection or slight SyncTeX offset)
  const winStartIdx = Math.max(0, loLine - 1 - 35)
  const winEndIdx = Math.min(lines.length - 1, hiLine - 1 + 35)
  const winBlock: PdfTranslationBlock = {
    source: lines.slice(winStartIdx, winEndIdx + 1).join('\n'),
    startLine: winStartIdx + 1,
    endLine: winEndIdx + 1,
  }
  const winAnchors = extractLatexWordAnchors(winBlock.source)
  if (selWords.length >= 2 && winAnchors.length > 0) {
    const sliced = sliceLatexBySelection(winBlock, winAnchors, selWords, longSelWords, cleanedSel, loLine)
    if (sliced) return sliced
  }

  // Pure formula fallback in expanded window
  if (selWords.length === 0) {
    const mathHit = matchPureMathInBlock(winBlock, cleanedSel)
    if (mathHit) return mathHit
  }

  return null
}

export function tokenizeLatex(source: string): LatexToken[] {
  const tokens: LatexToken[] = []
  let i = 0
  let textBuf = ''

  const flushText = (): void => {
    if (textBuf.length > 0) {
      tokens.push({ kind: 'text', value: textBuf })
      textBuf = ''
    }
  }

  while (i < source.length) {
    const ch = source[i]!

    // Comments
    if (ch === '%' && (i === 0 || source[i - 1] !== '\\')) {
      flushText()
      const nl = source.indexOf('\n', i)
      const end = nl < 0 ? source.length : nl + 1
      tokens.push({ kind: 'comment', value: source.slice(i, end) })
      i = end
      continue
    }

    // Display math $$...$$ or inline $...$
    if (ch === '$') {
      flushText()
      const isDouble = source[i + 1] === '$'
      const delim = isDouble ? '$$' : '$'
      const closeIdx = findClosingMath(source, i + delim.length, delim)
      const end = closeIdx >= 0 ? closeIdx + delim.length : source.length
      tokens.push({ kind: 'math', value: source.slice(i, end) })
      i = end
      continue
    }

    // Backslash commands
    if (ch === '\\') {
      // \(...\) or \[...\]
      if (source[i + 1] === '(' || source[i + 1] === '[') {
        flushText()
        const closeDelim = source[i + 1] === '(' ? '\\)' : '\\]'
        const closeIdx = source.indexOf(closeDelim, i + 2)
        const end = closeIdx >= 0 ? closeIdx + 2 : source.length
        tokens.push({ kind: 'math', value: source.slice(i, end) })
        i = end
        continue
      }

      // Escaped newline or escaped symbol
      if (source[i + 1] === '\\') {
        flushText()
        tokens.push({ kind: 'syntax', value: '\\\\' })
        i += 2
        continue
      }

      const cmdMatch = /^\\([a-zA-Z@]+\*?)/.exec(source.slice(i))
      if (cmdMatch) {
        const cmdName = cmdMatch[1]!
        const afterCmd = i + cmdMatch[0].length

        // Math environment \begin{align}...\end{align}
        if (cmdName === 'begin') {
          const envMatch = /^\s*\{([^}]+)\}/.exec(source.slice(afterCmd))
          if (envMatch && MATH_ENVS.has(envMatch[1]!)) {
            flushText()
            const endTag = `\\end{${envMatch[1]!}}`
            const closeIdx = source.indexOf(endTag, afterCmd + envMatch[0].length)
            const end = closeIdx >= 0 ? closeIdx + endTag.length : source.length
            tokens.push({ kind: 'math', value: source.slice(i, end) })
            i = end
            continue
          }
        }

        // Protected argument commands (\cite{...}, \ref{...}, \label{...}, \includegraphics{...})
        if (PROTECTED_ARG_COMMANDS.has(cmdName)) {
          flushText()
          let cursor = afterCmd
          while (cursor < source.length) {
            while (cursor < source.length && /\s/.test(source[cursor]!)) cursor++
            if (source[cursor] === '[' || source[cursor] === '{') {
              const close = source[cursor] === '[' ? ']' : '}'
              const endBrace = findBalanced(source, cursor, source[cursor]!, close)
              if (endBrace < 0) break
              cursor = endBrace + 1
            } else {
              break
            }
          }
          tokens.push({
            kind: REF_COMMANDS.has(cmdName) ? 'reference' : 'syntax',
            value: source.slice(i, cursor),
          })
          i = cursor
          continue
        }

        flushText()
        tokens.push({ kind: 'syntax', value: cmdMatch[0] })
        i = afterCmd
        continue
      }
    }

    if (ch === '{' || ch === '}' || ch === '&' || ch === '~') {
      flushText()
      tokens.push({ kind: 'syntax', value: ch })
      i++
      continue
    }

    textBuf += ch
    i++
  }

  flushText()
  return tokens
}

export function getLatexTextParts(source: string): string[] {
  return tokenizeLatex(source)
    .filter(t => t.kind === 'text')
    .map(t => trimPart(t.value).core)
    .filter(p => /\p{L}/u.test(p))
}

export function reassembleLatex(source: string, translations: string[]): string {
  let idx = 0
  return tokenizeLatex(source)
    .map(token => {
      if (token.kind !== 'text') return token.value
      const { prefix, core, suffix } = trimPart(token.value)
      if (!/\p{L}/u.test(core)) return token.value
      const translated = translations[idx++] ?? core
      return `${prefix}${translated}${suffix}`
    })
    .join('')
}

export function renderLatexForDisplay(source: string): string {
  return tokenizeLatex(source)
    .map(token => {
      switch (token.kind) {
        case 'text':
        case 'math':
          return token.value
        case 'reference': {
          const arg = /\{([^}]*)\}/.exec(token.value)?.[1]
          return arg ? `[${arg}]` : ''
        }
        case 'syntax':
          return token.value === '&' || token.value === '~' ? ' ' : token.value === '\\\\' ? '\n' : ''
        case 'comment':
          return ''
      }
    })
    .join('')
    .replace(/[ \t\r\n]+/g, ' ')
    .trim()
}

export function renderLatexForOverlayHtml(source: string): string {
  const paragraphs = source
    .split(/\r?\n\s*\r?\n/)
    .map(p => p.trim())
    .filter(Boolean)
  if (paragraphs.length <= 1) {
    return renderRichNodesToHtml(parseLatexRichNodes(source))
  }
  return paragraphs
    .map(p => `<div class="dsh-pdf-tr-p">${renderRichNodesToHtml(parseLatexRichNodes(p))}</div>`)
    .join('')
}

function renderRichNodesToHtml(nodes: LatexRichNode[]): string {
  return nodes
    .map(node => {
      switch (node.type) {
        case 'text':
          return escapeHtml(node.value)
        case 'math':
          return `<span class="dsh-pdf-tr-math${node.display ? ' display' : ''}" data-tex="${escapeAttr(node.tex)}" data-display="${node.display ? '1' : '0'}">${escapeHtml(node.raw)}</span>`
        case 'strong':
          return `<strong>${renderRichNodesToHtml(node.children)}</strong>`
        case 'em':
          return `<em>${renderRichNodesToHtml(node.children)}</em>`
        case 'underline':
          return `<u>${renderRichNodesToHtml(node.children)}</u>`
        case 'smallcaps':
          return `<span style="font-variant:small-caps">${renderRichNodesToHtml(node.children)}</span>`
        case 'heading':
          return `<strong class="dsh-pdf-tr-heading">${renderRichNodesToHtml(node.children)}</strong>`
        case 'code':
          return `<code class="dsh-pdf-tr-code">${escapeHtml(node.value)}</code>`
        case 'ref':
          return `<span class="dsh-pdf-tr-ref">${node.kind === 'eqref' ? `(${escapeHtml(node.label)})` : `[${escapeHtml(node.label)}]`}</span>`
        case 'break':
          return '<br>'
      }
    })
    .join('')
}

export async function translateLatexBlock(
  source: string,
  translationService: TranslationService,
  config: LatexWorkshopConfig,
  options: { sourceLanguage?: string; targetLanguage?: string } = {},
): Promise<{
  translatedLatex: string
  translationText: string
  translationHtml: string
  engine: TranslationEngineName
  cached: boolean
  fallback?: boolean
}> {
  const rawParagraphs = source
    .split(/\r?\n\s*\r?\n/)
    .map(p => p.trim())
    .filter(Boolean)
  const units = (rawParagraphs.length > 0 ? rawParagraphs : [source.trim()])
    .filter(Boolean)
    .map(para => {
      const { protectedText, placeholders } = protectLatexForTranslation(para)
      const normalized = protectedText.replace(/\s+/g, ' ').trim()
      const proseOnly = normalized
        .replace(/\[\[M\d+\]\]/g, '')
        .replace(/\\[a-zA-Z@]+\*?/g, '')
        .replace(/[\s\d.,;:!?()[\]{}+\-*/=<>|~`'"\\]+/g, '')
      return { para, protectedText: normalized, placeholders, hasProse: proseOnly.length > 0 }
    })

  const translatableIndices: number[] = []
  const parts: string[] = []
  units.forEach((u, idx) => {
    if (u.hasProse) {
      translatableIndices.push(idx)
      parts.push(u.protectedText)
    }
  })

  if (parts.length === 0) {
    return {
      translatedLatex: source,
      translationText: renderLatexForDisplay(source),
      translationHtml: renderLatexForOverlayHtml(source),
      engine: config['html.translation.engine'],
      cached: true,
    }
  }

  const res = await translationService.translate(
    {
      parts,
      sourceLanguage: options.sourceLanguage,
      targetLanguage: options.targetLanguage,
    },
    config,
  )

  const outParagraphs = units.map(u => u.para)
  translatableIndices.forEach((unitIdx, partIdx) => {
    const u = units[unitIdx]!
    const translatedPart = res.translatedParts[partIdx]
    if (translatedPart && translatedPart.trim()) {
      outParagraphs[unitIdx] = restoreLatexAfterTranslation(translatedPart, u.placeholders)
    }
  })

  const translatedLatex = outParagraphs.join('\n\n')
  return {
    translatedLatex,
    translationText: renderLatexForDisplay(translatedLatex),
    translationHtml: renderLatexForOverlayHtml(translatedLatex),
    engine: res.engine,
    cached: res.cached,
    fallback: res.fallback,
  }
}

/**
 * Streams translation of a LaTeX source block while preserving math & citation tokens.
 * Trims incomplete trailing `[[M` / `[[R` placeholder stubs during partial streaming updates.
 */
export async function translateLatexBlockStream(
  source: string,
  translationService: TranslationService,
  config: LatexWorkshopConfig,
  options: {
    sourceLanguage?: string
    targetLanguage?: string
    signal?: AbortSignal
    onDelta?: (restoredText: string, info: { engine: TranslationEngineName; fallback?: boolean }) => void
  } = {},
): Promise<{
  translatedLatex: string
  translationText: string
  translationHtml: string
  engine: TranslationEngineName
  cached: boolean
  fallback?: boolean
}> {
  const trimmed = source.trim()
  const { protectedText, placeholders } = protectLatexForTranslation(trimmed)
  const normalized = protectedText.replace(/[ \t]+/g, ' ').trim()
  const proseOnly = normalized
    .replace(/\[\[[MR]\d+\]\]/g, '')
    .replace(/\\[a-zA-Z@]+\*?/g, '')
    .replace(/[\s\d.,;:!?()[\]{}+\-*/=<>|~`'"\\]+/g, '')

  if (!proseOnly) {
    return {
      translatedLatex: trimmed,
      translationText: renderLatexForDisplay(trimmed),
      translationHtml: renderLatexForOverlayHtml(trimmed),
      engine: config['html.translation.engine'],
      cached: true,
    }
  }

  const res = await translationService.translateSingleStream(normalized, config, {
    sourceLanguage: options.sourceLanguage,
    targetLanguage: options.targetLanguage,
    signal: options.signal,
    onDelta: (acc, info) => {
      // Avoid flickering half-typed placeholder tokens like `[[M` or `[[M1` at the tail
      const safeAcc = acc.replace(/\[(?:\[(?:[MR]\d*\]?)?)?$/u, '')
      const restored = restoreLatexAfterTranslation(safeAcc, placeholders)
      options.onDelta?.(restored, info)
    },
  })

  const translatedLatex = restoreLatexAfterTranslation(res.text || normalized, placeholders)
  return {
    translatedLatex,
    translationText: renderLatexForDisplay(translatedLatex),
    translationHtml: renderLatexForOverlayHtml(translatedLatex),
    engine: res.engine,
    cached: res.cached,
    fallback: res.fallback,
  }
}

interface LatexWordAnchor {
  word: string
  start: number
  end: number
  cmdStart?: number
  cmdEnd?: number
}

const WRAPPER_TEXT_COMMANDS = new Set([
  'paragraph', 'subparagraph', 'section', 'subsection', 'subsubsection',
  'textbf', 'textit', 'emph', 'textsl', 'underline', 'textsc', 'texttt',
  'text', 'textrm', 'textsf', 'textnormal', 'mbox', 'hbox', 'caption',
])

function normalizePdfSelectionText(raw: string): string {
  return raw
    .replace(/ﬁ/g, 'fi')
    .replace(/ﬂ/g, 'fl')
    .replace(/ﬃ/g, 'ffi')
    .replace(/ﬄ/g, 'ffl')
    .replace(/ﬀ/g, 'ff')
    .replace(/[−–—]/g, '-')
    // Undo PDF line-wrap hyphenation ("real-\nized" or "real- ized")
    .replace(/([A-Za-z])-\s+([A-Za-z])/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractProseWords(text: string): string[] {
  const words: string[] = []
  const re = /[a-zA-Z]{2,}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    words.push(m[0]!.toLowerCase())
  }
  return words
}

function computeBagOverlap(
  selWords: string[],
  candWords: string[],
): { selCoverage: number; candCoverage: number } {
  if (selWords.length === 0 || candWords.length === 0) {
    return { selCoverage: 0, candCoverage: 0 }
  }
  const candCounts = new Map<string, number>()
  for (const w of candWords) candCounts.set(w, (candCounts.get(w) ?? 0) + 1)
  let matched = 0
  for (const w of selWords) {
    const c = candCounts.get(w) ?? 0
    if (c > 0) {
      matched++
      candCounts.set(w, c - 1)
    }
  }
  return {
    selCoverage: matched / selWords.length,
    candCoverage: matched / candWords.length,
  }
}

function extractLatexWordAnchors(source: string): LatexWordAnchor[] {
  const anchors: LatexWordAnchor[] = []
  const scanRange = (
    from: number,
    to: number,
    enclosingCmd?: { cmdStart: number; cmdEnd: number },
  ): void => {
    let i = from
    const firstAnchorIdx = anchors.length
    while (i < to) {
      const ch = source[i]!
      // Comments
      if (ch === '%' && (i === 0 || source[i - 1] !== '\\')) {
        const nl = source.indexOf('\n', i)
        i = nl < 0 || nl >= to ? to : nl + 1
        continue
      }
      // Math $...$ or $$...$$
      if (ch === '$') {
        const isDouble = source[i + 1] === '$'
        const delim = isDouble ? '$$' : '$'
        const closeIdx = findClosingMath(source, i + delim.length, delim)
        i = closeIdx >= 0 && closeIdx < to ? closeIdx + delim.length : to
        continue
      }
      // Backslash commands
      if (ch === '\\') {
        if (source[i + 1] === '(' || source[i + 1] === '[') {
          const closeDelim = source[i + 1] === '(' ? '\\)' : '\\]'
          const closeIdx = source.indexOf(closeDelim, i + 2)
          i = closeIdx >= 0 && closeIdx < to ? closeIdx + 2 : to
          continue
        }
        const cmdMatch = /^\\([a-zA-Z@]+)(\*?)/.exec(source.slice(i, to))
        if (cmdMatch) {
          const cmd = cmdMatch[1]!
          const afterCmd = i + cmdMatch[0].length
          if (cmd === 'begin') {
            const envMatch = /^\s*\{([^}]+)\}/.exec(source.slice(afterCmd, to))
            if (envMatch && MATH_ENVS.has(envMatch[1]!)) {
              const endTag = `\\end{${envMatch[1]!}}`
              const closeIdx = source.indexOf(endTag, afterCmd + envMatch[0].length)
              i = closeIdx >= 0 && closeIdx < to ? closeIdx + endTag.length : to
              continue
            }
          }
          if (PROTECTED_ARG_COMMANDS.has(cmd)) {
            let cursor = afterCmd
            while (cursor < to) {
              while (cursor < to && /\s/.test(source[cursor]!)) cursor++
              if (source[cursor] === '[' || source[cursor] === '{') {
                const close = source[cursor] === '[' ? ']' : '}'
                const endBrace = findBalanced(source, cursor, source[cursor]!, close)
                if (endBrace < 0 || endBrace >= to) break
                cursor = endBrace + 1
              } else {
                break
              }
            }
            i = cursor
            continue
          }
          if (WRAPPER_TEXT_COMMANDS.has(cmd)) {
            let cursor = afterCmd
            while (cursor < to && /\s/.test(source[cursor]!)) cursor++
            if (source[cursor] === '[') {
              const br = findBalanced(source, cursor, '[', ']')
              if (br >= 0 && br < to) cursor = br + 1
              while (cursor < to && /\s/.test(source[cursor]!)) cursor++
            }
            if (source[cursor] === '{') {
              const closeBrace = findBalanced(source, cursor, '{', '}')
              if (closeBrace >= 0 && closeBrace < to) {
                scanRange(cursor + 1, closeBrace, { cmdStart: i, cmdEnd: closeBrace + 1 })
                i = closeBrace + 1
                continue
              }
            }
          }
          i = afterCmd
          continue
        }
        i += 2
        continue
      }
      // Prose words (ASCII >= 2 chars or CJK character)
      const wordMatch = /^[A-Za-z]{2,}|^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.exec(
        source.slice(i, to),
      )
      if (wordMatch) {
        anchors.push({
          word: wordMatch[0]!.toLowerCase(),
          start: i,
          end: i + wordMatch[0]!.length,
        })
        i += wordMatch[0]!.length
        continue
      }
      i++
    }
    if (enclosingCmd && anchors.length > firstAnchorIdx) {
      anchors[firstAnchorIdx]!.cmdStart = enclosingCmd.cmdStart
      anchors[anchors.length - 1]!.cmdEnd = enclosingCmd.cmdEnd
    }
  }
  scanRange(0, source.length)
  return anchors
}

function sliceLatexBySelection(
  block: PdfTranslationBlock,
  anchors: LatexWordAnchor[],
  selWords: string[],
  longSelWords: string[],
  cleanedSel: string,
  preferredLine: number,
): PdfTranslationBlock | null {
  if (anchors.length === 0 || selWords.length === 0) return null
  // Drop flattened PDF math variable tokens (e.g. `xi`, `hi`, `ai`, `zi`) that never appear in prose
  const candWordSet = new Set(anchors.map(a => a.word))
  const anchorSelWords = selWords.filter(w => candWordSet.has(w))
  if (anchorSelWords.length === 0) return null
  if (longSelWords.length >= 3) {
    const matchedLong = longSelWords.filter(w => candWordSet.has(w)).length
    if (matchedLong / longSelWords.length < 0.6) return null
  }
  const prefixLen = Math.min(5, anchorSelWords.length)
  const suffixLen = Math.min(5, anchorSelWords.length)
  const prefix = anchorSelWords.slice(0, prefixLen)
  const suffix = anchorSelWords.slice(anchorSelWords.length - suffixLen)

  const scorePrefixAt = (idx: number): number => {
    let hits = 0
    let cursor = idx
    for (const pw of prefix) {
      let found = false
      for (let look = 0; look <= 2 && cursor + look < anchors.length; look++) {
        if (anchors[cursor + look]!.word === pw) {
          hits++
          cursor = cursor + look + 1
          found = true
          break
        }
      }
      if (!found) cursor++
    }
    return hits / prefix.length
  }

  const scoreSuffixEndingAt = (endIdx: number): number => {
    let hits = 0
    let cursor = endIdx
    for (let k = suffix.length - 1; k >= 0; k--) {
      const sw = suffix[k]!
      let found = false
      for (let look = 0; look <= 2 && cursor - look >= 0; look++) {
        if (anchors[cursor - look]!.word === sw) {
          hits++
          cursor = cursor - look - 1
          found = true
          break
        }
      }
      if (!found) cursor--
    }
    return hits / suffix.length
  }

  const startCandidates: Array<{ idx: number; score: number }> = []
  for (let i = 0; i < anchors.length; i++) {
    const s = scorePrefixAt(i)
    if (s >= 0.6) startCandidates.push({ idx: i, score: s })
  }
  if (startCandidates.length === 0) return null

  const endCandidates: Array<{ idx: number; score: number }> = []
  for (let i = 0; i < anchors.length; i++) {
    const s = scoreSuffixEndingAt(i)
    if (s >= 0.6) endCandidates.push({ idx: i, score: s })
  }
  if (endCandidates.length === 0) return null

  let bestPair: { startIdx: number; endIdx: number; score: number } | null = null
  for (const sc of startCandidates) {
    for (const ec of endCandidates) {
      if (ec.idx < sc.idx) continue
      const spanLen = ec.idx - sc.idx + 1
      if (spanLen > anchorSelWords.length * 1.9 + 12) continue
      const spanWords = anchors.slice(sc.idx, ec.idx + 1).map(a => a.word)
      const { selCoverage, candCoverage } = computeBagOverlap(anchorSelWords, spanWords)
      if (selCoverage < 0.6 || candCoverage < 0.55) continue
      const startLineOfCand = block.startLine + countNewlines(block.source, anchors[sc.idx]!.start)
      const lineDistPenalty = Math.min(0.12, Math.abs(startLineOfCand - preferredLine) * 0.004)
      const total = sc.score * 0.25 + ec.score * 0.25 + selCoverage * 0.28 + candCoverage * 0.22 - lineDistPenalty
      if (!bestPair || total > bestPair.score) {
        bestPair = { startIdx: sc.idx, endIdx: ec.idx, score: total }
      }
    }
  }
  if (!bestPair) return null

  const startAnchor = anchors[bestPair.startIdx]!
  const endAnchor = anchors[bestPair.endIdx]!
  let rawStart = startAnchor.cmdStart ?? startAnchor.start
  let rawEnd = endAnchor.cmdEnd ?? endAnchor.end

  // Extend backward to include a leading inline math expression if selection begins before first matched prose word
  const lowerSel = cleanedSel.toLowerCase()
  const firstAnchorPos = lowerSel.indexOf(startAnchor.word)
  if (firstAnchorPos > 0 && /[a-z0-9]/i.test(cleanedSel.slice(0, firstAnchorPos))) {
    const before = block.source.slice(0, rawStart)
    const leadingMath = /(\$[^$\n]+\$|\\\([^)]+\\\))\s*$/.exec(before)
    if (leadingMath) {
      rawStart -= leadingMath[0].length
    }
  }

  // Extend forward to include trailing inline math/ref and/or closing punctuation after last matched prose word
  const after = block.source.slice(rawEnd)
  const lastAnchorPos = lowerSel.lastIndexOf(endAnchor.word)
  const trailingTail = lastAnchorPos >= 0
    ? cleanedSel.slice(lastAnchorPos + endAnchor.word.length).trim()
    : ''
  if (trailingTail && /[A-Za-z0-9]/.test(trailingTail)) {
    const trailingMath = /^\s*(\$[^$\n]+\$|\\\([^)]+\\\)|\\(?:eqref|ref|cite[a-z]*)\{[^}]+\})([.,;:!?)]*)/.exec(after)
    if (trailingMath) {
      rawEnd += trailingMath[0].length
    }
  } else {
    const trailingPunct = /^[.,;:!?)\]}'"]+/.exec(after)
    if (trailingPunct) {
      // Only include a closing `}` if it closes an unmatched `{` inside our slice
      const sliceSoFar = block.source.slice(rawStart, rawEnd)
      let extra = trailingPunct[0]!
      if (extra.includes('}') && countUnmatchedOpenBraces(sliceSoFar) <= 0) {
        extra = extra.replace(/\}+/g, '')
      }
      rawEnd += extra.length
    }
  }

  const slicedSource = block.source.slice(rawStart, rawEnd).trim()
  if (!slicedSource) return null
  const startLine = block.startLine + countNewlines(block.source, rawStart)
  const endLine = block.startLine + countNewlines(block.source, Math.max(rawStart, rawEnd - 1))
  return { source: slicedSource, startLine, endLine }
}

function matchPureMathInBlock(block: PdfTranslationBlock, cleanedSel: string): PdfTranslationBlock | null {
  const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')
  const target = norm(cleanedSel)
  if (target.length < 2) return null
  const mathRe = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<!\\)\$[^$\n]+\$/g
  let m: RegExpExecArray | null
  while ((m = mathRe.exec(block.source)) !== null) {
    const raw = m[0]!
    const stripped = norm(raw.replace(/\\[a-zA-Z]+/g, ''))
    if (stripped === target || (stripped.length >= 3 && (stripped.includes(target) || target.includes(stripped)))) {
      const startLine = block.startLine + countNewlines(block.source, m.index)
      const endLine = block.startLine + countNewlines(block.source, m.index + raw.length - 1)
      return { source: raw, startLine, endLine }
    }
  }
  return null
}

function countNewlines(text: string, upto: number): number {
  let count = 0
  const limit = Math.min(text.length, Math.max(0, upto))
  for (let i = 0; i < limit; i++) {
    if (text[i] === '\n') count++
  }
  return count
}

function countUnmatchedOpenBraces(text: string): number {
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') {
      i++
      continue
    }
    if (text[i] === '{') depth++
    else if (text[i] === '}') depth--
  }
  return depth
}

function trimPart(value: string): { prefix: string; core: string; suffix: string } {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(value)
  return m ? { prefix: m[1]!, core: m[2]!, suffix: m[3]! } : { prefix: '', core: value, suffix: '' }
}

function findClosingMath(source: string, from: number, delim: string): number {
  for (let i = from; i < source.length; i++) {
    if (source[i] === '\\') {
      i++
      continue
    }
    if (source.startsWith(delim, i)) return i
  }
  return -1
}

function findBalanced(source: string, openIdx: number, open: string, close: string): number {
  let depth = 0
  for (let i = openIdx; i < source.length; i++) {
    if (source[i] === '\\') {
      i++
      continue
    }
    if (source[i] === open) depth++
    else if (source[i] === close) {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}
