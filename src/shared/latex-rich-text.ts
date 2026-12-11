/**
 * Shared LaTeX rich-text parser, translation math protector/restorer, and Pandoc HTML
 * math-source annotator used across LaTeX selection translation, HTML bilingual
 * translation, and PDF overlay translation.
 */

export type LatexRichNode =
  | { type: 'text'; value: string }
  | { type: 'math'; tex: string; display: boolean; raw: string }
  | { type: 'strong'; children: LatexRichNode[] }
  | { type: 'em'; children: LatexRichNode[] }
  | { type: 'underline'; children: LatexRichNode[] }
  | { type: 'smallcaps'; children: LatexRichNode[] }
  | { type: 'heading'; children: LatexRichNode[] }
  | { type: 'code'; value: string }
  | { type: 'ref'; label: string; kind: 'cite' | 'eqref' | 'ref' }
  | { type: 'break' }

const MATH_ENVS = new Set([
  'align', 'align*', 'alignat', 'alignat*', 'flalign', 'flalign*',
  'equation', 'equation*', 'gather', 'gather*', 'multline', 'multline*',
  'displaymath', 'math', 'eqnarray', 'eqnarray*',
])

const CITE_COMMANDS = new Set([
  'cite', 'citet', 'citep', 'citeauthor', 'citeyear', 'parencite', 'textcite', 'citealp', 'citealt',
])

const REF_COMMANDS = new Set([
  'ref', 'pageref', 'eqref', 'autoref', 'cref', 'Cref',
])

const PROTECTED_COMMANDS = new Set([
  ...CITE_COMMANDS,
  ...REF_COMMANDS,
  'label', 'url', 'path',
])

const STYLE_COMMAND_NODE: Record<string, 'strong' | 'em' | 'underline' | 'smallcaps' | 'heading'> = {
  textbf: 'strong',
  bf: 'strong',
  emph: 'em',
  textit: 'em',
  textsl: 'em',
  underline: 'underline',
  textsc: 'smallcaps',
  section: 'heading',
  subsection: 'heading',
  subsubsection: 'heading',
  paragraph: 'heading',
  subparagraph: 'heading',
}

const TRANSPARENT_TEXT_COMMANDS = new Set([
  'text', 'textrm', 'textsf', 'mbox', 'hbox', 'textnormal', 'mathrm',
])

const CODE_COMMANDS = new Set(['texttt', 'url', 'path'])

const SILENT_NOARG_COMMANDS = new Set([
  'noindent', 'centering', 'raggedright', 'raggedleft',
  'medskip', 'smallskip', 'bigskip', 'hfill', 'vfill',
  'protect', 'xspace', 'clearpage', 'newpage', 'pagebreak',
  'allowbreak', 'strut', 'normalsize', 'small', 'footnotesize',
  'scriptsize', 'tiny', 'large', 'Large', 'LARGE', 'huge', 'Huge',
])

const SILENT_ONEARG_COMMANDS = new Set([
  'vspace', 'hspace', 'phantom', 'hphantom', 'vphantom', 'pagestyle', 'thispagestyle',
])

const ESCAPED_LITERALS: Record<string, string> = {
  '%': '%',
  '&': '&',
  '_': '_',
  '#': '#',
  '$': '$',
  '{': '{',
  '}': '}',
  ',': '\u2009',
  ';': '\u2005',
  ':': '\u2005',
  '!': '',
  ' ': ' ',
}

/**
 * Strips outer TeX math delimiters (`$$...$$`, `$...$`, `\[...\]`, `\(...\)`)
 * and normalizes `\begin{equation|align|...}` environments for KaTeX rendering.
 */
export function extractKatexSource(rawMath: string): { tex: string; display: boolean } {
  const trimmed = rawMath.trim()
  if (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length >= 4) {
    return { tex: trimmed.slice(2, -2).trim(), display: true }
  }
  if (trimmed.startsWith('\\[') && trimmed.endsWith('\\]') && trimmed.length >= 4) {
    return { tex: trimmed.slice(2, -2).trim(), display: true }
  }
  if (trimmed.startsWith('\\(') && trimmed.endsWith('\\)') && trimmed.length >= 4) {
    return { tex: trimmed.slice(2, -2).trim(), display: false }
  }
  if (trimmed.startsWith('$') && trimmed.endsWith('$') && trimmed.length >= 2) {
    return { tex: trimmed.slice(1, -1).trim(), display: false }
  }
  const envMatch = /^\\begin\{([a-zA-Z*]+)\}([\s\S]*)\\end\{\1\}$/.exec(trimmed)
  if (envMatch) {
    const env = envMatch[1]!
    const inner = envMatch[2]!.replace(/\\label\{[^}]*\}/g, '').trim()
    return normalizeMathEnvForKatex(env, inner)
  }
  return { tex: trimmed, display: false }
}

