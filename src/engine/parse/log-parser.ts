/**
 * Headless port of LaTeX-Workshop's LaTeX / BibTeX / Biber log parsers.
 * Extracts structured file/line/severity diagnostics from compiler stdout & .log/.blg files.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { LatexDiagnostic } from '../../shared/types.js'

const FILE_LINE_ERROR = /^((?:[A-Za-z]:)?[^:\n]+\.(?:tex|ltx|cls|sty|dtx|bib|bbl)):(\d+):\s*(.+)$/
const CLASSIC_ERROR = /^!\s*(.+)$/
const LINE_NUM_RE = /^l\.(\d+)\s*(.*)$/
const LATEX_WARN = /^((?:(?:Class|Package|Module)\s+\S+)|LaTeX(?:\s+\S+)?|LaTeX3)\s+(Warning|Info):\s*(.*?)(?:\s+on(?: input)? line\s+(\d+))?\.?$/
const OVERFULL_BOX = /^((?:Overfull|Underfull)\s+\\[vh]box\s+\([^)]*\))\s+(?:in paragraph at lines\s+(\d+)--\d+|detected at line\s+(\d+))/
const UNDEFINED_REF = /^LaTeX Warning:\s+(Reference|Citation)\s+`([^']+)'\s+on page\s+\d+\s+undefined on input line\s+(\d+)\.?$/
const BIBTEX_WARN = /^Warning--(.+?)(?:--line\s+(\d+)\s+of file\s+(.+))?$/
const BIBTEX_ERR = /^(.+?)---line\s+(\d+)\s+of file\s+(.+)$/
const BIBER_LINE = /^(?:INFO|WARN|ERROR)\s+-\s+(.+)$/

export function parseLatexLog(logText: string, rootFile: string): LatexDiagnostic[] {
  const diagnostics: LatexDiagnostic[] = []
  const lines = logText.split(/\r?\n/)
  const rootDir = path.dirname(rootFile)
  const fileStack: string[] = [rootFile]
  let idx = 0

  const currentFile = (): string => fileStack[fileStack.length - 1] ?? rootFile
  const resolveFile = (candidate: string): string => {
    const cleaned = candidate.trim().replace(/^["']|["']$/g, '')
    if (path.isAbsolute(cleaned)) return cleaned
    return path.resolve(rootDir, cleaned)
  }
  const pushDiag = (
    severity: LatexDiagnostic['severity'],
    file: string,
    line: number,
    message: string,
    source: LatexDiagnostic['source'] = 'LaTeX',
  ): void => {
    diagnostics.push({
      id: `${source}-${idx++}`,
      file,
      line: Math.max(1, line),
      severity,
      source,
      message: message.trim(),
    })
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!

    // Track TeX open/close file stack from parenthesized file names like `(./sections/intro.tex`
    updateFileStack(line, rootDir, fileStack)

    // 1. -file-line-error format: `./sec1.tex:42: Undefined control sequence.`
    const fle = FILE_LINE_ERROR.exec(line)
    if (fle) {
      let msg = fle[3]!.trim()
      // Grab the next line if it adds error context like `\badcmd`
      if (i + 1 < lines.length && lines[i + 1]!.startsWith('l.')) {
        msg += ` (${lines[i + 1]!.trim()})`
      }
      pushDiag('error', resolveFile(fle[1]!), Number(fle[2]), msg)
      continue
    }

    // 2. Classic `! Error message` followed by `l.123 ...`
    const classic = CLASSIC_ERROR.exec(line)
    if (classic) {
      let errLine = 1
      let detail = classic[1]!.trim()
      for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
        const ln = LINE_NUM_RE.exec(lines[j]!)
        if (ln) {
          errLine = Number(ln[1])
          if (ln[2]?.trim()) detail += ` — ${ln[2].trim()}`
          break
        }
      }
      pushDiag('error', currentFile(), errLine, detail)
      continue
    }

    // 3. Undefined reference / citation warning
    const undef = UNDEFINED_REF.exec(line)
    if (undef) {
      pushDiag('warning', currentFile(), Number(undef[3]), `${undef[1]} '${undef[2]}' undefined`)
      continue
    }

    // 4. General LaTeX / Package / Class warning
    const warn = LATEX_WARN.exec(line)
    if (warn) {
      if (warn[2] === 'Warning') {
        const lineNum = warn[4] ? Number(warn[4]) : 1
        pushDiag('warning', currentFile(), lineNum, `${warn[1]}: ${warn[3]}`)
      }
      continue
    }

    // 5. Overfull / Underfull hbox/vbox
    const box = OVERFULL_BOX.exec(line)
    if (box) {
      const lineNum = Number(box[2] ?? box[3] ?? 1)
      pushDiag('info', currentFile(), lineNum, box[1]!)
      continue
    }
  }

  return deduplicateDiagnostics(diagnostics)
}

export function parseBibLog(logText: string, rootFile: string): LatexDiagnostic[] {
  const diagnostics: LatexDiagnostic[] = []
  const rootDir = path.dirname(rootFile)
  const lines = logText.split(/\r?\n/)
  let idx = 0

  for (const line of lines) {
    const bibErr = BIBTEX_ERR.exec(line)
    if (bibErr) {
      diagnostics.push({
        id: `BibTeX-e-${idx++}`,
        file: path.resolve(rootDir, bibErr[3]!.trim()),
        line: Number(bibErr[2]),
        severity: 'error',
        source: 'BibTeX',
        message: bibErr[1]!.trim(),
      })
      continue
    }
    const bibWarn = BIBTEX_WARN.exec(line)
    if (bibWarn) {
      diagnostics.push({
        id: `BibTeX-w-${idx++}`,
        file: bibWarn[3] ? path.resolve(rootDir, bibWarn[3].trim()) : rootFile,
        line: bibWarn[2] ? Number(bibWarn[2]) : 1,
        severity: 'warning',
        source: 'BibTeX',
        message: bibWarn[1]!.trim(),
      })
      continue
    }
    const biber = BIBER_LINE.exec(line)
    if (biber) {
      if (line.startsWith('ERROR')) {
        diagnostics.push({
          id: `Biber-e-${idx++}`,
          file: rootFile,
          line: 1,
          severity: 'error',
          source: 'Biber',
          message: biber[1]!.trim(),
        })
      } else if (line.startsWith('WARN')) {
        diagnostics.push({
          id: `Biber-w-${idx++}`,
          file: rootFile,
          line: 1,
          severity: 'warning',
          source: 'Biber',
          message: biber[1]!.trim(),
        })
      }
    }
  }
  return diagnostics
}

export function collectBuildDiagnostics(
  rootFile: string,
  outDir: string,
  combinedOutput: string,
): LatexDiagnostic[] {
  const base = path.basename(rootFile, path.extname(rootFile))
  const logFile = path.join(outDir, `${base}.log`)
  const blgFile = path.join(outDir, `${base}.blg`)

  const texLogSource = fs.existsSync(logFile)
    ? safeRead(logFile) + '\n' + combinedOutput
    : combinedOutput
  const diags = parseLatexLog(texLogSource, rootFile)

  if (fs.existsSync(blgFile)) {
    diags.push(...parseBibLog(safeRead(blgFile), rootFile))
  }
  diags.push(...parseBibLog(combinedOutput, rootFile))
  return deduplicateDiagnostics(diags)
}

function updateFileStack(line: string, rootDir: string, stack: string[]): void {
  const openRe = /\(((?:\.\/|\/|[A-Za-z]:\\)[^\s()]+\.(?:tex|ltx|cls|sty|bbl|aux))/g
  let m: RegExpExecArray | null
  while ((m = openRe.exec(line)) !== null) {
    const candidate = path.resolve(rootDir, m[1]!)
    if (fs.existsSync(candidate)) {
      stack.push(candidate)
    }
  }
  // Approximate closing parens when line ends a TeX file group
  let opens = 0
  let closes = 0
  for (const ch of line) {
    if (ch === '(') opens++
    else if (ch === ')') closes++
  }
  while (closes > opens && stack.length > 1) {
    stack.pop()
    closes--
  }
}

function deduplicateDiagnostics(items: LatexDiagnostic[]): LatexDiagnostic[] {
  const seen = new Set<string>()
  const out: LatexDiagnostic[] = []
  for (const item of items) {
    const key = `${item.source}|${item.severity}|${item.file}|${item.line}|${item.message}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

function safeRead(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf-8')
  } catch {
    return ''
  }
}
