/**
 * Recipe resolution, Magic Comment parsing (%! TeX program / BIB program / root),
 * placeholder substitution (%DOC%, %DOCFILE%, %OUTDIR%, %DIR%, etc.), and Docker wrapping.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { LatexRecipeConfig, LatexToolConfig, LatexWorkshopConfig } from '../../shared/types.js'

export interface MagicComments {
  root?: string
  program?: string
  programArgs?: string[]
  bibProgram?: string
  bibArgs?: string[]
  spellcheck?: string
  encoding?: string
}

export function parseMagicComments(filePath: string): MagicComments {
  if (!fs.existsSync(filePath)) return {}
  let content: string
  try {
    content = fs.readFileSync(filePath, 'utf-8')
  } catch {
    return {}
  }
  const lines = content.split(/\r?\n/).slice(0, 30)
  const result: MagicComments = {}
  const magicRe = /^%\s*!\s*(?:T[eE]X|BIB)\s+([a-zA-Z0-9_-]+)\s*=\s*(.+?)\s*$/i

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    if (!trimmed.startsWith('%')) break
    const m = magicRe.exec(trimmed)
    if (!m) continue
    const key = m[1]!.toLowerCase()
    const val = m[2]!.trim()
    if (key === 'root') result.root = val
    else if (key === 'program' || key === 'ts-program') {
      if (trimmed.toUpperCase().includes('BIB')) result.bibProgram = val
      else result.program = val
    } else if (key === 'options') {
      result.programArgs = splitShellArgs(val)
    } else if (key === 'spellcheck') {
      result.spellcheck = val
    } else if (key === 'encoding') {
      result.encoding = val
    }
  }
  return result
}

export function splitShellArgs(input: string): string[] {
  const args: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (current) {
        args.push(current)
        current = ''
      }
    } else {
      current += ch
    }
  }
  if (current) args.push(current)
  return args
}

export function resolveOutDir(rootFile: string, outDirSetting: string, workspaceDir?: string): string {
  const rootDir = path.dirname(rootFile)
  const expanded = outDirSetting
    .replace(/%DIR%/g, rootDir)
    .replace(/%WORKSPACE_FOLDER%/g, workspaceDir ?? rootDir)
  if (!expanded || expanded === '.') return rootDir
  return path.isAbsolute(expanded) ? path.normalize(expanded) : path.resolve(rootDir, expanded)
}

export function getPdfPath(rootFile: string, config: LatexWorkshopConfig, workspaceDir?: string): string {
  const outDir = resolveOutDir(rootFile, config['latex.outDir'] || '.output', workspaceDir)
  const base = path.basename(rootFile, path.extname(rootFile))
  return path.join(outDir, `${base}.pdf`)
}

export function getHtmlOutDir(rootFile: string, config: LatexWorkshopConfig, workspaceDir?: string): string {
  const setting = config['html.outDir'] || config['latex.outDir'] || '.output'
  return resolveOutDir(rootFile, setting, workspaceDir)
}

export function getHtmlPath(rootFile: string, config: LatexWorkshopConfig, workspaceDir?: string): string {
  const outDir = getHtmlOutDir(rootFile, config, workspaceDir)
  const base = path.basename(rootFile, path.extname(rootFile))
  return path.join(outDir, `${base}.html`)
}

export function expandPlaceholders(
  raw: string,
  rootFile: string,
  outDir: string,
  workspaceDir?: string,
  tmpFile?: string,
): string {
  const dir = path.dirname(rootFile)
  const ext = path.extname(rootFile)
  const docFile = path.basename(rootFile, ext)
  const docFileExt = path.basename(rootFile)
  const docNoExt = path.join(dir, docFile)
  const relDir = workspaceDir ? path.relative(workspaceDir, dir) || '.' : '.'
  const relDoc = workspaceDir ? path.relative(workspaceDir, rootFile) : rootFile

  return raw
    .replace(/%DOC_W32%/g, docNoExt.replace(/\//g, '\\'))
    .replace(/%DOC_EXT_W32%/g, rootFile.replace(/\//g, '\\'))
    .replace(/%DOC_EXT%/g, rootFile)
    .replace(/%DOCFILE_EXT%/g, docFileExt)
    .replace(/%DOCFILE%/g, docFile)
    .replace(/%DOC%/g, docNoExt)
    .replace(/%DIR_W32%/g, dir.replace(/\//g, '\\'))
    .replace(/%DIR%/g, dir)
    .replace(/%OUTDIR_W32%/g, outDir.replace(/\//g, '\\'))
    .replace(/%OUTDIR%/g, outDir)
    .replace(/%RELATIVE_DIR%/g, relDir)
    .replace(/%RELATIVE_DOC%/g, relDoc)
    .replace(/%WORKSPACE_FOLDER%/g, workspaceDir ?? dir)
    .replace(/%TMPFILE%/g, tmpFile ?? rootFile)
}

export function populateTool(
  tool: LatexToolConfig,
  rootFile: string,
  outDir: string,
  workspaceDir?: string,
): LatexToolConfig {
  const args = (tool.args ?? []).map(a => expandPlaceholders(a, rootFile, outDir, workspaceDir))
  const env: Record<string, string> = {}
  if (tool.env) {
    for (const [k, v] of Object.entries(tool.env)) {
      env[k] = expandPlaceholders(v, rootFile, outDir, workspaceDir)
    }
  }
  return {
    name: tool.name,
    command: expandPlaceholders(tool.command, rootFile, outDir, workspaceDir),
    args,
    env: Object.keys(env).length > 0 ? env : undefined,
  }
}

export function wrapWithDockerIfEnabled(
  tool: LatexToolConfig,
  cwd: string,
  config: LatexWorkshopConfig,
): LatexToolConfig {
  if (!config['docker.enabled'] || !config['docker.image.latex']) {
    return tool
  }
  const image = config['docker.image.latex']
  return {
    name: tool.name,
    command: 'docker',
    args: [
      'run',
      '--rm',
      '-w',
      '/data',
      '-v',
      `${cwd}:/data`,
      image,
      tool.command,
      ...(tool.args ?? []),
    ],
    env: tool.env,
  }
}

export function resolveRecipeTools(
  rootFile: string,
  config: LatexWorkshopConfig,
  options: {
    recipeName?: string
    lastUsedRecipe?: string
    workspaceDir?: string
  } = {},
): { recipeName: string; tools: LatexToolConfig[]; outDir: string } {
  const outDir = resolveOutDir(rootFile, config['latex.outDir'] || '.output', options.workspaceDir)
  const recipes = config['latex.recipes'] ?? []
  const allTools = config['latex.tools'] ?? []

  // Magic comment support when recipeName is not explicitly forced
  if (!options.recipeName && !config['latex.build.forceRecipeUsage']) {
    const magic = parseMagicComments(rootFile)
    if (magic.program) {
      const magicTools: LatexToolConfig[] = [
        {
          name: `magic:${magic.program}`,
          command: magic.program,
          args: magic.programArgs ?? [
            '-synctex=1',
            '-interaction=nonstopmode',
            '-file-line-error',
            `-output-directory=${outDir}`,
            rootFile,
          ],
        },
      ]
      if (magic.bibProgram) {
        const docFile = path.basename(rootFile, path.extname(rootFile))
        magicTools.push({
          name: `magic:${magic.bibProgram}`,
          command: magic.bibProgram,
          args: magic.bibArgs ?? [docFile],
        })
        magicTools.push(magicTools[0]!, magicTools[0]!)
      }
      return { recipeName: `magic (${magic.program})`, tools: magicTools, outDir }
    }
  }

  let selected: LatexRecipeConfig | undefined
  if (options.recipeName) {
    selected = recipes.find(r => r.name === options.recipeName)
  } else {
    const def = config['latex.recipe.default']
    if (def === 'lastUsed' && options.lastUsedRecipe) {
      selected = recipes.find(r => r.name === options.lastUsedRecipe)
    } else if (def && def !== 'first' && def !== 'lastUsed') {
      selected = recipes.find(r => r.name === def)
    }
  }
  if (!selected) selected = recipes[0]
  if (!selected) {
    throw new Error('No LaTeX build recipes configured.')
  }

  const tools: LatexToolConfig[] = []
  for (const toolName of selected.tools) {
    const found = allTools.find(t => t.name === toolName)
    if (!found) {
      throw new Error(`Recipe "${selected.name}" references unknown tool "${toolName}".`)
    }
    const populated = populateTool(found, rootFile, outDir, options.workspaceDir)
    tools.push(wrapWithDockerIfEnabled(populated, path.dirname(rootFile), config))
  }

  return { recipeName: selected.name, tools, outDir }
}