function normalizeMathEnvForKatex(env: string, inner: string): { tex: string; display: boolean } {
  if (env === 'math') {
    return { tex: inner, display: false }
  }
  if (env === 'equation' || env === 'equation*' || env === 'displaymath') {
    return { tex: inner, display: true }
  }
  if (env === 'align' || env === 'align*' || env === 'flalign' || env === 'flalign*') {
    return { tex: `\\begin{aligned}\n${inner}\n\\end{aligned}`, display: true }
  }
  if (env === 'alignat' || env === 'alignat*') {
    return { tex: `\\begin{alignedat}${inner}\\end{alignedat}`, display: true }
  }
  if (env === 'gather' || env === 'gather*' || env === 'multline' || env === 'multline*') {
    return { tex: `\\begin{gathered}\n${inner}\n\\end{gathered}`, display: true }
  }
  if (env === 'eqnarray' || env === 'eqnarray*') {
    const cleaned = inner.replace(/&\s*([=<>≤≥≈~\\a-zA-Z]+)\s*&/g, '&$1 ')
    return { tex: `\\begin{aligned}\n${cleaned}\n\\end{aligned}`, display: true }
  }
  return { tex: `\\begin{${env}}${inner}\\end{${env}}`, display: true }
}

/**
 * Parses LaTeX text (including translated academic text with preserved LaTeX math
 * and inline formatting commands) into a clean rich node tree for rendering.
 */
