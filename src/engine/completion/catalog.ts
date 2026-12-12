/**
 * Loads LaTeX-Workshop's static completion datasets (`assets/data/*.json` & `assets/data/packages/*.json`)
 * and combines them with live workspace \label, \cite (from .bib), \usepackage packages,
 * user-defined \newcommand macros, and file paths (\input / \includegraphics / \bibliography).
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { isImagePreviewPath, isMediaVisiblePath, isPdfPath, isTexFamilyPath } from '../../shared/routes.js'
import type { CompletionEntry } from '../../shared/types.js'
import { collectIncludedTexFiles } from '../parse/outline.js'

interface RawMacroItem {
  name?: string
  arg?: { format?: string; snippet?: string }
  detail?: string
  doc?: string
  action?: string
  unusual?: boolean
}

interface RawEnvItem {
  name?: string
  arg?: { format?: string; snippet?: string }
  detail?: string
  unusual?: boolean
}

interface RawPackageFile {
  deps?: Array<{ name?: string }>
  macros?: RawMacroItem[]
  envs?: RawEnvItem[]
}

export interface StaticCatalog {
  commands: CompletionEntry[]
  environments: CompletionEntry[]
  packages: CompletionEntry[]
  symbols: CompletionEntry[]
  snippets: CompletionEntry[]
}

const CORE_PACKAGES = [
  'tex',
  'latex-document',
  'amsmath',
  'amssymb',
  'graphicx',
  'hyperref',
  'booktabs',
  'xcolor',
  'cleveref',
  'natbib',
  'subcaption',
  'algorithm2e',
] as const

const TRIGGER_SUGGEST_RE =
  /^(?:[a-z]*(?:cite|ref|input|include)[a-z]*|begin|end|usepackage|RequirePackage|documentclass|bibliography|addbibresource|includegraphics|subfile)$/i

const HIGH_PRIORITY_COMMANDS = new Set([
  '\\begin',
  '\\end',
  '\\section',
  '\\subsection',
  '\\subsubsection',
  '\\paragraph',
  '\\label',
  '\\ref',
  '\\eqref',
  '\\cref',
  '\\Cref',
  '\\cite',
  '\\citep',
  '\\citet',
  '\\textbf',
  '\\textit',
  '\\emph',
  '\\texttt',
  '\\frac',
  '\\sqrt',
  '\\sum',
  '\\int',
  '\\mathbb',
  '\\mathcal',
  '\\mathbf',
  '\\mathrm',
  '\\operatorname',
  '\\includegraphics',
  '\\caption',
  '\\centering',
  '\\item',
  '\\input',
  '\\usepackage',
  '\\newcommand',
])

const HIGH_PRIORITY_ENVS = new Set([
  'abstract',
  'align',
  'align*',
  'aligned',
  'array',
  'bmatrix',
  'cases',
  'center',
  'document',
  'enumerate',
  'equation',
  'equation*',
  'figure',
  'figure*',
  'itemize',
  'matrix',
  'minipage',
  'pmatrix',
  'proof',
  'quote',
  'split',
  'subfigure',
  'table',
  'table*',
  'tabular',
  'theorem',
  'lemma',
  'proposition',
  'corollary',
  'definition',
  'remark',
  'tikzpicture',
])

function buildMacroEntry(item: RawMacroItem, packageName: string): CompletionEntry | null {
  const rawName = (item.name ?? '').trim()
  if (!rawName || item.unusual) return null
  const format = item.arg?.format ?? ''
  const label = `\\${rawName}${format}`
  const snippetBody = item.arg?.snippet ? `\\${item.arg.snippet}` : `\\${rawName}`
  const triggerSuggest =
    item.action === 'editor.action.triggerSuggest' || TRIGGER_SUGGEST_RE.test(rawName)
  const docParts: string[] = []
  if (item.doc) docParts.push(item.doc)
  docParts.push(`Macro \\${rawName}. From package: ${packageName}.`)

  return {
    label,
    insertText: snippetBody,
    kind: 'command',
    detail: item.detail || (format ? `\\${rawName}${format}` : undefined),
    documentation: docParts.join('\n\n'),
    packageName,
    triggerSuggest,
    boost: HIGH_PRIORITY_COMMANDS.has(`\\${rawName}`) ? 15 : 0,
  }
}

function buildEnvEntry(item: RawEnvItem, packageName: string): CompletionEntry | null {
  const envName = (item.name ?? '').trim()
  if (!envName || item.unusual) return null
  const snippetExtra = item.arg?.snippet ?? ''
  const preview = `\\begin{${envName}} ... \\end{${envName}}`
  return {
    label: envName,
    insertText: snippetExtra ? `${envName}}${snippetExtra}` : envName,
    kind: 'environment',
    detail: item.detail || preview,
    documentation: `Environment ${envName}. From package: ${packageName}.`,
    packageName,
    boost: HIGH_PRIORITY_ENVS.has(envName) ? 15 : 0,
  }
}

export class CompletionCatalog {
  private cached: StaticCatalog | null = null
  private packageCache = new Map<string, RawPackageFile | null>()

  constructor(private readonly dataDir: string) {}

  getStaticCatalog(): StaticCatalog {
    if (this.cached) return this.cached

    const cmdMap = new Map<string, CompletionEntry>()
    const envMap = new Map<string, CompletionEntry>()
    const packages: CompletionEntry[] = []
    const symbols: CompletionEntry[] = []
    const snippets: CompletionEntry[] = []

    const addCmd = (entry: CompletionEntry | null): void => {
      if (!entry) return
      const existing = cmdMap.get(entry.label)
      if (!existing || (entry.detail && !existing.detail)) {
        cmdMap.set(entry.label, entry)
      }
    }

    const addEnv = (entry: CompletionEntry | null): void => {
      if (!entry) return
      if (!envMap.has(entry.label)) {
        envMap.set(entry.label, entry)
      }
    }

    // 1. Built-in macros.json (array of { name, arg, detail, doc, action })
    const rawMacros = this.readJson<RawMacroItem[] | Record<string, RawMacroItem>>('macros.json')
    if (Array.isArray(rawMacros)) {
      for (const item of rawMacros) {
        addCmd(buildMacroEntry(item, 'latex'))
      }
    } else if (rawMacros && typeof rawMacros === 'object') {
      for (const [key, item] of Object.entries(rawMacros)) {
        addCmd(buildMacroEntry({ ...item, name: item.name ?? key }, 'latex'))
      }
    }

    // 2. Built-in environments.json (array of { name, arg, detail })
    const rawEnvs = this.readJson<RawEnvItem[] | Record<string, RawEnvItem>>('environments.json')
    if (Array.isArray(rawEnvs)) {
      for (const item of rawEnvs) {
        addEnv(buildEnvEntry(item, 'latex-document'))
      }
    } else if (rawEnvs && typeof rawEnvs === 'object') {
      for (const [key, item] of Object.entries(rawEnvs)) {
        addEnv(buildEnvEntry({ ...item, name: item.name ?? key }, 'latex-document'))
      }
    }

    // 3. Core TeX / academic packages (tex, latex-document, amsmath, amssymb, graphicx, hyperref, etc.)
    for (const pkg of CORE_PACKAGES) {
      const pkgData = this.readPackageJson(pkg)
      if (!pkgData) continue
      const pkgLabel = pkg === 'tex' ? 'latex' : pkg
      for (const m of pkgData.macros ?? []) {
        addCmd(buildMacroEntry(m, pkgLabel))
      }
      for (const e of pkgData.envs ?? []) {
        addEnv(buildEnvEntry(e, pkgLabel))
      }
    }

    // 4. unimathsymbols.json: enrich both symbol drawer and math command completions (\because, \beta, \between, etc.)
    const rawSymbols = this.readJson<Record<string, { command?: string; detail?: string; documentation?: string }>>(
      'unimathsymbols.json',
    )
    if (rawSymbols) {
      let symCount = 0
      for (const [key, item] of Object.entries(rawSymbols)) {
        const rawCmd = (item?.command ?? key).trim()
        if (!rawCmd) continue
        const cleanName = rawCmd.replace(/^\\+/, '')
        const cmdLabel = `\\${cleanName}`
        const glyph = item?.detail || ''
        if (/^[a-zA-Z]+$/.test(cleanName)) {
          if (!cmdMap.has(cmdLabel)) {
            cmdMap.set(cmdLabel, {
              label: cmdLabel,
              insertText: cmdLabel,
              kind: 'command',
              detail: glyph ? `${glyph}  ${item?.documentation ?? ''}`.trim() : item?.documentation,
              documentation: `Math symbol ${glyph || cmdLabel}. ${item?.documentation ?? ''}\n\nMacro ${cmdLabel}. From package: latex-math.`,
              packageName: 'latex-math',
              boost: -2,
            })
          }
        }
        if (symCount < 240 && glyph) {
          symbols.push({
            label: `${glyph} ${cmdLabel}`,
            insertText: cmdLabel,
            kind: 'symbol',
            detail: glyph,
            documentation: item?.documentation ?? glyph,
          })
          symCount++
        }
      }
    }

    // 5. packagenames.json (top 900 packages)
    const rawPkgs = this.readJson<Record<string, { detail?: string; documentation?: string }>>('packagenames.json')
    if (rawPkgs) {
      let count = 0
      for (const [pkg, item] of Object.entries(rawPkgs)) {
        packages.push({
          label: pkg,
          insertText: pkg,
          kind: 'package',
          detail: item?.detail,
          documentation: item?.documentation ? `Package ${pkg}\n${item.detail ?? ''}\n${item.documentation}`.trim() : item?.detail,
        })
        if (++count >= 900) break
      }
    }

    // 6. latex-snippet.json
    const rawSnips = this.readJson<Record<string, { prefix?: string; body?: string | string[]; description?: string }>>(
      'latex-snippet.json',
    )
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

    const commands = [...cmdMap.values()].sort((a, b) => a.label.localeCompare(b.label))
    const environments = [...envMap.values()].sort((a, b) => a.label.localeCompare(b.label))

    this.cached = { commands, environments, packages, symbols, snippets }
    return this.cached
  }

  getWorkspaceDynamicCompletions(
    rootFile: string | null,
    workspaceDir: string,
  ): {
    references: CompletionEntry[]
    citations: CompletionEntry[]
    files: CompletionEntry[]
    extraCommands: CompletionEntry[]
    extraEnvironments: CompletionEntry[]
  } {
    const references: CompletionEntry[] = []
    const citations: CompletionEntry[] = []
    const files: CompletionEntry[] = []
    const extraCmdMap = new Map<string, CompletionEntry>()
    const extraEnvMap = new Map<string, CompletionEntry>()
    const seenLabels = new Set<string>()
    const seenCites = new Set<string>()
    const usedPackages = new Set<string>()

    const texFiles =
      rootFile && fs.existsSync(rootFile) ? [...collectIncludedTexFiles(rootFile)] : []

    const bibFiles = new Set<string>()
    const seenFileRel = new Set<string>()
    const rootDir = rootFile ? path.dirname(rootFile) : workspaceDir

    const addFileCompletion = (absPath: string): void => {
      const rel = path.relative(rootDir, absPath).split(path.sep).join('/')
      if (!rel || rel.startsWith('..') || seenFileRel.has(rel)) return
      seenFileRel.add(rel)
      const lower = rel.toLowerCase()
      if (lower.endsWith('.tex') || lower.endsWith('.ltx')) {
        files.push({
          label: rel,
          insertText: rel.replace(/\.tex$/i, ''),
          kind: 'file',
          detail: 'TeX',
          documentation: `TeX source file: ${rel}`,
        })
      } else if (lower.endsWith('.bib')) {
        files.push({
          label: rel,
          insertText: rel.replace(/\.bib$/i, ''),
          kind: 'file',
          detail: 'BibTeX',
          documentation: `Bibliography file: ${rel}`,
        })
      } else if (isPdfPath(absPath)) {
        files.push({
          label: rel,
          insertText: rel,
          kind: 'file',
          detail: 'PDF',
          documentation: `PDF figure/document: ${rel}`,
        })
      } else if (isImagePreviewPath(absPath) || isMediaVisiblePath(absPath)) {
        files.push({
          label: rel,
          insertText: rel,
          kind: 'file',
          detail: 'Image',
          documentation: `Image asset: ${rel}`,
        })
      } else if (isTexFamilyPath(absPath)) {
        files.push({
          label: rel,
          insertText: rel,
          kind: 'file',
          detail: 'LaTeX',
          documentation: `LaTeX file: ${rel}`,
        })
      }
    }

    for (const f of texFiles) {
      addFileCompletion(f)
      let text = ''
      try {
        text = fs.readFileSync(f, 'utf-8')
      } catch {
        continue
      }
      const lines = text.split(/\r?\n/)
      const base = path.basename(f)

      // Collect \label{...} with line context
      for (let i = 0; i < lines.length; i++) {
        const lineText = lines[i]!
        for (const m of lineText.matchAll(/\\label\{([^}]+)\}/g)) {
          const lbl = m[1]!.trim()
          if (!lbl || seenLabels.has(lbl)) continue
          seenLabels.add(lbl)
          const snippet = lines.slice(Math.max(0, i - 1), Math.min(lines.length, i + 2)).join('\n').trim()
          references.push({
            label: lbl,
            insertText: lbl,
            kind: 'reference',
            detail: `${base}:${i + 1}`,
            documentation: snippet,
          })
        }
      }

      // Collect \usepackage[...]{pkg1,pkg2}
      for (const m of text.matchAll(/\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{([^}]+)\}/g)) {
        for (const rawPkg of m[1]!.split(',')) {
          const pkg = rawPkg.trim()
          if (pkg) usedPackages.add(pkg)
        }
      }

      // Collect user-defined \newcommand / \renewcommand / \DeclareMathOperator
      for (const m of text.matchAll(
        /\\(?:newcommand|renewcommand|providecommand)\*?\{?\\([a-zA-Z@]+)\}?(?:\[(\d+)\])?/g,
      )) {
        const name = m[1]!
        const argc = Number(m[2] || 0)
        const fmt = argc > 0 ? '{}'.repeat(Math.min(argc, 4)) : ''
        const snip =
          argc > 0
            ? `\\${name}${Array.from({ length: Math.min(argc, 4) }, (_, idx) => `{$${idx + 1}}`).join('')}`
            : `\\${name}`
        const lbl = `\\${name}${fmt}`
        if (!extraCmdMap.has(lbl)) {
          extraCmdMap.set(lbl, {
            label: lbl,
            insertText: snip,
            kind: 'command',
            detail: `user macro (${base})`,
            documentation: `Custom macro \\${name} defined in ${base}.`,
            packageName: base,
            boost: 12,
          })
        }
      }

      for (const m of text.matchAll(/\\DeclareMathOperator\*?\{\\([a-zA-Z@]+)\}\{([^}]*)\}/g)) {
        const name = m[1]!
        const opText = m[2]!
        const lbl = `\\${name}`
        if (!extraCmdMap.has(lbl)) {
          extraCmdMap.set(lbl, {
            label: lbl,
            insertText: lbl,
            kind: 'command',
            detail: `operator ${opText}`,
            documentation: `Math operator \\${name} (${opText}) defined in ${base}.`,
            packageName: base,
            boost: 12,
          })
        }
      }

      // Collect \newenvironment{name}
      for (const m of text.matchAll(/\\(?:newenvironment|newtheorem)\*?\{([a-zA-Z0-9*]+)\}/g)) {
        const envName = m[1]!
        if (!extraEnvMap.has(envName)) {
          extraEnvMap.set(envName, {
            label: envName,
            insertText: envName,
            kind: 'environment',
            detail: `\\begin{${envName}} ... \\end{${envName}}`,
            documentation: `Custom environment ${envName} defined in ${base}.`,
            packageName: base,
            boost: 12,
          })
        }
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

    // Load project-used packages from assets/data/packages/<pkg>.json (just like VS Code LaTeX-Workshop)
    const coreSet = new Set<string>(CORE_PACKAGES)
    for (const pkg of usedPackages) {
      if (coreSet.has(pkg)) continue
      const pkgData = this.readPackageJson(pkg)
      if (!pkgData) continue
      for (const m of pkgData.macros ?? []) {
        const entry = buildMacroEntry(m, pkg)
        if (entry && !extraCmdMap.has(entry.label)) extraCmdMap.set(entry.label, entry)
      }
      for (const e of pkgData.envs ?? []) {
        const entry = buildEnvEntry(e, pkg)
        if (entry && !extraEnvMap.has(entry.label)) extraEnvMap.set(entry.label, entry)
      }
    }

    // Walk rootDir to collect ALL .tex, .bib, image, and figure .pdf paths for rich path completion
    const ignoredDirs = new Set([
      'node_modules',
      '.git',
      '.output',
      '_lw_pdf_images',
      'dist',
      'build',
      '.venv',
    ])
    const walkForPaths = (dir: string, depth: number): void => {
      if (depth > 5 || seenFileRel.size >= 600) return
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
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
      try {
        text = fs.readFileSync(bib, 'utf-8')
      } catch {
        continue
      }
      const entryRe = /@([a-zA-Z]+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)(?=\n@|\s*$)/g
      let m: RegExpExecArray | null
      while ((m = entryRe.exec(text)) !== null) {
        const key = m[2]!.trim()
        if (seenCites.has(key)) continue
        seenCites.add(key)
        const title = /title\s*=\s*[{"]([^}"]+)[}"]/i.exec(m[3]!)?.[1]?.trim()
        const author = /author\s*=\s*[{"]([^}"]+)[}"]/i.exec(m[3]!)?.[1]?.trim()
        const year = /year\s*=\s*[{"]?(\d{4})[}"]?/i.exec(m[3]!)?.[1]?.trim()
        citations.push({
          label: key,
          insertText: key,
          kind: 'citation',
          detail: title ?? `@${m[1]!.toLowerCase()}`,
          documentation: [title, author, year ? `(${year})` : ''].filter(Boolean).join('\n'),
        })
      }
    }

    return {
      references,
      citations,
      files,
      extraCommands: [...extraCmdMap.values()],
      extraEnvironments: [...extraEnvMap.values()],
    }
  }

  private readPackageJson(pkgName: string): RawPackageFile | null {
    const safe = pkgName.replace(/[^a-zA-Z0-9._-]/g, '')
    if (!safe) return null
    if (this.packageCache.has(safe)) return this.packageCache.get(safe) ?? null
    const loaded = this.readJson<RawPackageFile>(path.join('packages', `${safe}.json`))
    this.packageCache.set(safe, loaded)
    return loaded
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
