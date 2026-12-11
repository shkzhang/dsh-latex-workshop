/**
 * Headless port of LaTeX-Workshop Plus `src/compile/html.ts`.
 * Builds HTML5 from LaTeX via Pandoc / make4ht, sanitizes Pandoc input,
 * fixes figure* environments, and converts PDF image references to PNG via pdftoppm/gs.
 */
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import type { LatexToolConfig, LatexWorkshopConfig } from '../../shared/types.js'
import { API_ROUTES } from '../../shared/routes.js'
import { cleanChildEnv, NON_INTERACTIVE_STDIO } from '../proc-env.js'
import { preparePandocInput } from './pandoc.js'
import { getHtmlOutDir, getHtmlPath, populateTool } from './recipe.js'

export interface HtmlBuildCallbacks {
  onLog?: (line: string) => void
  onProcess?: (proc: ChildProcess | null) => void
}

export interface HtmlBuildResult {
  success: boolean
  htmlPath: string
  outDir: string
  error?: string
  durationMs: number
}

export function resolveHtmlBuildTools(
  rootFile: string,
  config: LatexWorkshopConfig,
  recipeName?: string,
  workspaceDir?: string,
): { tools: LatexToolConfig[]; outDir: string } {
  const outDir = getHtmlOutDir(rootFile, config, workspaceDir)
  const target = (recipeName || config['html.recipe'] || 'pandoc').trim()
  const allTools = [...(config['html.tools'] ?? []), ...(config['latex.tools'] ?? [])]

  // Check if target matches a recipe in latex.recipes
  const recipe = (config['latex.recipes'] ?? []).find(
    r => r.name === target || r.name.toLowerCase().includes(target.toLowerCase()),
  )
  if (recipe) {
    const resolved = recipe.tools
      .map(name => allTools.find(t => t.name === name))
      .filter((t): t is LatexToolConfig => t !== undefined)
      .map(t => populateTool(t, rootFile, outDir, workspaceDir))
    if (resolved.length > 0) return { tools: resolved, outDir }
  }

  // Otherwise match tool directly by name (e.g. 'pandoc' or 'make4ht')
  const directTool = allTools.find(
    t => t.name.toLowerCase() === target.toLowerCase() || t.command.toLowerCase() === target.toLowerCase(),
  )
  if (directTool) {
    return { tools: [populateTool(directTool, rootFile, outDir, workspaceDir)], outDir }
  }

  // Fallback default pandoc command
  const fallback: LatexToolConfig = {
    name: 'pandoc',
    command: 'pandoc',
    args: [
      '%DOC_EXT%',
      '-f', 'latex',
      '-t', 'html5',
      '--standalone',
      '--mathjax',
      '-o', '%OUTDIR%/%DOCFILE%.html',
    ],
  }
  return { tools: [populateTool(fallback, rootFile, outDir, workspaceDir)], outDir }
}