export function parseLatexRichNodes(source: string): LatexRichNode[] {
  const nodes: LatexRichNode[] = []
  let textBuf = ''
  let i = 0

  const flushText = (): void => {
    if (!textBuf) return
    const normalized = textBuf
      .replace(/``/g, '“')
      .replace(/''/g, '”')
      .replace(/---/g, '—')
      .replace(/--/g, '–')
    const prev = nodes[nodes.length - 1]
    if (prev && prev.type === 'text') {
      prev.value += normalized
    } else {
      nodes.push({ type: 'text', value: normalized })
    }
    textBuf = ''
  }

  while (i < source.length) {
    const ch = source[i]!

    // Line comments (unescaped %)
    if (ch === '%' && (i === 0 || source[i - 1] !== '\\')) {
      const nl = source.indexOf('\n', i)
      i = nl < 0 ? source.length : nl + 1
      continue
    }

    // Non-breaking space ~
    if (ch === '~') {
      textBuf += '\u00A0'
      i++
      continue
    }

    // Markdown **bold** fallback (when an AI translator converts \textbf{...} to **...**)
    if (ch === '*' && source[i + 1] === '*' && source[i + 2] && !/\s/.test(source[i + 2]!)) {
      const closeIdx = source.indexOf('**', i + 2)
      if (closeIdx > i + 2 && !source.slice(i + 2, closeIdx).includes('\n\n')) {
        flushText()
        nodes.push({ type: 'strong', children: parseLatexRichNodes(source.slice(i + 2, closeIdx)) })
        i = closeIdx + 2
        continue
      }
    }

    // Display math $$...$$ or inline math $...$
    if (ch === '$') {
      const isDouble = source[i + 1] === '$'
      const delim = isDouble ? '$$' : '$'
      const closeIdx = findClosingMathDelim(source, i + delim.length, delim, !isDouble)
      if (closeIdx >= 0) {
        flushText()
        const raw = source.slice(i, closeIdx + delim.length)
        const inner = source.slice(i + delim.length, closeIdx).trim()
        nodes.push({ type: 'math', tex: inner, display: isDouble, raw })
        i = closeIdx + delim.length
        continue
      }
      textBuf += ch
      i++
      continue
    }

    // Backslash constructs
    if (ch === '\\') {
      const next = source[i + 1]
      if (next === undefined) {
        textBuf += '\\'
        i++
        continue
      }

      // \( ... \) or \[ ... \]
      if (next === '(' || next === '[') {
        const display = next === '['
        const closeDelim = display ? '\\]' : '\\)'
        const closeIdx = source.indexOf(closeDelim, i + 2)
        if (closeIdx >= 0) {
          flushText()
          const raw = source.slice(i, closeIdx + 2)
          const inner = source.slice(i + 2, closeIdx).trim()
          nodes.push({ type: 'math', tex: inner, display, raw })
          i = closeIdx + 2
          continue
        }
      }

      // Line break \\ or \\[6pt]
      if (next === '\\') {
        flushText()
        let end = i + 2
        if (source[end] === '*') end++
        if (source[end] === '[') {
          const closeBr = findBalancedDelim(source, end, '[', ']')
          if (closeBr >= 0) end = closeBr + 1
        }
        nodes.push({ type: 'break' })
        i = end
        continue
      }

      // Escaped single-character literal (\%, \&, \_, \$, etc.)
      if (Object.prototype.hasOwnProperty.call(ESCAPED_LITERALS, next)) {
        textBuf += ESCAPED_LITERALS[next]!
        i += 2
        continue
      }

      // Control sequence \commandName
      const cmdMatch = /^\\([a-zA-Z]+)(\*?)/.exec(source.slice(i))
      if (cmdMatch) {
        const cmd = cmdMatch[1]!
        const afterCmd = i + cmdMatch[0].length

        // \begin{env} ... \end{env}
        if (cmd === 'begin') {
          const envRead = readBraceArg(source, afterCmd)
          if (envRead) {
            const envName = envRead.content.trim()
            if (MATH_ENVS.has(envName)) {
              const endTag = `\\end{${envName}}`
              const endIdx = source.indexOf(endTag, envRead.endIndex)
              if (endIdx >= 0) {
                flushText()
                const raw = source.slice(i, endIdx + endTag.length)
                const inner = source.slice(envRead.endIndex, endIdx).replace(/\\label\{[^}]*\}/g, '').trim()
                const { tex, display } = normalizeMathEnvForKatex(envName, inner)
                nodes.push({ type: 'math', tex, display, raw })
                i = endIdx + endTag.length
                continue
              }
            }
            // Non-math \begin{itemize} / \begin{quote} etc. -> skip wrapper tag, keep body
            let skipTo = envRead.endIndex
            if (source[skipTo] === '[') {
              const br = findBalancedDelim(source, skipTo, '[', ']')
              if (br >= 0) skipTo = br + 1
            }
            i = skipTo
            continue
          }
        }
        if (cmd === 'end') {
          const envRead = readBraceArg(source, afterCmd)
          if (envRead) {
            i = envRead.endIndex
            continue
          }
        }

        // \label{...} -> omit in rendered translation
        if (cmd === 'label') {
          const arg = readBraceArg(source, afterCmd)
          if (arg) {
            i = arg.endIndex
            continue
          }
        }

        // \item or \item[Label]
        if (cmd === 'item') {
          let cursor = skipHorizontalWs(source, afterCmd)
          if (source[cursor] === '[') {
            const br = findBalancedDelim(source, cursor, '[', ']')
            if (br >= 0) {
              const label = source.slice(cursor + 1, br).trim()
              textBuf += `${label ? `[${label}] ` : '• '}`
              i = br + 1
              continue
            }
          }
          textBuf += '• '
          i = afterCmd
          continue
        }

        // Citations & cross-references
        if (CITE_COMMANDS.has(cmd) || REF_COMMANDS.has(cmd)) {
          let cursor = afterCmd
          while (cursor < source.length) {
            const wsEnd = skipHorizontalWs(source, cursor)
            if (source[wsEnd] === '[') {
              const br = findBalancedDelim(source, wsEnd, '[', ']')
              if (br >= 0) {
                cursor = br + 1
                continue
              }
            }
            break
          }
          const arg = readBraceArg(source, cursor)
          if (arg) {
            flushText()
            const kind = CITE_COMMANDS.has(cmd) ? 'cite' : cmd === 'eqref' ? 'eqref' : 'ref'
            nodes.push({ type: 'ref', kind, label: arg.content.trim() })
            i = arg.endIndex
            continue
          }
        }

        // Code commands: \texttt{...}, \url{...}, \path{...}
        if (CODE_COMMANDS.has(cmd)) {
          const arg = readBraceArg(source, afterCmd)
          if (arg) {
            flushText()
            nodes.push({ type: 'code', value: arg.content })
            i = arg.endIndex
            continue
          }
        }

        // Styled text commands: \textbf{...}, \emph{...}, \section*{...}, etc.
        const styleKind = STYLE_COMMAND_NODE[cmd]
        if (styleKind) {
          let cursor = afterCmd
          const wsEnd = skipHorizontalWs(source, cursor)
          if (source[wsEnd] === '[') {
            const br = findBalancedDelim(source, wsEnd, '[', ']')
            if (br >= 0) cursor = br + 1
          }
          const arg = readBraceArg(source, cursor)
          if (arg) {
            flushText()
            nodes.push({ type: styleKind, children: parseLatexRichNodes(arg.content) })
            i = arg.endIndex
            continue
          }
        }

        // Transparent text commands: \text{...}, \textrm{...}, \mbox{...}
        if (TRANSPARENT_TEXT_COMMANDS.has(cmd)) {
          const arg = readBraceArg(source, afterCmd)
          if (arg) {
            flushText()
            nodes.push(...parseLatexRichNodes(arg.content))
            i = arg.endIndex
            continue
          }
        }

        // Common LaTeX text symbols & layout commands outside math
        if (cmd === 'ldots' || cmd === 'dots') {
          textBuf += '…'
          i = afterCmd
          continue
        }
        if (cmd === 'S') {
          textBuf += '§'
          i = afterCmd
          continue
        }
        if (cmd === 'newline' || cmd === 'par') {
          flushText()
          nodes.push({ type: 'break' })
          i = afterCmd
          continue
        }
        if (cmd === 'quad' || cmd === 'qquad') {
          textBuf += ' '
          i = afterCmd
          continue
        }
        if (cmd === 'footnote') {
          const arg = readBraceArg(source, afterCmd)
          if (arg) {
            flushText()
            nodes.push({ type: 'text', value: ' (' })
            nodes.push({ type: 'em', children: parseLatexRichNodes(arg.content) })
            nodes.push({ type: 'text', value: ')' })
            i = arg.endIndex
            continue
          }
        }
        if (SILENT_ONEARG_COMMANDS.has(cmd)) {
          const arg = readBraceArg(source, afterCmd)
          if (arg) {
            i = arg.endIndex
            continue
          }
        }
        if (SILENT_NOARG_COMMANDS.has(cmd)) {
          i = skipHorizontalWs(source, afterCmd)
          continue
        }
      }
    }

    textBuf += ch
    i++
  }

  flushText()
  return nodes
}

