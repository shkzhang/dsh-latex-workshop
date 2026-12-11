/**
 * Headless port of LaTeX-Workshop Plus `src/preview/pdftranslation.ts`.
 * Extracts logical LaTeX source blocks around a SyncTeX target line,
 * tokenizes math/references/comments so only prose is translated,
 * and reassembles both translated LaTeX and clean HTML for PDF overlay popups.
 */
import * as fs from 'node:fs'
import { parseLatexRichNodes, type LatexRichNode } from '../../shared/latex-rich-text.js'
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
  if (lines.length === 0) return null
  const clamped = Math.max(0, Math.min(lines.length - 1, targetLine - 1))
  let start = clamped
  let end = clamped

  // Walk upward to paragraph/section boundary
  while (start > 0 && clamped - start < MAX_BLOCK_LINES / 2) {
    const prev = lines[start - 1]!.trim()
    if (!prev || prev.startsWith('%')) break
    if (BLOCK_BOUNDARY_RE.test(lines[start]!.trim())) break
    start--
    if (BLOCK_BOUNDARY_RE.test(prev)) break
  }

  // Walk downward to paragraph/section boundary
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
  return renderRichNodesToHtml(parseLatexRichNodes(source))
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
  const parts = getLatexTextParts(source)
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
  const translatedLatex = reassembleLatex(source, res.translatedParts)
  return {
    translatedLatex,
    translationText: renderLatexForDisplay(translatedLatex),
    translationHtml: renderLatexForOverlayHtml(translatedLatex),
    engine: res.engine,
    cached: res.cached,
    fallback: res.fallback,
  }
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
