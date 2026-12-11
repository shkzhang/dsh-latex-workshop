/**
 * Host entry point for `dsh-latex-workshop`.
 * Composes configuration persistence, per-workspace LaTeX engine, same-origin
 * PDF/HTML preview server + WebSocket hub, translation service, and native DSH Agent tools.
 */
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { CompletionCatalog } from './engine/completion/catalog.js'
import { TranslationService, parseJsonStringArray } from './engine/translate/translation.js'
import { WorkspaceManager } from './engine/workspace-manager.js'
import { registerLatexAgentTools } from './host/agent-tools.js'
import { LatexConfigStore, type DshCredentialsLike } from './host/config-store.js'
import { PreviewServer } from './host/preview-server.js'
import { mountHostRoutes, type DshWebServerLike } from './host/routes.js'
import type { WsServerEvent } from './shared/types.js'

export const name = 'dsh-latex-workshop'

export const Config = z.object({}).description('LaTeX Workshop Plus plugin configuration')
export type Config = Record<string, unknown>

const __dirname = path.dirname(fileURLToPath(import.meta.url))
// When compiled to `lib/index.js`, plugin root is `..`; when running from `src/index.ts`, also `..`.
const PLUGIN_ROOT = path.resolve(__dirname, '..')

export function apply(ctx: Context): void {
  const credentials = ctx.get('credentials') as DshCredentialsLike | undefined
  const configStore = new LatexConfigStore(process.env.DSH_HOME, credentials)
  const previewServer = new PreviewServer(PLUGIN_ROOT)
  const completionCatalog = new CompletionCatalog(path.join(PLUGIN_ROOT, 'assets', 'data'))

  // Optional DSH LLM bridge for the `dsh` translation engine
  const dshLlmTranslate = async (
    parts: string[],
    sourceLanguage: string,
    targetLanguage: string,
  ): Promise<string[]> => {
    const llm = ctx.get('llm') as {
      complete?: (req: unknown) => Promise<{ text?: string; content?: string }>
      chat?: (req: unknown) => Promise<{ text?: string; content?: string }>
    } | undefined
    if (!llm) {
      throw new Error('DSH LLM service is not available; configure Google/Microsoft/AI engine instead.')
    }
    const prompt = [
      `Translate this JSON array of academic LaTeX text fragments from ${sourceLanguage || 'auto'} to ${targetLanguage || 'zh-CN'}.`,
      'Output ONLY a JSON array of translated strings with the exact same length.',
      JSON.stringify(parts),
    ].join('\n')
    const fn = llm.complete ?? llm.chat
    if (typeof fn !== 'function') {
      throw new Error('DSH LLM service does not expose a direct completion method.')
    }
    const resp = await fn.call(llm, {
      messages: [
        { role: 'system', content: 'You are a precise academic translator. Output only a JSON string array.' },
        { role: 'user', content: prompt },
      ],
    })
    const raw = resp?.text ?? resp?.content ?? ''
    const parsed = parseJsonStringArray(raw)
    if (parsed && parsed.length === parts.length) return parsed
    if (parts.length === 1 && raw.trim()) return [raw.trim()]
    throw new Error('DSH LLM translation returned unexpected format.')
  }

  const translationService = new TranslationService(
    ref => configStore.resolveSecret(ref),
    dshLlmTranslate,
  )

  let broadcastFn: (event: WsServerEvent) => void = () => {}
  const workspaceManager = new WorkspaceManager(
    ws => configStore.getConfig(ws),
    event => broadcastFn(event),
  )

  ctx.effect(() => () => {
    workspaceManager.disposeAll()
  }, 'dsh-latex-workshop: dispose workspaces')

  // Mount HTTP + WebSocket routes whenever webServer is available (Desktop & Web profiles)
  ;(ctx.inject as unknown as (services: string[], cb: (owner: Context) => void) => void)(
    ['webServer'],
    webCtx => {
      const webServer = webCtx.get('webServer') as DshWebServerLike | undefined
      if (!webServer || typeof webServer.register !== 'function') return
      const mounted = mountHostRoutes({
        webServer,
        workspaceManager,
        configStore,
        previewServer,
        translationService,
        completionCatalog,
      })
      broadcastFn = mounted.broadcast
      webCtx.effect(() => () => {
        broadcastFn = () => {}
        mounted.dispose()
      }, 'dsh-latex-workshop: webServer routes')
    },
  )

  // Register native DSH Agent tools (gated by config['dsh.agentTools.enabled'])
  if (configStore.getGlobalConfig()['dsh.agentTools.enabled'] !== false) {
    const disposeTools = registerLatexAgentTools(ctx, workspaceManager, configStore)
    ctx.effect(() => disposeTools, 'dsh-latex-workshop: agent tools')
  }
}

export * from './shared/types.js'
export * from './shared/defaults.js'
export * from './shared/config-schema.js'
export * from './shared/routes.js'