/**
 * Replaces LaTeX math spans and reference/citation commands with opaque placeholders
 * (`[[M0]]`, `[[M1]]`, ...) prior to translation so Google, Microsoft, AI, and DSH LLM
 * engines never corrupt formulas or macro names.
 */
export function protectLatexForTranslation(source: string): {
  protectedText: string
  placeholders: string[]
} {
  const placeholders: string[] = []
  let out = ''
  let i = 0

  const pushPlaceholder = (raw: string): void => {
    const idx = placeholders.length
    placeholders.push(raw)
    out += `[[M${idx}]]`
  }

  while (i < source.length) {
    const ch = source[i]!

    // Comments: strip before sending to translator so comments never leak into output
    if (ch === '%' && (i === 0 || source[i - 1] !== '\\')) {
      const nl = source.indexOf('\n', i)
      if (nl < 0) {
        i = source.length
      } else {
        out += '\n'
        i = nl + 1
      }
      continue
    }

    // $$...$$ or $...$
    if (ch === '$') {
      const isDouble = source[i + 1] === '$'
      const delim = isDouble ? '$$' : '$'
      const closeIdx = findClosingMathDelim(source, i + delim.length, delim, !isDouble)
      if (closeIdx >= 0) {
        pushPlaceholder(source.slice(i, closeIdx + delim.length))
        i = closeIdx + delim.length
        continue
      }
    }

    if (ch === '\\') {
      const next = source[i + 1]
      if (next === '(' || next === '[') {
        const closeDelim = next === '[' ? '\\]' : '\\)'
        const closeIdx = source.indexOf(closeDelim, i + 2)
        if (closeIdx >= 0) {
          pushPlaceholder(source.slice(i, closeIdx + 2))
          i = closeIdx + 2
          continue
        }
      }

      const cmdMatch = /^\\([a-zA-Z]+)(\*?)/.exec(source.slice(i))
      if (cmdMatch) {
        const cmd = cmdMatch[1]!
        const afterCmd = i + cmdMatch[0].length

        if (cmd === 'begin') {
          const envRead = readBraceArg(source, afterCmd)
          if (envRead && MATH_ENVS.has(envRead.content.trim())) {
            const endTag = `\\end{${envRead.content.trim()}}`
            const endIdx = source.indexOf(endTag, envRead.endIndex)
            if (endIdx >= 0) {
              pushPlaceholder(source.slice(i, endIdx + endTag.length))
              i = endIdx + endTag.length
              continue
            }
          }
        }

        if (PROTECTED_COMMANDS.has(cmd)) {
          let cursor = afterCmd
          while (cursor < source.length) {
            const wsEnd = skipHorizontalWs(source, cursor)
            if (source[wsEnd] === '[') {
              const br = findBalancedDelim(source, wsEnd, '[', ']')
              if (br >= 0) {
                cursor = br + 1
                continue
              }
            }
            break
          }
          const arg = readBraceArg(source, cursor)
          if (arg) {
            pushPlaceholder(source.slice(i, arg.endIndex))
            i = arg.endIndex
            continue
          }
        }
      }
    }

    out += ch
    i++
  }

  return { protectedText: out, placeholders }
}

