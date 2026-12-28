/**
 * Native DSH Agent tools for LaTeX Workshop.
 * Allows the AI Agent to build PDF/HTML, inspect parsed diagnostics (instead of raw logs),
 * inspect document outline, count words, check citations, and clean auxiliary files.
 */
import * as path from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { AnnotationAuthor, AnnotationCategory, AnnotationStatus } from '../shared/types.js'
import type { BuildTarget } from '../engine/compile/builder.js'
import { getPdfPath } from '../engine/compile/recipe.js'
import { cleanAuxFiles, runCheckCites, runWordCount } from '../engine/extras/tools.js'
import { synctexBackward, synctexForward } from '../engine/locate/synctex.js'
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

interface WorkingDirectoryServiceLike {
  get?(session: unknown): string | undefined
}

interface ToolsRegistryLike {
  register(tool: Record<string, unknown>): () => void
}

interface LatexTool {
  name: string
  description: string
  parameters: object
  execute(args: Record<string, unknown>, exec?: ToolExecLike): Promise<object>
  output: {
    schema: object
    render(args: unknown, value: Record<string, unknown>): string
    presentationMeta?(args: unknown, value: Record<string, unknown>): object
  }
}

/** Omit unset fields in nested LaTeX records without changing the workbench snapshot.
 * @param value - Tool result or nested field.
 * @returns A copy with absent optional properties omitted; DSH validates all other values.
 */
function omitUnsetFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(omitUnsetFields)
  if (value === null || typeof value !== 'object') return value
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return value
  return Object.fromEntries(Object.entries(value)
    .filter(([, field]) => field !== undefined)
    .map(([key, field]) => [key, omitUnsetFields(field)]))
}