export async function buildHtmlDocument(
  rootFile: string,
  config: LatexWorkshopConfig,
  options: {
    recipeName?: string
    workspaceDir?: string
    signal?: AbortSignal
    callbacks?: HtmlBuildCallbacks
  } = {},
): Promise<HtmlBuildResult> {
  const start = Date.now()
  const htmlPath = getHtmlPath(rootFile, config, options.workspaceDir)
  const { tools, outDir } = resolveHtmlBuildTools(rootFile, config, options.recipeName, options.workspaceDir)
  const cwd = path.dirname(rootFile)

  fs.mkdirSync(outDir, { recursive: true })
  options.callbacks?.onLog?.(`=== HTML Build Started (${path.basename(rootFile)}) ===`)
  options.callbacks?.onLog?.(`Output directory: ${outDir}`)

  for (const rawTool of tools) {
    if (options.signal?.aborted) {
      return { success: false, htmlPath, outDir, error: 'HTML build aborted', durationMs: Date.now() - start }
    }
    // Ensure %DOC% for pandoc points to the actual .tex file if extension omitted
    const fixedArgs = (rawTool.args ?? []).map(a => {
      if (path.basename(rawTool.command).toLowerCase() === 'pandoc' && a === rootFile.replace(/\.tex$/i, '')) {
        return rootFile
      }
      return a
    })
    const prepared = preparePandocInput({ ...rawTool, args: fixedArgs }, cwd, rootFile)
    try {
      options.callbacks?.onLog?.(`> ${prepared.tool.command} ${(prepared.tool.args ?? []).join(' ')}`)
      const ok = await runStep(prepared.tool, cwd, options.signal, options.callbacks)
      if (!ok) {
        return {
          success: false,
          htmlPath,
          outDir,
          error: `HTML build failed at step "${prepared.tool.name}"`,
          durationMs: Date.now() - start,
        }
      }
    } finally {
      prepared.cleanup()
    }
  }

  if (fs.existsSync(htmlPath)) {
    postProcessHtml(htmlPath, rootFile, outDir, options.callbacks?.onLog)
  }

  options.callbacks?.onLog?.(`=== HTML Build Completed in ${Date.now() - start}ms ===`)
  return {
    success: fs.existsSync(htmlPath),
    htmlPath,
    outDir,
    error: fs.existsSync(htmlPath) ? undefined : `Expected HTML output not found at ${htmlPath}`,
    durationMs: Date.now() - start,
  }
}