/**
 * Restores `[[M0]]` placeholders (tolerating accidental spaces, lowercase, or fullwidth
 * CJK brackets introduced by translation engines).
 */
export function restoreLatexAfterTranslation(translated: string, placeholders: string[]): string {
  if (placeholders.length === 0) return translated
  return translated.replace(
    /(?:\[\s*\[|【\s*【|\[\s*【|【\s*\[)\s*[Mm]\s*_?\s*(\d+)\s*(?:\]\s*\]|】\s*】|】\s*\]|\]\s*】)/g,
    (match, numStr: string) => {
      const idx = Number.parseInt(numStr, 10)
      return idx >= 0 && idx < placeholders.length ? placeholders[idx]! : match
    },
  )
}

/**
 * Server-side Pandoc HTML helper: stamps `data-dsh-tex="..."` on every
 * `<span class="math inline">` / `<span class="math display">` element BEFORE
 * MathJax transforms the DOM, ensuring HTML bilingual translation always has
 * lossless access to the original TeX source (and can render offline via KaTeX).
 */
export function annotateHtmlMathSources(html: string): string {
  return html.replace(
    /<span\b([^>]*\bclass\s*=\s*(?:"[^"]*\bmath\b[^"]*"|'[^']*\bmath\b[^']*')[^>]*)>([\s\S]*?)<\/span>/gi,
    (full, attrs: string, inner: string) => {
      if (/\bdata-dsh-tex\s*=/i.test(attrs)) return full
      const decoded = decodeHtmlEntities(inner).trim()
      const { tex } = extractKatexSource(decoded)
      if (!tex) return full
      return `<span${attrs} data-dsh-tex="${escapeHtmlAttr(tex)}">${inner}</span>`
    },
  )
}

function findClosingMathDelim(source: string, from: number, delim: string, singleLineParagraph: boolean): number {
  for (let i = from; i < source.length; i++) {
    const ch = source[i]!
    if (ch === '\\') {
      i++
      continue
    }
    // Single `$` math never crosses a blank paragraph break
    if (singleLineParagraph && ch === '\n' && source[i + 1] === '\n') {
      return -1
    }
    if (source.startsWith(delim, i)) {
      // Avoid treating `$$` as closing a single `$`
      if (delim === '$' && source[i + 1] === '$') {
        i++
        continue
      }
      return i
    }
  }
  return -1
}

function findBalancedDelim(source: string, openIdx: number, open: string, close: string): number {
  if (source[openIdx] !== open) return -1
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

function skipHorizontalWs(source: string, index: number): number {
  let cursor = index
  while (cursor < source.length && (source[cursor] === ' ' || source[cursor] === '\t')) {
    cursor++
  }
  return cursor
}

function readBraceArg(source: string, index: number): { content: string; endIndex: number } | null {
  const start = skipHorizontalWs(source, index)
  if (source[start] !== '{') return null
  const close = findBalancedDelim(source, start, '{', '}')
  if (close < 0) return null
  return { content: source.slice(start + 1, close), endIndex: close + 1 }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}
