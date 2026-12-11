/**
 * Headless port of LaTeX-Workshop Plus `src/compile/pandoc.ts`.
 * Sanitizes conference-specific LaTeX preambles (AAAI, ICML, unsupported packages/commands)
 * into a temporary copy before invoking Pandoc for HTML5 preview.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { LatexToolConfig } from '../../shared/types.js'

const PANDOC_COMPATIBLE_PACKAGES = new Set([
  'amsfonts',
  'amsmath',
  'amssymb',
  'amsthm',
  'array',
  'booktabs',
  'color',
  'graphicx',
  'graphics',
  'hyperref',
  'longtable',
  'mathtools',
  'natbib',
  'subcaption',
  'subfig',
  'url',
  'xcolor',
])

export function stripLatexComments(text: string): string {
  return text.replace(/(^|[^\\])%.*$/gm, '$1')
}

export function preparePandocInput(
  tool: LatexToolConfig,
  cwd: string,
  rootFile: string,
): { tool: LatexToolConfig; cleanup: () => void } {
  if (!isPandocTool(tool)) {
    return { tool, cleanup: () => undefined }
  }
  const args = tool.args ?? []
  const rootPath = path.resolve(rootFile)
  const inputIndex = findRootInputArgument(args, cwd, rootPath)
  if (inputIndex < 0 || !fs.existsSync(rootPath)) {
    return { tool, cleanup: () => undefined }
  }

  const original = fs.readFileSync(rootPath, 'utf-8')
  const sanitized = sanitizePandocLatex(original)
  if (sanitized === original) {
    return { tool, cleanup: () => undefined }
  }

  const tmpBase = path.join(os.tmpdir(), 'dsh-latex-workshop')
  fs.mkdirSync(tmpBase, { recursive: true })
  const tmpDir = fs.mkdtempSync(path.join(tmpBase, 'pandoc-'))
  const tmpFile = path.join(tmpDir, `${path.basename(rootPath, path.extname(rootPath))}.tex`)
  fs.writeFileSync(tmpFile, sanitized, 'utf-8')

  const preparedArgs = [...args]
  preparedArgs[inputIndex] = tmpFile

  return {
    tool: { ...tool, args: preparedArgs },
    cleanup: () => {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      } catch {
        // Best-effort cleanup of temp pandoc input directory.
      }
    },
  }
}

export function sanitizePandocLatex(content: string): string {
  let sanitized = content
    .replace(/\\ifdefined\s*\\aaaianonymous\b[\s\S]*?\\else[\s\S]*?\\fi/g, sanitizeAaaiConditional)
    .replace(/\\ifdefined\s*\\aaaianonymous\b[\s\S]*?\\fi/g, sanitizeAaaiConditional)
    .replace(/^[ \t]*\\documentclass\s*(?:\[[^\]]*\]\s*)?\{\s*aaai20\d{2}\s*\}[^\S\r\n]*(?:%.*)?$/gm, '\\documentclass{article}')
    .replace(/^[ \t]*\\(?:urlstyle|frenchspacing)\b[^\r\n]*(?:\r?\n|$)/gm, '')
    .replace(/\\affiliations\s*\{/g, '\\date{')
  sanitized = sanitizeUsepackageLines(sanitized)
  sanitized = addIcmlTitleMetadata(sanitized)
  return removeLatexCommandInvocations(sanitized, ['DeclareCaptionStyle', 'lstset', 'floatstyle', 'newfloat', 'floatname'])
}

function addIcmlTitleMetadata(content: string): string {
  const document = /^[ \t]*\\begin\s*\{document\}/m.exec(content)
  if (!document) return content

  const preamble = content.slice(0, document.index)
  if (/(?:^|[^\\])\\title\s*\{/.test(stripLatexComments(preamble))) {
    return content
  }

  const body = content.slice(document.index)
  const uncommented = stripLatexComments(body)
  const title = /(?:^[ \t]*|\\twocolumn\s*\[\s*)\\icmltitle\s*(?=\{)/m.exec(uncommented)
  if (!title) return content

  const open = title.index + title[0].length
  const close = findMatchingDelimiter(uncommented, open, '{', '}')
  const titleText = close >= 0 ? uncommented.slice(open + 1, close) : ''
  if (close < 0 || !titleText.trim()) return content

  return `${preamble}\\title{${titleText}}\n${body}`
}

function isPandocTool(tool: LatexToolConfig): boolean {
  return path.basename(tool.command).toLowerCase() === 'pandoc'
}

function findRootInputArgument(args: string[], cwd: string, rootPath: string): number {
  return args.findIndex(arg => {
    const cleaned = arg.replace(/^['"]|['"]$/g, '')
    return (
      path.resolve(cwd, cleaned) === rootPath ||
      path.resolve(path.dirname(rootPath), cleaned) === rootPath ||
      path.resolve(cleaned) === rootPath
    )
  })
}

function sanitizeAaaiConditional(block: string): string {
  if (/\\(?:usepackage|documentclass)\s*(?:\[[^\]]*\]\s*)?\{\s*aaai20\d{2}\s*\}/.test(block)) {
    return ''
  }
  if (/\\author\s*\{/.test(block) && /\\affiliations\s*\{/.test(block)) {
    return '\\author{Anonymous Submission}'
  }
  return block
}

function sanitizeUsepackageLines(content: string): string {
  return content.replace(
    /^([ \t]*)\\usepackage\s*(\[[^\]]*\]\s*)?\{([^}]*)\}[^\S\r\n]*(?:%.*)?$/gm,
    (_match: string, indent: string, options: string | undefined, packageList: string) => {
      const packages = packageList.split(',').map(pkg => pkg.trim()).filter(Boolean)
      const compatible = packages.filter(pkg => PANDOC_COMPATIBLE_PACKAGES.has(pkg.toLowerCase()))
      if (compatible.length === 0) return ''
      return `${indent}\\usepackage${options ?? ''}{${compatible.join(',')}}`
    },
  )
}

function removeLatexCommandInvocations(content: string, commands: string[]): string {
  const pattern = new RegExp(`^[ \\t]*\\\\(?:${commands.join('|')})\\b`, 'gm')
  let result = ''
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(content)) !== null) {
    result += content.slice(lastIndex, match.index)
    let end = consumeLatexCommandArguments(content, pattern.lastIndex)
    while (end < content.length && /[ \t]/.test(content[end]!)) end++
    if (content[end] === '\r' && content[end + 1] === '\n') end += 2
    else if (content[end] === '\n') end += 1
    lastIndex = end
    pattern.lastIndex = end
  }
  return result + content.slice(lastIndex)
}

function consumeLatexCommandArguments(content: string, index: number): number {
  let cursor = index
  let consumed = false
  while (cursor < content.length) {
    while (cursor < content.length && /[ \t\r\n]/.test(content[cursor]!)) cursor++
    const ch = content[cursor]
    if (ch !== '{' && ch !== '[') break
    const close = ch === '{' ? '}' : ']'
    const next = findMatchingDelimiter(content, cursor, ch, close)
    if (next < 0) break
    cursor = next + 1
    consumed = true
  }
  if (consumed) return cursor
  const newline = content.indexOf('\n', index)
  return newline < 0 ? content.length : newline
}

function findMatchingDelimiter(content: string, openIndex: number, open: string, close: string): number {
  let depth = 0
  for (let i = openIndex; i < content.length; i++) {
    if (content[i] === '\\') {
      i++
      continue
    }
    if (content[i] === open) depth++
    else if (content[i] === close) {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}
