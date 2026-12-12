/**
 * Multi-file LaTeX & BibTeX document structure / outline builder.
 * Recursively follows \input, \include, and \subfile across the project graph.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { OutlineNode } from '../../shared/types.js'

const SECTION_LEVELS: Record<string, number> = {
  part: 0,
  chapter: 1,
  section: 2,
  subsection: 3,
  subsubsection: 4,
  paragraph: 5,
  subparagraph: 6,
}

const SECTION_RE = /^\s*\\(part|chapter|section|subsection|subsubsection|paragraph|subparagraph)(\*?)(?:\[[^\]]*\])?\{([^}]*)\}/
const APPENDIX_RE = /^\s*\\appendix\b/
const FRAME_RE = /^\s*\\begin\{frame\}(?:\[[^\]]*\])?(?:\{([^}]*)\})?/
const FRAMETITLE_RE = /^\s*\\frametitle\{([^}]*)\}/
const FLOAT_RE = /^\s*\\begin\{(figure|table)\*?\}/
const CAPTION_RE = /\\caption(?:\[[^\]]*\])?\{([^}]*)\}/
const LABEL_RE = /\\label\{([^}]+)\}/
const INPUT_RE = /\\(input|include|subfile|import\{[^}]+\})\{([^}]+)\}/
const BIB_ENTRY_RE = /^\s*@([a-zA-Z]+)\s*\{\s*([^,\s]+)\s*,/

export function buildProjectOutline(
  rootFile: string,
  options: { includeFloats?: boolean } = {},
): OutlineNode[] {
  const includeFloats = options.includeFloats ?? true
  if (rootFile.toLowerCase().endsWith('.bib')) {
    return parseBibOutline(rootFile)
  }

  const flat: OutlineNode[] = []
  const visited = new Set<string>()
  let seq = 0
  let inAppendix = false
  let chapterNum = 0
  let sectionNum = 0
  let subsectionNum = 0
  let subsubsectionNum = 0
  let figureNum = 0
  let tableNum = 0

  const formatTopNum = (n: number): string => {
    if (!inAppendix) return String(n)
    const idx = Math.max(1, n)
    return idx <= 26 ? String.fromCharCode(64 + idx) : String(idx)
  }

  const walkFile = (filePath: string, rootDir: string): void => {
    const abs = path.resolve(filePath)
    if (visited.has(abs) || !fs.existsSync(abs)) return
    visited.add(abs)
    let text = ''
    try { text = fs.readFileSync(abs, 'utf-8') } catch { return }
    const lines = text.split(/\r?\n/)
    const fileDir = path.dirname(abs)
    let currentFloat: OutlineNode | null = null

    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i]!
      const stripped = rawLine.replace(/(^|[^\\])%.*$/, '$1')
      const lineNum = i + 1

      if (APPENDIX_RE.test(stripped)) {
        inAppendix = true
        chapterNum = 0
        sectionNum = 0
        subsectionNum = 0
        subsubsectionNum = 0
        continue
      }

      const sec = SECTION_RE.exec(stripped)
      if (sec) {
        const cmd = sec[1]!
        const starred = sec[2] === '*'
        const level = SECTION_LEVELS[cmd] ?? 2
        const kind: OutlineNode['kind'] = level <= 2 ? 'section' : level === 3 ? 'subsection' : 'subsubsection'
        let number: string | undefined
        if (!starred) {
          if (cmd === 'chapter') {
            chapterNum++
            sectionNum = 0
            subsectionNum = 0
            subsubsectionNum = 0
            number = formatTopNum(chapterNum)
          } else if (cmd === 'section') {
            sectionNum++
            subsectionNum = 0
            subsubsectionNum = 0
            number = chapterNum > 0 ? `${formatTopNum(chapterNum)}.${sectionNum}` : formatTopNum(sectionNum)
          } else if (cmd === 'subsection') {
            subsectionNum++
            subsubsectionNum = 0
            const parent = chapterNum > 0
              ? `${formatTopNum(chapterNum)}.${Math.max(1, sectionNum)}`
              : formatTopNum(Math.max(1, sectionNum))
            number = `${parent}.${subsectionNum}`
          } else if (cmd === 'subsubsection') {
            subsubsectionNum++
            const parent = chapterNum > 0
              ? `${formatTopNum(chapterNum)}.${Math.max(1, sectionNum)}.${Math.max(1, subsectionNum)}`
              : `${formatTopNum(Math.max(1, sectionNum))}.${Math.max(1, subsectionNum)}`
            number = `${parent}.${subsubsectionNum}`
          }
        }
        flat.push({
          id: `sec-${seq++}`,
          label: cleanTexTitle(sec[3]!),
          number,
          detail: `\\${cmd}${starred ? '*' : ''}`,
          kind,
          level,
          file: abs,
          line: lineNum,
          children: [],
        })
        continue
      }

      const frame = FRAME_RE.exec(stripped)
      if (frame) {
        let title = frame[1] ? cleanTexTitle(frame[1]) : ''
        if (!title && i + 1 < lines.length) {
          const ft = FRAMETITLE_RE.exec(lines[i + 1]!)
          if (ft) title = cleanTexTitle(ft[1]!)
        }
        flat.push({
          id: `frame-${seq++}`,
          label: title || `Frame (L${lineNum})`,
          kind: 'frame',
          level: 3,
          file: abs,
          line: lineNum,
          children: [],
        })
        continue
      }

      if (includeFloats) {
        const fl = FLOAT_RE.exec(stripped)
        if (fl) {
          const isFig = fl[1] === 'figure'
          if (isFig) figureNum++
          else tableNum++
          currentFloat = {
            id: `float-${seq++}`,
            label: isFig ? `Figure (L${lineNum})` : `Table (L${lineNum})`,
            number: isFig ? `Fig.${figureNum}` : `Tab.${tableNum}`,
            kind: isFig ? 'figure' : 'table',
            level: 6,
            file: abs,
            line: lineNum,
            children: [],
          }
          flat.push(currentFloat)
        }
        if (currentFloat) {
          const cap = CAPTION_RE.exec(stripped)
          if (cap) currentFloat.label = cleanTexTitle(cap[1]!) || currentFloat.label
          const lbl = LABEL_RE.exec(stripped)
          if (lbl) currentFloat.detail = lbl[1]
          if (/\\end\{(figure|table)\*?\}/.test(stripped)) {
            currentFloat = null
          }
        }
      }

      const inp = INPUT_RE.exec(stripped)
      if (inp) {
        const targetRef = inp[2]!.trim()
        const resolved = resolveTexInclude(targetRef, fileDir, rootDir)
        if (resolved) {
          walkFile(resolved, rootDir)
        }
      }
    }
  }

  walkFile(rootFile, path.dirname(path.resolve(rootFile)))
  return nestOutlineNodes(flat)
}

export function collectIncludedTexFiles(rootFile: string): Set<string> {
  const visited = new Set<string>()
  const rootDir = path.dirname(path.resolve(rootFile))

  const walk = (filePath: string): void => {
    const abs = path.resolve(filePath)
    if (visited.has(abs) || !fs.existsSync(abs)) return
    visited.add(abs)
    let text = ''
    try { text = fs.readFileSync(abs, 'utf-8') } catch { return }
    const fileDir = path.dirname(abs)
    const lines = text.split(/\r?\n/)
    for (const raw of lines) {
      const stripped = raw.replace(/(^|[^\\])%.*$/, '$1')
      const m = INPUT_RE.exec(stripped)
      if (m) {
        const resolved = resolveTexInclude(m[2]!.trim(), fileDir, rootDir)
        if (resolved) walk(resolved)
      }
    }
  }

  walk(rootFile)
  return visited
}

export function resolveTexInclude(ref: string, fileDir: string, rootDir: string): string | undefined {
  const candidates: string[] = []
  const withExt = ref.toLowerCase().endsWith('.tex') ? ref : `${ref}.tex`
  for (const base of [rootDir, fileDir]) {
    candidates.push(path.resolve(base, withExt))
    candidates.push(path.resolve(base, ref))
  }
  return candidates.find(c => fs.existsSync(c) && fs.statSync(c).isFile())
}

function parseBibOutline(bibFile: string): OutlineNode[] {
  if (!fs.existsSync(bibFile)) return []
  const lines = fs.readFileSync(bibFile, 'utf-8').split(/\r?\n/)
  const nodes: OutlineNode[] = []
  for (let i = 0; i < lines.length; i++) {
    const m = BIB_ENTRY_RE.exec(lines[i]!)
    if (m) {
      nodes.push({
        id: `bib-${i}`,
        label: m[2]!,
        detail: `@${m[1]!.toLowerCase()}`,
        kind: 'bib',
        level: 2,
        file: path.resolve(bibFile),
        line: i + 1,
        children: [],
      })
    }
  }
  return nodes
}

function nestOutlineNodes(flat: OutlineNode[]): OutlineNode[] {
  const roots: OutlineNode[] = []
  const stack: OutlineNode[] = []

  for (const node of flat) {
    while (stack.length > 0 && stack[stack.length - 1]!.level >= node.level) {
      stack.pop()
    }
    if (stack.length === 0) {
      roots.push(node)
    } else {
      stack[stack.length - 1]!.children.push(node)
    }
    stack.push(node)
  }
  return roots
}

function cleanTexTitle(raw: string): string {
  return raw
    .replace(/\\(?:textbf|textit|emph|texttt|textsc|mathrm)\{([^}]*)\}/g, '$1')
    .replace(/\\label\{[^}]*\}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
