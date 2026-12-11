/**
 * Native DSH Agent tools for LaTeX Workshop.
 * Allows the AI Agent to build PDF/HTML, inspect parsed diagnostics (instead of raw logs),
 * inspect document outline, count words, check citations, and clean auxiliary files.
 */
import * as path from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { BuildTarget } from '../engine/compile/builder.js'
import { cleanAuxFiles, runCheckCites, runWordCount } from '../engine/extras/tools.js'
import type { WorkspaceManager } from '../engine/workspace-manager.js'
import type { LatexConfigStore } from './config-store.js'

interface ToolExecLike {
  agent?: {
    session?: {
      header?: {
        cwd?: string
      }
    }
  }
}

interface ToolsRegistryLike {
  register(tool: Record<string, unknown>): () => void
}

function resolveWorkspaceArg(args: Record<string, unknown>, exec?: ToolExecLike): string {
  const fromArg = typeof args.workspace === 'string' && args.workspace.trim() ? args.workspace.trim() : undefined
  const fromSession = exec?.agent?.session?.header?.cwd
  const resolved = fromArg ?? fromSession
  if (!resolved) {
    throw new Error('No workspace directory available for LaTeX tool execution.')
  }
  return path.resolve(resolved)
}

export function registerLatexAgentTools(
  ctx: Context,
  workspaceManager: WorkspaceManager,
  configStore: LatexConfigStore,
): () => void {
  const disposers: Array<() => void> = []

  const mount = (owner: Context): void => {
    const tools = owner.get('tools') as ToolsRegistryLike | undefined
    if (!tools || typeof tools.register !== 'function') return

    // 1. latex_build
    disposers.push(tools.register({
      name: 'latex_build',
      description: 'Compile a LaTeX project in the session workspace to PDF, HTML (via Pandoc/make4ht), or both in parallel. Returns structured build status, output paths, and parsed error/warning diagnostics.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          target: { type: 'string', enum: ['pdf', 'html', 'both'], description: 'Build target. Omit to follow workspace parallel-build configuration.' },
          recipe: { type: 'string', description: 'Optional PDF recipe name from latex.recipes (e.g. "latexmk (xelatex)").' },
          root_file: { type: 'string', description: 'Optional path to root .tex file (relative to workspace or absolute).' },
          workspace: { type: 'string', description: 'Optional workspace directory override; defaults to current session cwd.' },
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            success: { type: 'boolean' },
            target: { type: 'string' },
            recipeName: { type: 'string' },
            pdfPath: { type: 'string' },
            htmlPath: { type: 'string' },
            durationMs: { type: 'number' },
            errorCount: { type: 'number' },
            warningCount: { type: 'number' },
            error: { type: 'string' },
          },
        },
        render: (_args: unknown, val: Record<string, unknown>) => {
          const status = val.success ? 'SUCCESS' : 'FAILED'
          const lines = [
            `LaTeX Build ${status} (${val.target ?? 'pdf'}, ${val.recipeName ?? 'default'}, ${val.durationMs ?? 0}ms)`,
            val.pdfPath ? `PDF: ${val.pdfPath}` : null,
            val.htmlPath ? `HTML: ${val.htmlPath}` : null,
            `Diagnostics: ${val.errorCount ?? 0} error(s), ${val.warningCount ?? 0} warning(s)`,
            val.error ? `Error: ${val.error}` : null,
          ].filter(Boolean)
          const diags = Array.isArray(val.diagnostics) ? val.diagnostics as Array<{ severity: string; file: string; line: number; message: string }> : []
          if (diags.length > 0) {
            lines.push('Top diagnostics:')
            for (const d of diags.slice(0, 15)) {
              lines.push(`- [${d.severity}] ${path.basename(d.file)}:${d.line}: ${d.message}`)
            }
          }
          return lines.join('\n')
        },
        presentationMeta: (_args: unknown, val: Record<string, unknown>) => ({ latexBuild: val }),
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec)
        const proj = workspaceManager.getOrCreate(ws)
        const res = await proj.build({
          target: args.target as BuildTarget | undefined,
          recipeName: typeof args.recipe === 'string' ? args.recipe : undefined,
          rootFile: typeof args.root_file === 'string' ? args.root_file : undefined,
        })
        const errorCount = res.diagnostics.filter(d => d.severity === 'error').length
        const warningCount = res.diagnostics.filter(d => d.severity === 'warning').length
        return {
          success: res.success,
          target: res.target,
          recipeName: res.recipeName ?? '',
          pdfPath: res.pdfPath ?? '',
          htmlPath: res.htmlPath ?? '',
          durationMs: res.durationMs,
          errorCount,
          warningCount,
          error: res.error ?? '',
          diagnostics: res.diagnostics.slice(0, 40),
        }
      },
    }))

    // 2. latex_diagnostics
    disposers.push(tools.register({
      name: 'latex_diagnostics',
      description: 'Return parsed LaTeX/BibTeX/Biber/ChkTeX/DuplicateLabel diagnostics for the current LaTeX workspace.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          run_lint: { type: 'boolean', description: 'Run ChkTeX/LaCheck/DuplicateLabel linters before returning.' },
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) => {
          const diags = Array.isArray(val.diagnostics) ? val.diagnostics as Array<{ severity: string; source: string; file: string; line: number; message: string }> : []
          if (diags.length === 0) return 'No LaTeX diagnostics found.'
          return diags.slice(0, 40).map(d => `[${d.severity}/${d.source}] ${path.basename(d.file)}:${d.line} — ${d.message}`).join('\n')
        },
        presentationMeta: (_args: unknown, val: Record<string, unknown>) => ({ latexDiagnostics: val }),
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec)
        const proj = workspaceManager.getOrCreate(ws)
        const diagnostics = args.run_lint ? proj.runLintNow() : proj.getAllDiagnostics()
        return {
          rootFile: proj.getRootFile(),
          total: diagnostics.length,
          errors: diagnostics.filter(d => d.severity === 'error').length,
          warnings: diagnostics.filter(d => d.severity === 'warning').length,
          diagnostics: diagnostics.slice(0, 80),
        }
      },
    }))

    // 3. latex_outline
    disposers.push(tools.register({
      name: 'latex_outline',
      description: 'Inspect the multi-file section/figure/table structure outline and root/included files of the LaTeX project.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) => JSON.stringify(val, null, 2),
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec)
        const snap = workspaceManager.getOrCreate(ws).getSnapshot()
        return {
          rootFile: snap.rootFile,
          files: snap.files.map(f => ({ relativePath: f.relativePath, isCurrentRoot: f.isCurrentRoot, includedByRoot: f.includedByRoot })),
          outline: snap.outline,
        }
      },
    }))

    // 4. latex_wordcount
    disposers.push(tools.register({
      name: 'latex_wordcount',
      description: 'Run TeXcount on the LaTeX project to count words in text, headers, captions, and equations.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root_file: { type: 'string', description: 'Optional root .tex file path.' },
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) =>
          `Words: ${val.words} | Headers: ${val.headers} | Captions: ${val.captions} | Math: ${val.mathInline} inline, ${val.mathDisplay} display`,
        presentationMeta: (_args: unknown, val: Record<string, unknown>) => ({ latexWordcount: val }),
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec)
        const proj = workspaceManager.getOrCreate(ws)
        const root = typeof args.root_file === 'string' ? proj.assertInsideWorkspace(args.root_file) : proj.getRootFile()
        if (!root) throw new Error('No root LaTeX file found.')
        return runWordCount(root, configStore.getConfig(ws))
      },
    }))

    // 5. latex_clean
    disposers.push(tools.register({
      name: 'latex_clean',
      description: 'Clean auxiliary LaTeX build files (.aux, .log, .bbl, .fdb_latexmk, etc.).',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) =>
          `Cleaned ${Array.isArray(val.removed) ? val.removed.length : 0} file(s) via ${val.method}.`,
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec)
        const proj = workspaceManager.getOrCreate(ws)
        const root = proj.getRootFile()
        if (!root) throw new Error('No root LaTeX file found.')
        return cleanAuxFiles(root, configStore.getConfig(ws), ws)
      },
    }))

    // 6. latex_checkcites
    disposers.push(tools.register({
      name: 'latex_checkcites',
      description: 'Check for unused or undefined BibTeX citations in the LaTeX project.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) => String(val.rawOutput ?? ''),
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec)
        const proj = workspaceManager.getOrCreate(ws)
        const root = proj.getRootFile()
        if (!root) throw new Error('No root LaTeX file found.')
        return runCheckCites(root, configStore.getConfig(ws), ws)
      },
    }))
  }

  ;(ctx.inject as unknown as (services: string[], cb: (owner: Context) => void) => void)(['tools'], mount)

  return () => {
    for (const d of disposers) d()
    disposers.length = 0
  }
}