function runStep(
  tool: LatexToolConfig,
  cwd: string,
  signal?: AbortSignal,
  callbacks?: HtmlBuildCallbacks,
): Promise<boolean> {
  return new Promise(resolve => {
    const env = cleanChildEnv(tool.env)
    let child: ChildProcess
    try {
      child = spawn(tool.command, tool.args ?? [], {
        cwd,
        env,
        stdio: NON_INTERACTIVE_STDIO,
      })
    } catch (err) {
      callbacks?.onLog?.(`[HTML] Spawn error (${tool.command}): ${err instanceof Error ? err.message : String(err)}`)
      resolve(false)
      return
    }
    callbacks?.onProcess?.(child)

    const onAbort = (): void => {
      try { child.kill('SIGTERM') } catch { /* ignore */ }
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    const emitLines = (chunk: Buffer): void => {
      for (const line of chunk.toString('utf-8').split(/\r?\n/)) {
        if (line.trim()) callbacks?.onLog?.(line)
      }
    }
    child.stdout?.on('data', emitLines)
    child.stderr?.on('data', emitLines)

    child.on('error', err => {
      callbacks?.onLog?.(`[HTML] Spawn error (${tool.command}): ${err.message}`)
      callbacks?.onProcess?.(null)
      signal?.removeEventListener('abort', onAbort)
      resolve(false)
    })
    child.on('close', code => {
      callbacks?.onProcess?.(null)
      signal?.removeEventListener('abort', onAbort)
      resolve(code === 0)
    })
  })
}

/**
 * Post-process Pandoc/make4ht HTML output:
 * - Recover missing figure* images from LaTeX sources
 * - Convert .pdf image references into cached PNGs via pdftoppm/gs
 * - Rewrite relative image URLs to go through DSH html-asset endpoint
 */
export function postProcessHtml(
  htmlPath: string,
  rootFile: string,
  htmlOutDir: string,
  log?: (line: string) => void,
): void {
  try {
    let html = fs.readFileSync(htmlPath, 'utf-8')
    const rootDir = path.dirname(rootFile)

    if (!html.includes('<!-- dsh-lw-post-processed -->')) {
      const allTex = readAllTexContent(rootFile)
      const figures = findAllFiguresInLatex(allTex)
      for (let i = 0; i < figures.length; i++) {
        const fig = figures[i]!
        const figNum = i + 1
        const existingRe = new RegExp(`<figure[^>]*id="${escapeRegExp(fig.label)}"[^>]*>[\\s\\S]*?</figure>`, 'i')
        const existing = html.match(existingRe)
        const encodedDir = encodeURIComponent(htmlOutDir)
        const encodedRoot = encodeURIComponent(rootDir)
        const encodedFile = encodeURIComponent(fig.image)
        const assetSrc = `${API_ROUTES.htmlAsset}?dir=${encodedDir}&root=${encodedRoot}&file=${encodedFile}`
        const figureHtml = `\n<figure id="${escapeAttr(fig.label)}" class="figure-processed">\n<img src="${assetSrc}" alt="${escapeAttr(fig.caption || fig.label)}" style="max-width:100%;height:auto;" />\n<figcaption><strong>Figure ${figNum}:</strong> ${escapeHtml(fig.caption)}</figcaption>\n</figure>`

        if (existing) {
          const imgName = path.basename(fig.image)
          if (!existing[0].includes(imgName) && !existing[0].includes(encodedFile)) {
            html = html.replace(existingRe, figureHtml)
          }
        }
      }
      html = html.replace('</body>', '<!-- dsh-lw-post-processed -->\n</body>')
    }

    html = convertPdfImageReferences(html, htmlPath, rootDir, htmlOutDir, log)
    fs.writeFileSync(htmlPath, html, 'utf-8')
  } catch (err) {
    log?.(`[HTML] Post-process warning: ${err instanceof Error ? err.message : String(err)}`)
  }
}

export function convertPdfImageReferences(
  html: string,
  htmlPath: string,
  rootDir: string,
  htmlOutDir: string,
  log?: (line: string) => void,
): string {
  const htmlDir = path.dirname(htmlPath)
  let count = 0

  const convertRef = (resourceUrl: string): string | undefined => {
    const resolved = resolveHtmlPdfRef(resourceUrl, htmlDir, rootDir)
    if (!resolved) return undefined
    const pngPath = getConvertedPdfImagePath(resolved, htmlOutDir)
    if (!ensurePdfConvertedToPng(resolved, pngPath, log)) return undefined
    count++
    const rel = path.relative(htmlDir, pngPath).split(path.sep).join('/')
    return rel
  }

  html = html.replace(
    /<img\b([^>]*?)\bsrc\s*=\s*(["'])([^"']+\.pdf(?:[?#][^"']*)?)\2([^>]*)>/gi,
    (match, before, quote, url, after) => {
      const converted = convertRef(url)
      return converted ? `<img${before}src=${quote}${converted}${quote}${after}>` : match
    },
  )
  html = html.replace(
    /<embed\b([^>]*?)\bsrc\s*=\s*(["'])([^"']+\.pdf(?:[?#][^"']*)?)\2([^>]*)>/gi,
    (match, before, _quote, url, after) => {
      const converted = convertRef(url)
      return converted
        ? `<img class="lw-converted-pdf-image" src="${escapeAttr(converted)}" alt="${escapeAttr(path.basename(url))}" style="max-width:100%;height:auto;" ${before} ${after}>`
        : match
    },
  )
  if (count > 0) {
    log?.(`[HTML] Converted ${count} PDF figure(s) to PNG for web preview.`)
  }
  return html
}

