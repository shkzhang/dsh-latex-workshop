/**
 * Full LaTeX PDF + HTML + Parallel build orchestrator with process queue,
 * cancellation, clean-and-retry, and real-time streaming callbacks.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import type { BuildState, LatexDiagnostic, LatexToolConfig, LatexWorkshopConfig } from '../../shared/types.js'
import { cleanChildEnv, NON_INTERACTIVE_STDIO } from '../proc-env.js'
import { buildHtmlDocument } from './html.js'
import { getHtmlPath, getPdfPath, resolveRecipeTools } from './recipe.js'
import { collectBuildDiagnostics } from '../parse/log-parser.js'

export type BuildTarget = 'pdf' | 'html' | 'both'

export interface BuildCallbacks {
  onLog?: (line: string, channel: 'pdf' | 'html' | 'system') => void
  onStateChange?: (state: BuildState) => void
  onDiagnostics?: (diagnostics: LatexDiagnostic[]) => void
  onPdfUpdated?: (pdfPath: string, mtimeMs: number) => void
  onHtmlUpdated?: (htmlPath: string, mtimeMs: number) => void
}

export interface BuildRunResult {
  success: boolean
  target: BuildTarget
  recipeName?: string
  pdfPath?: string
  htmlPath?: string
  diagnostics: LatexDiagnostic[]
  error?: string
  durationMs: number
}

export class LatexBuilder {
  private pdfController: AbortController | null = null
  private htmlController: AbortController | null = null
  private activeProcs = new Set<ChildProcess>()
  private lastUsedRecipe: string | undefined
  private state: BuildState = {
    pdfBuilding: false,
    htmlBuilding: false,
    lastStatus: 'idle',
    pdfExists: false,
    htmlExists: false,
  }

  getState(): BuildState {
    return { ...this.state }
  }

  refreshArtifacts(rootFile: string | null, config: LatexWorkshopConfig, workspaceDir?: string): BuildState {
    if (!rootFile) {
      this.state = {
        ...this.state,
        pdfPath: undefined,
        pdfExists: false,
        pdfMtimeMs: undefined,
        htmlPath: undefined,
        htmlExists: false,
        htmlMtimeMs: undefined,
      }
      return this.getState()
    }
    const pdfPath = getPdfPath(rootFile, config, workspaceDir)
    const htmlPath = getHtmlPath(rootFile, config, workspaceDir)
    const pdfStat = safeStat(pdfPath)
    const htmlStat = safeStat(htmlPath)
    this.state = {
      ...this.state,
      pdfPath,
      pdfExists: pdfStat !== null,
      pdfMtimeMs: pdfStat?.mtimeMs,
      htmlPath,
      htmlExists: htmlStat !== null,
      htmlMtimeMs: htmlStat?.mtimeMs,
    }
    return this.getState()
  }

  stopAll(): void {
    this.pdfController?.abort()
    this.htmlController?.abort()
    for (const proc of this.activeProcs) {
      try { proc.kill('SIGTERM') } catch { /* ignore */ }
    }
    this.activeProcs.clear()
  }

  async build(
    rootFile: string,
    config: LatexWorkshopConfig,
    options: {
      target?: BuildTarget
      recipeName?: string
      htmlRecipeName?: string
      workspaceDir?: string
      callbacks?: BuildCallbacks
    } = {},
  ): Promise<BuildRunResult> {
    const start = Date.now()
    const target: BuildTarget = options.target
      ?? (config['htmlPdf.build.parallel.enabled'] ? 'both' : 'pdf')

    if (target === 'both') {
      const [pdfRes, htmlRes] = await Promise.all([
        this.buildPdf(rootFile, config, options),
        this.buildHtml(rootFile, config, options),
      ])
      const success = pdfRes.success && htmlRes.success
      const error = [pdfRes.error, htmlRes.error].filter(Boolean).join('; ') || undefined
      return {
        success,
        target: 'both',
        recipeName: pdfRes.recipeName,
        pdfPath: pdfRes.pdfPath,
        htmlPath: htmlRes.htmlPath,
        diagnostics: pdfRes.diagnostics,
        error,
        durationMs: Date.now() - start,
      }
    }

    if (target === 'html') {
      return this.buildHtml(rootFile, config, options)
    }

    return this.buildPdf(rootFile, config, options)
  }

  private async buildPdf(
    rootFile: string,
    config: LatexWorkshopConfig,
    options: {
      recipeName?: string
      workspaceDir?: string
      callbacks?: BuildCallbacks
    },
  ): Promise<BuildRunResult> {
    const start = Date.now()
    this.pdfController?.abort()
    const controller = new AbortController()
    this.pdfController = controller

    let resolved: { recipeName: string; tools: LatexToolConfig[]; outDir: string }
    try {
      resolved = resolveRecipeTools(rootFile, config, {
        recipeName: options.recipeName,
        lastUsedRecipe: this.lastUsedRecipe,
        workspaceDir: options.workspaceDir,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.updateState({ pdfBuilding: false, lastStatus: 'error', lastError: message }, options.callbacks)
      return { success: false, target: 'pdf', diagnostics: [], error: message, durationMs: Date.now() - start }
    }

    this.lastUsedRecipe = resolved.recipeName
    fs.mkdirSync(resolved.outDir, { recursive: true })
    const pdfPath = getPdfPath(rootFile, config, options.workspaceDir)
    const cwd = path.dirname(rootFile)

    this.updateState({
      pdfBuilding: true,
      lastRecipe: resolved.recipeName,
      lastStatus: 'building',
      lastError: undefined,
      pdfPath,
    }, options.callbacks)

    options.callbacks?.onLog?.(`=== PDF Build Started: ${resolved.recipeName} (${path.basename(rootFile)}) ===`, 'pdf')
    options.callbacks?.onLog?.(`Output directory: ${resolved.outDir}`, 'pdf')

    let combinedOutput = ''
    let stepFailed: string | undefined

    for (const tool of resolved.tools) {
      if (controller.signal.aborted) {
        stepFailed = 'Build cancelled'
        break
      }
      options.callbacks?.onLog?.(`> ${tool.command} ${(tool.args ?? []).join(' ')}`, 'pdf')
      // For bibtex when outDir !== cwd, run in outDir or set BIBINPUTS so it finds .aux & .bib
      const isBibtex = path.basename(tool.command).toLowerCase() === 'bibtex'
      const toolCwd = isBibtex && resolved.outDir !== cwd ? resolved.outDir : cwd
      const extraEnv: Record<string, string> = isBibtex && resolved.outDir !== cwd
        ? { BIBINPUTS: `${cwd}${path.delimiter}${process.env.BIBINPUTS ?? ''}`, BSTINPUTS: `${cwd}${path.delimiter}${process.env.BSTINPUTS ?? ''}` }
        : {}

      const stepRes = await this.execTool(tool, toolCwd, extraEnv, controller.signal, line => {
        combinedOutput += line + '\n'
        options.callbacks?.onLog?.(line, 'pdf')
      })
      if (!stepRes.ok) {
        stepFailed = `Tool "${tool.name}" exited with code ${stepRes.code ?? 'error'}`
        break
      }
    }

    const diagnostics = collectBuildDiagnostics(rootFile, resolved.outDir, combinedOutput)
    options.callbacks?.onDiagnostics?.(diagnostics)

    const pdfStat = safeStat(pdfPath)
    const success = stepFailed === undefined && pdfStat !== null
    const durationMs = Date.now() - start

    this.updateState({
      pdfBuilding: false,
      lastStatus: success ? 'success' : 'error',
      lastBuildAt: Date.now(),
      lastDurationMs: durationMs,
      lastError: stepFailed ?? (pdfStat ? undefined : `PDF output not produced at ${pdfPath}`),
      pdfPath,
      pdfExists: pdfStat !== null,
      pdfMtimeMs: pdfStat?.mtimeMs,
    }, options.callbacks)

    options.callbacks?.onLog?.(
      success
        ? `=== PDF Build Succeeded in ${durationMs}ms ===`
        : `=== PDF Build Failed (${stepFailed ?? 'missing PDF'}) ===`,
      'pdf',
    )

    if (pdfStat) {
      options.callbacks?.onPdfUpdated?.(pdfPath, pdfStat.mtimeMs)
    }

    if (this.pdfController === controller) {
      this.pdfController = null
    }

    return {
      success,
      target: 'pdf',
      recipeName: resolved.recipeName,
      pdfPath,
      diagnostics,
      error: stepFailed,
      durationMs,
    }
  }

  private async buildHtml(
    rootFile: string,
    config: LatexWorkshopConfig,
    options: {
      htmlRecipeName?: string
      workspaceDir?: string
      callbacks?: BuildCallbacks
    },
  ): Promise<BuildRunResult> {
    this.htmlController?.abort()
    const controller = new AbortController()
    this.htmlController = controller

    const htmlPath = getHtmlPath(rootFile, config, options.workspaceDir)
    this.updateState({ htmlBuilding: true, htmlPath }, options.callbacks)

    const res = await buildHtmlDocument(rootFile, config, {
      recipeName: options.htmlRecipeName,
      workspaceDir: options.workspaceDir,
      signal: controller.signal,
      callbacks: {
        onLog: line => options.callbacks?.onLog?.(line, 'html'),
        onProcess: proc => {
          if (proc) this.activeProcs.add(proc)
        },
      },
    })

    const htmlStat = safeStat(res.htmlPath)
    this.updateState({
      htmlBuilding: false,
      htmlPath: res.htmlPath,
      htmlExists: htmlStat !== null,
      htmlMtimeMs: htmlStat?.mtimeMs,
      ...(this.state.pdfBuilding ? {} : {
        lastStatus: res.success ? 'success' : 'error',
        lastBuildAt: Date.now(),
        lastDurationMs: res.durationMs,
        lastError: res.error,
      }),
    }, options.callbacks)

    if (htmlStat) {
      options.callbacks?.onHtmlUpdated?.(res.htmlPath, htmlStat.mtimeMs)
    }

    if (this.htmlController === controller) {
      this.htmlController = null
    }

    return {
      success: res.success,
      target: 'html',
      recipeName: options.htmlRecipeName ?? config['html.recipe'],
      htmlPath: res.htmlPath,
      diagnostics: res.error
        ? [{ id: 'html-err-0', file: rootFile, line: 1, severity: 'error', source: 'HTML', message: res.error }]
        : [],
      error: res.error,
      durationMs: res.durationMs,
    }
  }

  private execTool(
    tool: LatexToolConfig,
    cwd: string,
    extraEnv: Record<string, string>,
    signal: AbortSignal,
    onLine: (line: string) => void,
  ): Promise<{ ok: boolean; code: number | null }> {
    return new Promise(resolve => {
      const env = cleanChildEnv({
        max_print_line: '10000',
        ...(tool.env ?? {}),
        ...extraEnv,
      })
      let child: ChildProcess
      try {
        child = spawn(tool.command, tool.args ?? [], {
          cwd,
          env,
          stdio: NON_INTERACTIVE_STDIO,
        })
      } catch (err) {
        onLine(`[Error] Failed to spawn "${tool.command}": ${err instanceof Error ? err.message : String(err)}`)
        resolve({ ok: false, code: null })
        return
      }
      this.activeProcs.add(child)

      const onAbort = (): void => {
        try { child.kill('SIGTERM') } catch { /* ignore */ }
      }
      signal.addEventListener('abort', onAbort, { once: true })

      const handleData = (buf: Buffer): void => {
        for (const line of buf.toString('utf-8').split(/\r?\n/)) {
          if (line.length > 0) onLine(line)
        }
      }
      child.stdout?.on('data', handleData)
      child.stderr?.on('data', handleData)

      child.on('error', err => {
        onLine(`[Error] Failed to spawn "${tool.command}": ${err.message}`)
        this.activeProcs.delete(child)
        signal.removeEventListener('abort', onAbort)
        resolve({ ok: false, code: null })
      })
      child.on('close', code => {
        this.activeProcs.delete(child)
        signal.removeEventListener('abort', onAbort)
        resolve({ ok: code === 0, code })
      })
    })
  }

  private updateState(patch: Partial<BuildState>, callbacks?: BuildCallbacks): void {
    this.state = { ...this.state, ...patch }
    callbacks?.onStateChange?.(this.getState())
  }
}

function safeStat(filePath: string): fs.Stats | null {
  try {
    return fs.statSync(filePath)
  } catch {
    return null
  }
}
