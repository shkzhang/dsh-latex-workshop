import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { WorkspaceManager } from '../src/engine/workspace-manager.js'
import { registerLatexAgentTools } from '../src/host/agent-tools.js'
import { LatexConfigStore } from '../src/host/config-store.js'

interface Tool {
  name: string
  execute(args: Record<string, unknown>): Promise<Record<string, unknown>>
  output: {
    render(args: object, value: object): unknown
    presentationMeta?(args: object, value: object): unknown
  }
}

it('provides DSH text blocks for every tool and lossless data before and after a root switch', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'latex-tool-output-'))
  const store = new LatexConfigStore(workspace)
  const manager = new WorkspaceManager(ws => store.getConfig(ws), () => {},
    (ws, patch) => store.saveWorkspaceConfig(ws, patch))
  const ctx = new Context()
  const tools = new Map<string, Tool>()
  const provide = ctx.provide('tools', {
    register(tool: Tool) {
      tools.set(tool.name, tool)
      return () => tools.delete(tool.name)
    },
  })
  const dispose = registerLatexAgentTools(ctx, manager, store)
  try {
    await vi.waitFor(() => expect(tools.size).toBe(18))
    for (const tool of tools.values()) {
      expect(tool.output.render({}, {}), tool.name).toStrictEqual([{ type: 'text', text: expect.any(String) }])
    }
    const call = async (name: string, options = {}) => {
      const tool = tools.get(name)!
      const args = { workspace, ...options }
      const value = await tool.execute(args)
      expect(value, name).toStrictEqual(JSON.parse(JSON.stringify(value)))
      expect(tool.output.render(args, value)).toStrictEqual([{ type: 'text', text: expect.any(String) }])
      return value
    }
    for (const file of ['main.tex', 'other.tex']) {
      writeFileSync(join(workspace, file), '\\documentclass{article}\n\\begin{document}\n\\section{Start}\n\\end{document}\n')
    }
    const info = await call('latex_project_info')
    expect(info.build).not.toHaveProperty('pdfMtimeMs')
    expect(info.openAnnotationsCount).toBe(0)
    const target = join(workspace, 'other.tex')
    expect(await call('latex_set_root', { root_file: 'other.tex' })).toMatchObject({ rootFile: target, rootLocked: true })
    expect(await call('latex_project_info')).toMatchObject({ rootFile: target, rootLocked: true })
    expect(await call('latex_outline')).toMatchObject({ rootFile: target })
    const diagnostics = await call('latex_diagnostics')
    expect(tools.get('latex_diagnostics')!.output.presentationMeta!({}, diagnostics)).toStrictEqual({ latexDiagnostics: diagnostics })
    expect(await call('latex_set_root', { root_file: null })).toMatchObject({ rootLocked: false })
  } finally {
    dispose()
    provide()
    ctx.fiber.dispose()
    manager.disposeAll()
    rmSync(workspace, { recursive: true, force: true })
  }
})
