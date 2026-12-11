/**
 * LaTeX-Workshop auxiliary tools:
 * - Cleaner (auxiliary build files via glob or latexmk -c)
 * - TeXcount word counter
 * - ChkTeX / LaCheck / Duplicate-label linters
 * - Formatters (latexindent, tex-fmt, built-in BibTeX formatter)
 * - CheckCites & TeXdoc
 * - Environment toolchain health check
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { spawnSync } from 'node:child_process'
import type {
  CheckCitesResult,
  LatexDiagnostic,
  LatexWorkshopConfig,
  ToolEnvCheck,
  WordCountResult,
} from '../../shared/types.js'
import { resolveOutDir } from '../compile/recipe.js'
import { collectIncludedTexFiles } from '../parse/outline.js'
import { cleanChildEnv, NON_INTERACTIVE_STDIO } from '../proc-env.js'

export function cleanAuxFiles(
  rootFile: string,
  config: LatexWorkshopConfig,
  workspaceDir?: string,
): { removed: string[]; method: 'glob' | 'latexmk' } {
  const outDir = resolveOutDir(rootFile, config['latex.outDir'] || '.output', workspaceDir)
  const method = config['latex.clean.method'] ?? 'glob'
  const removed: string[] = []

  if (method === 'latexmk') {
    const res = spawnSync('latexmk', ['-c', `-outdir=${outDir}`, rootFile], {
      cwd: path.dirname(rootFile),
      encoding: 'utf-8',
      timeout: 15000,
      env: cleanChildEnv(),
      stdio: NON_INTERACTIVE_STDIO,
    })
    if (res.status === 0) {
      return { removed: ['(cleaned via latexmk -c)'], method: 'latexmk' }
    }
  }

  const patterns = config['latex.clean.fileTypes'] ?? []
  const regexes = patterns.map(globToRegex)
  const dirsToScan = [...new Set([outDir, path.dirname(rootFile)])]

  for (const dir of dirsToScan) {
    if (!fs.existsSync(dir)) continue
    for (const entry of fs.readdirSync(dir)) {
      if (!regexes.some(re => re.test(entry))) continue
      const full = path.join(dir, entry)
      try {
        if (fs.statSync(full).isFile()) {
          fs.unlinkSync(full)
          removed.push(full)
        }
      } catch {
        // Ignore locked or already removed files.
      }
    }
  }

  return { removed, method: 'glob' }
}

export function runWordCount(rootFile: string, config: LatexWorkshopConfig): WordCountResult {
  const cmd = config['texcount.path'] || 'texcount'
  const env = cleanChildEnv()
  const res = spawnSync(cmd, ['-inc', '-brief', '-sum=1,1,1,0,0,1,1', rootFile], {
    cwd: path.dirname(rootFile),
    encoding: 'utf-8',
    timeout: 15000,
    env,
    stdio: NON_INTERACTIVE_STDIO,
  })
  const fullRes = spawnSync(cmd, ['-inc', '-total', rootFile], {
    cwd: path.dirname(rootFile),
    encoding: 'utf-8',
    timeout: 15000,
    env,
    stdio: NON_INTERACTIVE_STDIO,
  })
  const rawOutput = (fullRes.stdout || res.stdout || fullRes.stderr || 'texcount unavailable').trim()

  const grab = (re: RegExp): number => {
    const m = re.exec(rawOutput)
    return m ? Number(m[1]) : 0
  }

  const words = grab(/Words in text:\s*(\d+)/i)
  const headers = grab(/Words in headers:\s*(\d+)/i)
  const captions = grab(/Words outside text \(captions, etc\.\):\s*(\d+)/i)
  const mathInline = grab(/Number of math inlines:\s*(\d+)/i)
  const mathDisplay = grab(/Number of math displayed:\s*(\d+)/i)
  const files = grab(/Files:\s*(\d+)/i) || 1

  return { words, headers, captions, mathInline, mathDisplay, files, rawOutput }
}

export function runLinters(
  targetFile: string,
  rootFile: string | null,
  config: LatexWorkshopConfig,
): LatexDiagnostic[] {
  const diagnostics: LatexDiagnostic[] = []
  let idx = 0

  if (config['linting.chktex.enabled'] && fs.existsSync(targetFile)) {
    const cmd = config['linting.chktex.exec.path'] || 'chktex'
    const args = [
      ...(config['linting.chktex.exec.args'] ?? ['-wall', '-n22', '-n30', '-e16', '-q']),
      '-f', '%f:%l:%c:%d:%k:%n:%m\n',
      targetFile,
    ]
    const res = spawnSync(cmd, args, {
      cwd: path.dirname(targetFile),
      encoding: 'utf-8',
      timeout: 10000,
      env: cleanChildEnv(),
      stdio: NON_INTERACTIVE_STDIO,
    })
    for (const line of (res.stdout ?? '').split(/\r?\n/)) {
      const m = /^(.+?):(\d+):(\d+):(\d+):([^:]+):(\d+):(.+)$/.exec(line)
      if (!m) continue
      const kind = m[5]!.toLowerCase()
      diagnostics.push({
        id: `chktex-${idx++}`,
        file: path.resolve(path.dirname(targetFile), m[1]!),
        line: Number(m[2]),
        column: Number(m[3]),
        severity: kind.includes('error') ? 'error' : kind.includes('warn') ? 'warning' : 'info',
        source: 'ChkTeX',
        message: `[${m[6]}] ${m[7]!.trim()}`,
      })
    }
  }

  if (config['linting.lacheck.enabled'] && fs.existsSync(targetFile)) {
    const res = spawnSync('lacheck', [targetFile], {
      cwd: path.dirname(targetFile),
      encoding: 'utf-8',
      timeout: 10000,
      env: cleanChildEnv(),
      stdio: NON_INTERACTIVE_STDIO,
    })
    for (const line of (res.stdout ?? '').split(/\r?\n/)) {
      const m = /^"([^"]+)",\s*line\s*(\d+):\s*(.+)$/.exec(line)
      if (!m) continue
      diagnostics.push({
        id: `lacheck-${idx++}`,
        file: path.resolve(path.dirname(targetFile), m[1]!),
        line: Number(m[2]),
        severity: 'warning',
        source: 'LaCheck',
        message: m[3]!.trim(),
      })
    }
  }

  if (config['linting.duplicateLabel.enabled'] && rootFile && fs.existsSync(rootFile)) {
    const files = collectIncludedTexFiles(rootFile)
    const labelMap = new Map<string, Array<{ file: string; line: number }>>()
    for (const f of files) {
      let text = ''
      try { text = fs.readFileSync(f, 'utf-8') } catch { continue }
      const lines = text.split(/\r?\n/)
      for (let i = 0; i < lines.length; i++) {
        const stripped = lines[i]!.replace(/(^|[^\\])%.*$/, '$1')
        for (const m of stripped.matchAll(/\\label\{([^}]+)\}/g)) {
          const name = m[1]!.trim()
          const list = labelMap.get(name) ?? []
          list.push({ file: f, line: i + 1 })
          labelMap.set(name, list)
        }
      }
    }
    for (const [label, occurrences] of labelMap) {
      if (occurrences.length <= 1) continue
      for (const occ of occurrences) {
        diagnostics.push({
          id: `duplabel-${idx++}`,
          file: occ.file,
          line: occ.line,
          severity: 'warning',
          source: 'DuplicateLabel',
          message: `Duplicate label "${label}" defined ${occurrences.length} times`,
        })
      }
    }
  }

  return diagnostics
}

export function formatDocumentContent(
  filePath: string,
  content: string,
  config: LatexWorkshopConfig,
): { formatted: string; formatter: string; changed: boolean } {
  if (filePath.toLowerCase().endsWith('.bib')) {
    const formatted = formatBibtex(content, config)
    return { formatted, formatter: 'bibtex-formatter', changed: formatted !== content }
  }

  const formatter = config['formatting.latex'] ?? 'latexindent'
  if (formatter === 'none') {
    return { formatted: content, formatter: 'none', changed: false }
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-fmt-'))
  const tmpFile = path.join(tmpDir, path.basename(filePath))
  try {
    fs.writeFileSync(tmpFile, content, 'utf-8')
    const env = cleanChildEnv()
    if (formatter === 'tex-fmt') {
      const res = spawnSync('tex-fmt', ['--stdout', tmpFile], {
        encoding: 'utf-8',
        timeout: 15000,
        env,
        stdio: NON_INTERACTIVE_STDIO,
      })
      if (res.status === 0 && res.stdout) {
        return { formatted: res.stdout, formatter: 'tex-fmt', changed: res.stdout !== content }
      }
    } else {
      const cmd = config['latexindent.path'] || 'latexindent'
      const res = spawnSync(cmd, ['-m', '-l', tmpFile], {
        cwd: tmpDir,
        encoding: 'utf-8',
        timeout: 15000,
        env,
        stdio: NON_INTERACTIVE_STDIO,
      })
      if (res.status === 0 && res.stdout) {
        return { formatted: res.stdout, formatter: 'latexindent', changed: res.stdout !== content }
      }
    }
    return { formatted: content, formatter, changed: false }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

export function formatBibtex(content: string, config: LatexWorkshopConfig): string {
  const indent = config['bibtex-format.tab'] === 'tab'
    ? '\t'
    : ' '.repeat(parseInt(config['bibtex-format.tab'] || '2', 10) || 2)
  const entries: Array<{ key: string; text: string }> = []
  const entryRe = /@([a-zA-Z]+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)\n\}/g
  let lastIdx = 0
  let prefix = ''
  let m: RegExpExecArray | null

  while ((m = entryRe.exec(content)) !== null) {
    if (entries.length === 0) prefix = content.slice(0, m.index).trim()
    const type = m[1]!.toLowerCase()
    const key = m[2]!.trim()
    const bodyLines = m[3]!
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean)
      .map(l => {
        const kv = /^([a-zA-Z0-9_-]+)\s*=\s*(.+)$/.exec(l)
        return kv ? `${indent}${kv[1]!.toLowerCase()} = ${kv[2]}` : `${indent}${l}`
      })
    entries.push({ key, text: `@${type}{${key},\n${bodyLines.join('\n')}\n}` })
    lastIdx = entryRe.lastIndex
  }

  if (entries.length === 0) return content
  if (config['bibtex-format.sort.enabled']) {
    entries.sort((a, b) => a.key.localeCompare(b.key))
  }
  const suffix = content.slice(lastIdx).trim()
  return [prefix, ...entries.map(e => e.text), suffix].filter(Boolean).join('\n\n') + '\n'
}

export function runCheckCites(rootFile: string, config: LatexWorkshopConfig, workspaceDir?: string): CheckCitesResult {
  const outDir = resolveOutDir(rootFile, config['latex.outDir'] || '.output', workspaceDir)
  const base = path.basename(rootFile, path.extname(rootFile))
  const auxFile = path.join(outDir, `${base}.aux`)
  const target = fs.existsSync(auxFile) ? auxFile : rootFile.replace(/\.tex$/i, '.aux')
  const res = spawnSync('checkcites', [target], {
    cwd: path.dirname(rootFile),
    encoding: 'utf-8',
    timeout: 15000,
    env: cleanChildEnv(),
    stdio: NON_INTERACTIVE_STDIO,
  })
  const rawOutput = (res.stdout || res.stderr || 'checkcites unavailable').trim()
  const unused: string[] = []
  const undefinedCites: string[] = []
  let mode: 'none' | 'unused' | 'undef' = 'none'
  for (const line of rawOutput.split(/\r?\n/)) {
    if (/unused references/i.test(line)) { mode = 'unused'; continue }
    if (/undefined references/i.test(line)) { mode = 'undef'; continue }
    const item = /^\s*=>\s*(\S+)/.exec(line)
    if (item) {
      if (mode === 'unused') unused.push(item[1]!)
      else if (mode === 'undef') undefinedCites.push(item[1]!)
    }
  }
  return { unused, undefinedCites, rawOutput }
}

export function runTexdoc(pkgName: string): { ok: boolean; path?: string; message: string } {
  const clean = pkgName.replace(/[^a-zA-Z0-9._-]/g, '')
  if (!clean) return { ok: false, message: 'Invalid package name' }
  const res = spawnSync('texdoc', ['-l', '-M', clean], {
    encoding: 'utf-8',
    timeout: 8000,
    env: cleanChildEnv(),
    stdio: NON_INTERACTIVE_STDIO,
  })
  const firstLine = (res.stdout ?? '').split(/\r?\n/).find(l => l.trim().length > 0)
  if (!firstLine) {
    return { ok: false, message: `No documentation found for "${clean}"` }
  }
  const parts = firstLine.split('\t')
  const docPath = parts[2] ?? parts[0]
  return { ok: true, path: docPath, message: `Found texdoc: ${docPath}` }
}

export function checkEnvironmentToolchain(): ToolEnvCheck[] {
  const probes: Array<{ name: string; command: string; category: ToolEnvCheck['category']; versionArg: string }> = [
    { name: 'latexmk', command: 'latexmk', category: 'tex', versionArg: '-v' },
    { name: 'pdflatex', command: 'pdflatex', category: 'tex', versionArg: '--version' },
    { name: 'xelatex', command: 'xelatex', category: 'tex', versionArg: '--version' },
    { name: 'lualatex', command: 'lualatex', category: 'tex', versionArg: '--version' },
    { name: 'bibtex', command: 'bibtex', category: 'tex', versionArg: '--version' },
    { name: 'biber', command: 'biber', category: 'tex', versionArg: '--version' },
    { name: 'pandoc', command: 'pandoc', category: 'html', versionArg: '--version' },
    { name: 'make4ht', command: 'make4ht', category: 'html', versionArg: '--version' },
    { name: 'synctex', command: 'synctex', category: 'sync', versionArg: 'help' },
    { name: 'pdftoppm', command: 'pdftoppm', category: 'media', versionArg: '-v' },
    { name: 'gs', command: 'gs', category: 'media', versionArg: '--version' },
    { name: 'chktex', command: 'chktex', category: 'lint', versionArg: '--version' },
    { name: 'lacheck', command: 'lacheck', category: 'lint', versionArg: '-h' },
    { name: 'latexindent', command: 'latexindent', category: 'format', versionArg: '--version' },
    { name: 'tex-fmt', command: 'tex-fmt', category: 'format', versionArg: '--version' },
    { name: 'texcount', command: 'texcount', category: 'lint', versionArg: '-ver' },
  ]

  const whichCmd = process.platform === 'win32' ? 'where' : 'which'
  const env = cleanChildEnv()
  return probes.map(probe => {
    const locate = spawnSync(whichCmd, [probe.command], {
      encoding: 'utf-8',
      timeout: 3000,
      env,
      stdio: NON_INTERACTIVE_STDIO,
    })
    const resolvedPath = locate.status === 0
      ? (locate.stdout ?? '').split(/\r?\n/).find(Boolean)?.trim()
      : undefined
    if (!resolvedPath) {
      return { name: probe.name, command: probe.command, available: false, category: probe.category }
    }
    const ver = spawnSync(probe.command, [probe.versionArg], {
      encoding: 'utf-8',
      timeout: 3000,
      env,
      stdio: NON_INTERACTIVE_STDIO,
    })
    const firstLine = `${ver.stdout ?? ''}\n${ver.stderr ?? ''}`
      .split(/\r?\n/)
      .map(s => s.trim())
      .find(Boolean)
    return {
      name: probe.name,
      command: probe.command,
      available: true,
      resolvedPath,
      version: firstLine?.slice(0, 80),
      category: probe.category,
    }
  })
}

function globToRegex(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}