function resolveHtmlPdfRef(resourceUrl: string, htmlDir: string, rootDir: string): string | undefined {
  const trimmed = resourceUrl.trim()
  if (!trimmed || /^(https?|data|blob|mailto|javascript):/i.test(trimmed)) return undefined

  let resourcePath = trimmed.split(/[?#]/)[0] ?? trimmed
  let searchDirs = [htmlDir, rootDir]
  if (trimmed.includes('?')) {
    const params = new URLSearchParams(trimmed.slice(trimmed.indexOf('?') + 1).split('#')[0])
    if (params.get('file')) {
      resourcePath = params.get('file')!
      searchDirs = [params.get('dir') ?? htmlDir, params.get('root') ?? rootDir, htmlDir, rootDir]
    }
  }
  let decoded = resourcePath
  try { decoded = decodeURIComponent(resourcePath) } catch { /* keep raw */ }
  if (!decoded.toLowerCase().endsWith('.pdf')) return undefined

  const candidates = path.isAbsolute(decoded)
    ? [decoded]
    : [...new Set(searchDirs)].map(d => path.resolve(d, decoded))
  return candidates.find(c => fs.existsSync(c))
}

function getConvertedPdfImagePath(pdfPath: string, htmlOutDir: string): string {
  const hash = crypto.createHash('sha1').update(pdfPath).digest('hex').slice(0, 10)
  const base = path.basename(pdfPath, path.extname(pdfPath)).replace(/[^a-zA-Z0-9._-]+/g, '_')
  return path.join(htmlOutDir, '_lw_pdf_images', `${base}-${hash}.png`)
}

function ensurePdfConvertedToPng(pdfPath: string, pngPath: string, log?: (line: string) => void): boolean {
  try {
    if (fs.existsSync(pngPath)) {
      const srcMtime = fs.statSync(pdfPath).mtimeMs
      const dstMtime = fs.statSync(pngPath).mtimeMs
      if (dstMtime >= srcMtime) return true
    }
    fs.mkdirSync(path.dirname(pngPath), { recursive: true })
    const outPrefix = pngPath.replace(/\.png$/i, '')

    const env = cleanChildEnv()
    const ppm = spawnSync('pdftoppm', ['-png', '-r', '180', '-singlefile', pdfPath, outPrefix], {
      timeout: 20000,
      env,
      stdio: NON_INTERACTIVE_STDIO,
    })
    if (ppm.status === 0 && fs.existsSync(pngPath)) return true

    const gs = spawnSync(
      'gs',
      ['-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=png16m', '-r180', '-dFirstPage=1', '-dLastPage=1', `-sOutputFile=${pngPath}`, pdfPath],
      { timeout: 20000, env, stdio: NON_INTERACTIVE_STDIO },
    )
    if (gs.status === 0 && fs.existsSync(pngPath)) return true
    log?.(`[HTML] Failed to rasterize PDF figure ${path.basename(pdfPath)} (install pdftoppm or gs).`)
    return false
  } catch {
    return false
  }
}

function readAllTexContent(rootFile: string, visited = new Set<string>()): string {
  const abs = path.resolve(rootFile)
  if (visited.has(abs) || !fs.existsSync(abs)) return ''
  visited.add(abs)
  let content = ''
  try { content = fs.readFileSync(abs, 'utf-8') } catch { return '' }
  const dir = path.dirname(abs)
  return content.replace(/\\(?:input|include)\s*\{([^}]+)\}/g, (match, ref: string) => {
    const target = ref.endsWith('.tex') ? path.resolve(dir, ref) : path.resolve(dir, `${ref}.tex`)
    if (fs.existsSync(target)) {
      return `${match}\n${readAllTexContent(target, visited)}`
    }
    return match
  })
}

function findAllFiguresInLatex(content: string): Array<{ image: string; label: string; caption: string }> {
  const figures: Array<{ image: string; label: string; caption: string }> = []
  const figRe = /\\begin\{figure\*?\}([\s\S]*?)\\end\{figure\*?\}/g
  let m: RegExpExecArray | null
  while ((m = figRe.exec(content)) !== null) {
    const body = m[1]!
    const imgMatch = /\\includegraphics(?:\[[^\]]*\])?\{([^}]+)\}/.exec(body)
    const labelMatch = /\\label\{([^}]+)\}/.exec(body)
    const captionMatch = /\\caption(?:\[[^\]]*\])?\{([^}]*)\}/.exec(body)
    if (imgMatch && labelMatch) {
      figures.push({
        image: imgMatch[1]!.trim(),
        label: labelMatch[1]!.trim(),
        caption: (captionMatch?.[1] ?? '').trim(),
      })
    }
  }
  return figures
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
