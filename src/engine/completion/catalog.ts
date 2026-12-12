/**
 * Loads LaTeX-Workshop's static completion datasets (`assets/data/*.json`)
 * and combines them with live workspace \label, \cite (from .bib), and \input entries.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { isImagePreviewPath, isMediaVisiblePath, isPdfPath, isTexFamilyPath } from '../../shared/routes.js'
import type { CompletionEntry } from '../../shared/types.js'
import { collectIncludedTexFiles } from '../parse/outline.js'

export interface StaticCatalog {
  commands: CompletionEntry[]
  environments: CompletionEntry[]
  packages: CompletionEntry[]
  symbols: CompletionEntry[]
  snippets: CompletionEntry[]
}

export class CompletionCatalog {
  private cached: StaticCatalog | null = null

  constructor(private readonly dataDir: string) {}

  getStaticCatalog(): StaticCatalog {
    if (this.cached) return this.cached

    const commands: CompletionEntry[] = []
    const environments: CompletionEntry[] = []
    const packages: CompletionEntry[] = []
    const symbols: CompletionEntry[] = []
    const snippets: CompletionEntry[] = []

    // commands.json & macros.json
    const rawMacros = this.readJson<Record<string, { command?: string; snippet?: string; detail?: string; doc?: string }>>('macros.json')
    if (rawMacros) {
      for (const [key, item] of Object.entries(rawMacros)) {
        const name = item.command ?? key
        commands.push({
          label: `\\${name}`,
          insertText: `\\${(item.snippet ?? name).replace(/\$\{\d+:?([^}]*)\}/g, '$1').replace(/\$\d+/g, '')}`,
          kind: 'command',
          detail: item.detail,
          documentation: item.doc,
        })
      }
    }

    // environments.json
    const rawEnvs = this.readJson<Record<string, { name?: string; detail?: string }>>('environments.json')
    if (rawEnvs) {
      for (const [key, item] of Object.entries(rawEnvs)) {
        const envName = item.name ?? key
        environments.push({
          label: envName,
          insertText: `\\begin{${envName}}\n  \n\\end{${envName}}`,
          kind: 'environment',
          detail: item.detail ?? 'environment',
        })
      }
    }

    // packagenames.json (top subset for snappy UI)
    const rawPkgs = this.readJson<Record<string, { detail?: string }>>('packagenames.json')
    if (rawPkgs) {
      let count = 0
      for (const [pkg, item] of Object.entries(rawPkgs)) {
        packages.push({ label: pkg, insertText: pkg, kind: 'package', detail: item?.detail })
        if (++count >= 600) break
      }
    }

    // unimathsymbols.json (curated math symbols for Snippet/Symbol drawer)
    const rawSymbols = this.readJson<Record<string, { command?: string; detail?: string; documentation?: string }>>('unimathsymbols.json')
    if (rawSymbols) {
      let count = 0
      for (const [glyph, item] of Object.entries(rawSymbols)) {
        if (!item?.command) continue
        symbols.push({
          label: `${glyph} ${item.command}`,
          insertText: item.command,
          kind: 'symbol',
          detail: glyph,
          documentation: item.documentation ?? item.detail,
        })
        if (++count >= 240) break
      }
    }

    // latex-snippet.json
    const rawSnips = this.readJson<Record<string, { prefix?: string; body?: string | string[]; description?: string }>>('latex-snippet.json')
    if (rawSnips) {
      for (const [title, item] of Object.entries(rawSnips)) {
        const body = Array.isArray(item.body) ? item.body.join('\n') : (item.body ?? '')
        snippets.push({
          label: item.prefix ?? title,
          insertText: body.replace(/\$\{\d+:?([^}]*)\}/g, '$1').replace(/\$\d+/g, ''),
          kind: 'snippet',
          detail: title,
          documentation: item.description,
        })
      }
    }

    this.cached = { commands, environments, packages, symbols, snippets }
    return this.cached
  }

  getWorkspaceDynamicCompletions(rootFile: string | null, workspaceDir: string): {
    references: CompletionEntry[]
    citations: CompletionEntry[]
    files: CompletionEntry[]
  } {
    const references: CompletionEntry[] = []
    const citations: CompletionEntry[] = []
    const files: CompletionEntry[] = []
    const seenLabels = new Set<string>()
    const seenCites = new Set<string>()

    const texFiles = rootFile && fs.existsSync(rootFile)
      ? [...collectIncludedTexFiles(rootFile)]
      : []

    const bibFiles = new Set<string>()
    const seenFileRel = new Set<string>()
    const rootDir = rootFile ? path.dirname(rootFile) : workspaceDir

    const addFileCompletion = (absPath: string): void => {
      const rel = path.relative(rootDir, absPath).split(path.sep).join('/')
      if (!rel || rel.startsWith('..') || seenFileRel.has(rel)) return
      seenFileRel.add(rel)
      const lower = rel.toLowerCase()
      if (lower.endsWith('.tex') || lower.endsWith('.ltx')) {
        files.push({ label: rel, insertText: rel.replace(/\.tex$/i, ''), kind: 'file', detail: 'TeX' })
      } else if (lower.endsWith('.bib')) {
        files.push({ label: rel, insertText: rel.replace(/\.bib$/i, ''), kind: 'file', detail: 'BibTeX' })
      } else if (isPdfPath(absPath)) {
        files.push({ label: rel, insertText: rel, kind: 'file', detail: 'PDF' })
      } else if (isImagePreviewPath(absPath) || isMediaVisiblePath(absPath)) {
        files.push({ label: rel, insertText: rel, kind: 'file', detail: 'Image' })
      } else if (isTexFamilyPath(absPath)) {
        files.push({ label: rel, insertText: rel, kind: 'file', detail: 'LaTeX' })
      }
    }

    for (const f of texFiles) {
      addFileCompletion(f)
      let text = ''
      try { text = fs.readFileSync(f, 'utf-8') } catch { continue }

      for (const m of text.matchAll(/\\label\{([^}]+)\}/g)) {
        const lbl = m[1]!.trim()
        if (seenLabels.has(lbl)) continue
        seenLabels.add(lbl)
        references.push({ label: lbl, insertText: lbl, kind: 'reference', detail: path.basename(f) })
      }
      for (const m of text.matchAll(/\\(?:bibliography|addbibresource)\{([^}]+)\}/g)) {
        for (const item of m[1]!.split(',')) {
          const trimmed = item.trim()
          if (!trimmed) continue
          const candidate = trimmed.endsWith('.bib')
            ? path.resolve(rootDir, trimmed)
            : path.resolve(rootDir, `${trimmed}.bib`)
          if (fs.existsSync(candidate)) bibFiles.add(candidate)
        }
      }
    }

    // Walk rootDir to collect ALL .tex, .bib, image, and figure .pdf paths for rich path completion
    const ignoredDirs = new Set(['node_modules', '.git', '.output', '_lw_pdf_images', 'dist', 'build', '.venv'])
    const walkForPaths = (dir: string, depth: number): void => {
      if (depth > 5 || seenFileRel.size >= 600) return
      let entries: fs.Dirent[]
      try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const entry of entries) {
        if (seenFileRel.size >= 600) return
        if (entry.name.startsWith('.') || ignoredDirs.has(entry.name)) continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          walkForPaths(full, depth + 1)
        } else if (entry.isFile()) {
          if (entry.name.toLowerCase().endsWith('.bib')) {
            bibFiles.add(full)
          }
          if (isTexFamilyPath(entry.name) || isMediaVisiblePath(entry.name)) {
            addFileCompletion(full)
          }
        }
      }
    }
    if (fs.existsSync(rootDir)) {
      walkForPaths(rootDir, 0)
    }

    for (const bib of bibFiles) {
      let text = ''
      try { text = fs.readFileSync(bib, 'utf-8') } catch { continue }
      const entryRe = /@([a-zA-Z]+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)(?=\n@|\s*$)/g
      let m: RegExpExecArray | null
      while ((m = entryRe.exec(text)) !== null) {
        const key = m[2]!.trim()
        if (seenCites.has(key)) continue
        seenCites.add(key)
        const title = /title\s*=\s*[{"]([^}"]+)[}"]/i.exec(m[3]!)?.[1]?.trim()
        const author = /author\s*=\s*[{"]([^}"]+)[}"]/i.exec(m[3]!)?.[1]?.trim()
        citations.push({
          label: key,
          insertText: key,
          kind: 'citation',
          detail: title ?? `@${m[1]!.toLowerCase()}`,
          documentation: author,
        })
      }
    }

    return { references, citations, files }
  }

  private readJson<T>(filename: string): T | null {
    const full = path.join(this.dataDir, filename)
    if (!fs.existsSync(full)) return null
    try {
      return JSON.parse(fs.readFileSync(full, 'utf-8')) as T
    } catch {
      return null
    }
  }
}