function resolveWorkspaceArg(args: Record<string, unknown>, exec?: ToolExecLike, ctx?: Context): string {
  const fromArg = typeof args.workspace === 'string' && args.workspace.trim() ? args.workspace.trim() : undefined
  const wdService = ctx?.get('workingDirectory') as WorkingDirectoryServiceLike | undefined
  const session = exec?.agent?.session
  let fromWorkingDir: string | undefined
  if (session && typeof wdService?.get === 'function') {
    try {
      const wd = wdService.get(session)
      if (typeof wd === 'string' && wd.trim()) fromWorkingDir = wd.trim()
    } catch {
      // Fall back to session header cwd.
    }
  }
  const fromSession = fromWorkingDir ?? session?.header?.cwd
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

    const register = (tool: LatexTool): void => {
      disposers.push(tools.register({
        ...tool,
        async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
          return omitUnsetFields(await tool.execute(args, exec))
        },
        output: {
          ...tool.output,
          render: (args: unknown, value: Record<string, unknown>) => [
            { type: 'text', text: tool.output.render(args, value) },
          ],
        },
      }))
    }

    // 1. latex_build
    register({
      name: 'latex_build',
      description: 'Compile a LaTeX project in the session workspace to PDF, HTML (via Pandoc/make4ht), or both in parallel. Returns structured build status, output paths, and parsed error/warning diagnostics.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          target: { type: 'string', enum: ['pdf', 'html', 'both'], description: 'Build target. Omit to follow workspace parallel-build configuration.' },
          recipe: { type: 'string', description: 'Optional PDF recipe name from latex.recipes (e.g. "latexmk (xelatex)").' },
          root_file: { type: 'string', description: 'Optional path to switch the workspace root .tex file before building (relative to workspace or absolute).' },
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
        const ws = resolveWorkspaceArg(args, exec, owner)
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
    })

    // 2. latex_diagnostics
    register({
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
        const ws = resolveWorkspaceArg(args, exec, owner)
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
    })

    // 3. latex_outline
    register({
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
        const ws = resolveWorkspaceArg(args, exec, owner)
        const snap = workspaceManager.getOrCreate(ws).getSnapshot()
        return {
          rootFile: snap.rootFile,
          files: snap.files.map(f => ({ relativePath: f.relativePath, isCurrentRoot: f.isCurrentRoot, includedByRoot: f.includedByRoot })),
          outline: snap.outline,
        }
      },
    })

    // 4. latex_wordcount
    register({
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
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        const root = typeof args.root_file === 'string' ? proj.assertInsideWorkspace(args.root_file) : proj.getRootFile()
        if (!root) throw new Error('No root LaTeX file found.')
        return runWordCount(root, configStore.getConfig(ws))
      },
    })

    // 5. latex_clean
    register({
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
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        const root = proj.getRootFile()
        if (!root) throw new Error('No root LaTeX file found.')
        return cleanAuxFiles(root, configStore.getConfig(ws), ws)
      },
    })

    // 6. latex_checkcites
    register({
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
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        const root = proj.getRootFile()
        if (!root) throw new Error('No root LaTeX file found.')
        return runCheckCites(root, configStore.getConfig(ws), ws)
      },
    })

    // 7. latex_project_info
    register({
      name: 'latex_project_info',
      description: 'Inspect the current LaTeX project binding shared with the user’s workbench (rootFile, paperDir, activeFile, available root projects, build state, open review annotations count, and recent standalone history snapshots). Read this after the user changes the main file in the UI.',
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
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        const snap = proj.getSnapshot()
        const openAnns = proj.listAnnotations({ status: 'open' })
        const recentHistory = proj.listHistory().slice(0, 10)
        return {
          workspace: snap.workspace,
          paperDir: snap.paperDir,
          paperDirRelative: snap.paperDirRelative,
          rootFile: snap.rootFile,
          rootLocked: snap.rootLocked,
          activeFile: snap.activeFile,
          rootProjects: snap.rootProjects,
          build: snap.build,
          openAnnotationsCount: openAnns.length,
          openUserAnnotationsCount: openAnns.filter(a => a.author === 'user').length,
          recentHistoryCount: recentHistory.length,
          recentHistory: recentHistory.map(h => ({
            id: h.id,
            relativePath: h.relativePath,
            source: h.source,
            label: h.label,
            added: h.added,
            removed: h.removed,
            timestamp: new Date(h.timestamp).toISOString(),
          })),
        }
      },
    })

    // 8. latex_set_root
    register({
      name: 'latex_set_root',
      description: 'Persist LaTeX project settings for the workspace and immediately synchronize the DSH LaTeX Workbench UI. Use when the user asks to set, switch, unlock, or auto-detect the main .tex file or change the paper directory. Omitted settings are preserved.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          root_file: { type: ['string', 'null'], description: 'Existing root .tex file (relative to workspace or absolute). Set null to clear the binding and auto-detect the root.' },
          paper_dir: { type: 'string', description: 'Existing paper directory to scope the file tree (relative to workspace or absolute). Set an empty string to follow the root file directory.' },
          locked: { type: 'boolean', description: 'Lock the root against automatic switching. Defaults to true when specifying a root file; otherwise preserves the current lock.' },
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) =>
          `Bound LaTeX root to ${val.rootFile} (paperDir: ${val.paperDirRelative ?? val.paperDir}, locked: ${val.rootLocked}).`,
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        if (args.root_file === undefined && args.locked === undefined && args.paper_dir === undefined) {
          throw new Error('Specify root_file, paper_dir, or locked to update the workspace binding.')
        }
        const snap = proj.updateRootBinding({
          rootFile: args.root_file === null || typeof args.root_file === 'string' ? args.root_file : undefined,
          locked: typeof args.locked === 'boolean' ? args.locked : undefined,
          paperDir: typeof args.paper_dir === 'string' ? args.paper_dir : undefined,
        })
        return {
          rootFile: snap.rootFile,
          rootLocked: snap.rootLocked,
          paperDir: snap.paperDir,
          paperDirRelative: snap.paperDirRelative,
          filesCount: snap.files.length,
        }
      },
    })

    // 9. latex_navigate_highlight
    register({
      name: 'latex_navigate_highlight',
      description: 'Open the LaTeX Workbench tab in DSH, navigate to a specific file and line range (optionally syncing PDF/HTML preview), and highlight that region with an attention callout for the user. When the user clicks the highlight, it flashes 3 times and automatically disappears.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['line'],
        properties: {
          file: { type: 'string', description: 'Target .tex/.bib file path (relative to workspace or absolute). Defaults to active/root file.' },
          line: { type: 'number', description: '1-based start line number to jump to and highlight.' },
          end_line: { type: 'number', description: 'Optional 1-based end line number (defaults to line).' },
          view: { type: 'string', enum: ['latex', 'pdf', 'html'], description: 'Preferred pane to ensure visible and focus (default "latex").' },
          message: { type: 'string', description: 'Short callout note shown beside the highlight explaining why the user should inspect this location.' },
          open_tab: { type: 'boolean', description: 'Whether to switch the DSH conversation view to the LaTeX tab automatically (default true).' },
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) =>
          `Navigated & highlighted ${path.basename(String(val.file ?? ''))}:L${val.line}${val.endLine && val.endLine !== val.line ? `-L${val.endLine}` : ''} (${val.view ?? 'latex'})${val.message ? ` — ${val.message}` : ''}`,
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        return proj.navigateHighlight({
          file: typeof args.file === 'string' ? args.file : undefined,
          line: Number(args.line ?? 1),
          endLine: typeof args.end_line === 'number' ? args.end_line : undefined,
          view: (args.view as 'latex' | 'pdf' | 'html' | undefined) ?? 'latex',
          message: typeof args.message === 'string' ? args.message : undefined,
          openTab: args.open_tab !== false,
        })
      },
    })

    // 10. latex_add_annotation
    register({
      name: 'latex_add_annotation',
      description: 'Add a plugin-only review annotation/comment at a specific LaTeX file and line range. Annotations are visible only inside the DSH LaTeX plugin (never written to .tex or PDF), survive small edits and recompiles via anchor relocation, and can be deleted or resolved by the user or AI.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['line', 'content'],
        properties: {
          file: { type: 'string', description: 'Target .tex/.bib file path (relative to workspace or absolute). Defaults to active/root file.' },
          line: { type: 'number', description: '1-based start line number.' },
          end_line: { type: 'number', description: 'Optional 1-based end line number.' },
          content: { type: 'string', description: 'Review note, suggestion, issue, or todo text.' },
          category: { type: 'string', enum: ['comment', 'suggestion', 'issue', 'todo'], description: 'Annotation category (default "comment").' },
          anchor_text: { type: 'string', description: 'Optional exact snippet on the target line used to relocate the annotation after edits.' },
          target_view: { type: 'string', enum: ['latex', 'pdf', 'html'], description: 'Target view hint (default "latex").' },
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) =>
          `Added [${val.category}] annotation ${val.id} at ${val.relativePath}:L${val.line}: ${val.content}`,
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        return proj.addAnnotation({
          file: typeof args.file === 'string' ? args.file : undefined,
          line: Number(args.line ?? 1),
          endLine: typeof args.end_line === 'number' ? args.end_line : undefined,
          anchorText: typeof args.anchor_text === 'string' ? args.anchor_text : undefined,
          targetView: (args.target_view as 'latex' | 'pdf' | 'html' | undefined) ?? 'latex',
          author: 'ai',
          content: String(args.content ?? ''),
          category: (args.category as AnnotationCategory | undefined) ?? 'comment',
        })
      },
    })

    // 11. latex_list_annotations
    register({
      name: 'latex_list_annotations',
      description: 'List review annotations placed on the LaTeX paper by the user or AI. Use this to read user feedback/todos anchored to LaTeX/PDF/HTML positions.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          author: { type: 'string', enum: ['user', 'ai'], description: 'Optional filter by author ("user" or "ai").' },
          status: { type: 'string', enum: ['open', 'resolved'], description: 'Optional filter by status ("open" or "resolved").' },
          file: { type: 'string', description: 'Optional filter by file path.' },
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) => {
          const items = Array.isArray(val.annotations) ? val.annotations as Array<Record<string, unknown>> : []
          if (items.length === 0) return 'No matching LaTeX annotations.'
          return items
            .map(a => `- [${a.id}] (${a.author}/${a.status}/${a.category}) ${a.relativePath}:L${a.line}${a.endLine !== a.line ? `-L${a.endLine}` : ''} — ${a.content}${a.resolutionNote ? ` [Resolution: ${a.resolutionNote}]` : ''}`)
            .join('\n')
        },
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        const annotations = proj.listAnnotations({
          file: typeof args.file === 'string' ? args.file : undefined,
          author: args.author as AnnotationAuthor | undefined,
          status: args.status as AnnotationStatus | undefined,
        })
        return { total: annotations.length, annotations }
      },
    })

    // 12. latex_resolve_annotation
    register({
      name: 'latex_resolve_annotation',
      description: 'Mark a user or AI annotation as resolved (completed) or reopen it, with an optional resolution note.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Annotation ID returned by latex_list_annotations or latex_add_annotation.' },
          status: { type: 'string', enum: ['resolved', 'open'], description: 'Target status (default "resolved").' },
          resolution_note: { type: 'string', description: 'Optional note explaining how the annotation was addressed.' },
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) =>
          `Annotation ${val.id} marked as ${val.status}${val.resolutionNote ? `: ${val.resolutionNote}` : ''}.`,
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        return proj.resolveAnnotation(
          String(args.id),
          (args.status as AnnotationStatus | undefined) ?? 'resolved',
          typeof args.resolution_note === 'string' ? args.resolution_note : undefined,
        )
      },
    })

    // 13. latex_delete_annotation
    register({
      name: 'latex_delete_annotation',
      description: 'Delete a plugin review annotation by ID.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Annotation ID to delete.' },
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) =>
          val.ok ? `Deleted annotation ${val.id}.` : `Annotation ${val.id} not found.`,
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        const id = String(args.id)
        return { id, ok: proj.deleteAnnotation(id) }
      },
    })

    // 14. latex_history
    register({
      name: 'latex_history',
      description: 'List standalone Git-independent LaTeX version history snapshots (editor saves, AI edits, builds, manual checkpoints) with timestamps and line deltas.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          file: { type: 'string', description: 'Optional file path to filter history for.' },
          limit: { type: 'number', description: 'Maximum entries to return (default 20).' },
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) => {
          const list = Array.isArray(val.entries) ? val.entries as Array<Record<string, unknown>> : []
          if (list.length === 0) return 'No LaTeX history snapshots recorded yet.'
          return list
            .map(e => `- [${e.id}] ${e.relativePath} (${e.source}${e.label ? `: ${e.label}` : ''}) +${e.added}/-${e.removed} @ ${new Date(Number(e.timestamp)).toISOString()}`)
            .join('\n')
        },
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        const limit = Math.max(1, Math.min(100, Number(args.limit ?? 20)))
        const entries = proj.listHistory(typeof args.file === 'string' ? args.file : undefined).slice(0, limit)
        return { total: entries.length, entries }
      },
    })

    // 15. latex_diff
    register({
      name: 'latex_diff',
      description: 'Compute a line-level diff between a historical LaTeX snapshot (base_id) and the current file on disk (or another snapshot target_id).',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['base_id'],
        properties: {
          base_id: { type: 'string', description: 'Snapshot ID from latex_history to use as the base.' },
          target_id: { type: 'string', description: 'Target snapshot ID or "current" (default "current").' },
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) => {
          const lines = Array.isArray(val.lines) ? val.lines as Array<{ type: string; oldLine?: number; newLine?: number; text: string }> : []
          const changed = lines.filter(l => l.type !== 'equal')
          const header = `Diff ${val.relativePath}: ${val.baseLabel} -> ${val.targetLabel} (+${val.added} / -${val.removed})`
          if (changed.length === 0) return `${header}\n(No differences)`
          const body = changed.slice(0, 120).map(l => `${l.type === 'add' ? '+' : '-'} L${l.newLine ?? l.oldLine ?? ''}: ${l.text}`).join('\n')
          return `${header}\n${body}${changed.length > 120 ? `\n... (${changed.length - 120} more changed lines)` : ''}`
        },
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        return proj.diffHistory(String(args.base_id), typeof args.target_id === 'string' ? args.target_id : 'current')
      },
    })

    // 16. latex_checkpoint
    register({
      name: 'latex_checkpoint',
      description: 'Create a named standalone LaTeX version snapshot checkpoint (independent of Git) before or after major paper edits.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          file: { type: 'string', description: 'Target file path (defaults to active/root file).' },
          label: { type: 'string', description: 'Human-readable checkpoint label (e.g. "Before rewriting Section 3").' },
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) =>
          `Created checkpoint ${val.id} for ${val.relativePath} (${val.label ?? 'checkpoint'}).`,
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        return proj.createHistoryCheckpoint(
          typeof args.file === 'string' ? args.file : undefined,
          typeof args.label === 'string' ? args.label : undefined,
        )
      },
    })

    // 17. latex_synctex
    register({
      name: 'latex_synctex',
      description: 'Run SyncTeX forward (TeX file:line -> PDF page & coordinates) or backward (PDF page & coordinates -> TeX file:line) resolution.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['direction'],
        properties: {
          direction: { type: 'string', enum: ['forward', 'backward'], description: 'Sync direction.' },
          file: { type: 'string', description: 'TeX file path for forward sync.' },
          line: { type: 'number', description: '1-based line number for forward sync.' },
          column: { type: 'number', description: 'Optional column for forward sync (default 0).' },
          page: { type: 'number', description: '1-based PDF page number for backward sync.' },
          x: { type: 'number', description: 'X coordinate on PDF page for backward sync.' },
          y: { type: 'number', description: 'Y coordinate on PDF page for backward sync.' },
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) => JSON.stringify(val, null, 2),
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        const root = proj.getRootFile()
        if (!root) throw new Error('No root LaTeX file found.')
        const cfg = configStore.getConfig(ws)
        const pdfPath = getPdfPath(root, cfg, ws)
        const synctexCmd = cfg['synctex.path'] || 'synctex'
        if (args.direction === 'forward') {
          const texFile = typeof args.file === 'string' ? proj.assertInsideWorkspace(args.file) : root
          const res = synctexForward(texFile, Number(args.line ?? 1), Number(args.column ?? 0), pdfPath, synctexCmd)
          if (!res) throw new Error('SyncTeX forward lookup returned no match (ensure PDF was compiled with -synctex=1).')
          return res
        }
        const res = synctexBackward(pdfPath, Number(args.page ?? 1), Number(args.x ?? 0), Number(args.y ?? 0), synctexCmd)
        if (!res) throw new Error('SyncTeX backward lookup returned no match.')
        return res
      },
    })

    // 18. latex_read_log
    register({
      name: 'latex_read_log',
      description: 'Read the recent raw compiler log lines from the latest LaTeX/HTML build.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          limit: { type: 'number', description: 'Number of trailing log lines to return (default 100).' },
          workspace: { type: 'string', description: 'Optional workspace directory override.' },
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, val: Record<string, unknown>) =>
          Array.isArray(val.lines) ? (val.lines as string[]).join('\n') : '',
      },
      async execute(args: Record<string, unknown>, exec?: ToolExecLike) {
        const ws = resolveWorkspaceArg(args, exec, owner)
        const proj = workspaceManager.getOrCreate(ws)
        const lines = proj.getRecentLogs(Number(args.limit ?? 100))
        return { count: lines.length, lines }
      },
    })
  }

  ;(ctx.inject as unknown as (services: string[], cb: (owner: Context) => void) => void)(['tools'], mount)

  return () => {
    for (const d of disposers) d()
    disposers.length = 0
  }
}
