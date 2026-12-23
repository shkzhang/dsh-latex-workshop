/**
 * Host entry point for `dsh-latex-workshop`.
 * Composes configuration persistence, per-workspace LaTeX engine, same-origin
 * PDF/HTML preview server + WebSocket hub, translation service, DSH LLM inline completion,
 * model catalog discovery, and native DSH Agent tools.
 */
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { CompletionCatalog } from './engine/completion/catalog.js'
import { WordDictionaryService } from './engine/completion/dictionary.js'
import { setCustomToolPath } from './engine/proc-env.js'
import { TranslationService, parseJsonStringArray } from './engine/translate/translation.js'
import { WorkspaceManager } from './engine/workspace-manager.js'
import { registerLatexAgentTools } from './host/agent-tools.js'
import { LatexConfigStore, type DshCredentialsLike } from './host/config-store.js'
import { PreviewServer } from './host/preview-server.js'
import { mountHostRoutes, type DshLlmBridge, type DshWebServerLike } from './host/routes.js'
import type { DshModelGroup, WsServerEvent } from './shared/types.js'

export const name = 'dsh-latex-workshop'
export type Config = Record<string, unknown>

const __dirname = path.dirname(fileURLToPath(import.meta.url))
// When compiled to `lib/index.js`, plugin root is `..`; when running from `src/index.ts`, also `..`.
const PLUGIN_ROOT = path.resolve(__dirname, '..')

interface DshHostLlmServiceLike {
  listProviders?: () => Array<{ id: string; name: string }>
  listModels?: (providerId: string) => Promise<Array<{ id: string; name: string }>>
  stream?: (options: Record<string, unknown>) => AsyncIterable<{ type?: string; text?: string; delta?: string; reason?: { kind?: string } }>
  complete?: (req: unknown) => Promise<{ text?: string; content?: string }>
  chat?: (req: unknown) => Promise<{ text?: string; content?: string }>
}

function createDshLlmBridge(ctx: Context): DshLlmBridge {
  let cachedProviders: { at: number; providers: DshModelGroup[] } | null = null

  const getLlm = (): DshHostLlmServiceLike | undefined =>
    ctx.get('llm') as DshHostLlmServiceLike | undefined

  const listProviders = async (forceRefresh = false): Promise<{ providers: DshModelGroup[]; available: boolean }> => {
    const llm = getLlm()
    if (!llm || typeof llm.listProviders !== 'function') {
      return { providers: [], available: Boolean(llm) }
    }
    if (!forceRefresh && cachedProviders && Date.now() - cachedProviders.at < 30_000) {
      return { providers: cachedProviders.providers, available: true }
    }
    const rawProviders = llm.listProviders()
    const providers = await Promise.all(
      rawProviders.map(async p => {
        let models: Array<{ id: string; name: string }> = []
        if (typeof llm.listModels === 'function') {
          try {
            const list = await llm.listModels(p.id)
            models = list.map(m => ({ id: m.id, name: m.name || m.id }))
          } catch {
            // Keep provider visible even if remote model listing fails transiently.
          }
        }
        return { id: p.id, name: p.name || p.id, models }
      }),
    )
    cachedProviders = { at: Date.now(), providers }
    return { providers, available: true }
  }

  const resolveProviderModel = async (
    rawProvider?: string,
    rawModel?: string,
  ): Promise<{ provider: string; model: string }> => {
    let provider = (rawProvider ?? '').trim()
    let model = (rawModel ?? '').trim()
    if (!provider || !model) {
      const catalog = await listProviders(false)
      const firstWithModel = catalog.providers.find(p => p.models.length > 0)
      if (firstWithModel) {
        if (!provider) provider = firstWithModel.id
        if (!model) {
          const matchingProv = catalog.providers.find(p => p.id === provider) ?? firstWithModel
          model = matchingProv.models[0]?.id ?? ''
          provider = matchingProv.id
        }
      }
    }
    return { provider, model }
  }

  const runPrompt = async (opts: {
    provider?: string
    model?: string
    system: string
    userText: string
    maxTokens?: number
    signal?: AbortSignal
  }): Promise<{ text: string; provider: string; model: string }> => {
    const llm = getLlm()
    if (!llm) {
      throw new Error('DSH LLM service is not available.')
    }

    const { provider, model } = await resolveProviderModel(opts.provider, opts.model)

    if (typeof llm.stream === 'function' && provider && model) {
      let text = ''
      const stream = llm.stream({
        provider,
        model,
        system: opts.system,
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: opts.userText }],
          },
        ],
        maxTokens: opts.maxTokens ?? 180,
        purpose: 'session-title',
        signal: opts.signal,
      })
      for await (const chunk of stream) {
        if (opts.signal?.aborted) break
        if (chunk && (chunk.type === 'text-delta' || chunk.type === 'text') && typeof chunk.text === 'string') {
          text += chunk.text
        } else if (chunk && typeof chunk.delta === 'string') {
          text += chunk.delta
        }
      }
      return { text, provider, model }
    }

    const legacyFn = llm.complete ?? llm.chat
    if (typeof legacyFn === 'function') {
      const resp = await legacyFn.call(llm, {
        provider: provider || undefined,
        model: model || undefined,
        messages: [
          { role: 'system', content: opts.system },
          { role: 'user', content: opts.userText },
        ],
        maxTokens: opts.maxTokens ?? 180,
      })
      return { text: resp?.text ?? resp?.content ?? '', provider, model }
    }

    throw new Error('DSH LLM service does not expose stream() or complete() method.')
  }

  async function* streamPrompt(opts: {
    provider?: string
    model?: string
    system: string
    userText: string
    maxTokens?: number
    signal?: AbortSignal
  }): AsyncIterable<{ delta: string; provider: string; model: string }> {
    const llm = getLlm()
    if (!llm) {
      throw new Error('DSH LLM service is not available.')
    }
    const { provider, model } = await resolveProviderModel(opts.provider, opts.model)
    if (typeof llm.stream === 'function' && provider && model) {
      const stream = llm.stream({
        provider,
        model,
        system: opts.system,
        messages: [
          {
            role: 'user',
            content: [{ type: 'text', text: opts.userText }],
          },
        ],
        maxTokens: opts.maxTokens ?? 180,
        purpose: 'session-title',
        signal: opts.signal,
      })
      let stopped = false
      for await (const chunk of stream) {
        if (opts.signal?.aborted) return
        if (chunk.type === 'finish') {
          if (chunk.reason?.kind !== 'stop') throw new Error(`DSH LLM: ${chunk.reason?.kind ?? 'missing finish reason'}`)
          stopped = true
          continue
        }
        if (chunk.type && chunk.type !== 'text-delta' && chunk.type !== 'text') continue
        const delta = chunk.text ?? chunk.delta
        if (delta) yield { delta, provider, model }
      }
      if (!stopped && !opts.signal?.aborted) throw new Error('DSH LLM: stream ended without a finish event')
      return
    }
    const res = await runPrompt(opts)
    if (res.text) {
      yield { delta: res.text, provider: res.provider, model: res.model }
    }
  }

  return {
    listProviders,
    runPrompt,
    streamPrompt,
  }
}

export function apply(ctx: Context): void {
  const credentials = ctx.get('credentials') as DshCredentialsLike | undefined
  const configStore = new LatexConfigStore(process.env.DSH_HOME, credentials)
  setCustomToolPath(configStore.getGlobalConfig()['latex.env.path'])
  const previewServer = new PreviewServer(PLUGIN_ROOT)
  const completionCatalog = new CompletionCatalog(path.join(PLUGIN_ROOT, 'assets', 'data'))
  const dictionaryService = new WordDictionaryService(process.env.DSH_HOME, path.join(PLUGIN_ROOT, 'assets', 'data'))
  const dshLlm = createDshLlmBridge(ctx)

  // Optional DSH LLM bridge for the `dsh` translation engine
  const dshLlmTranslate = async (
    parts: string[],
    sourceLanguage: string,
    targetLanguage: string,
  ): Promise<string[]> => {
    const prompt = [
      `Translate this JSON array of academic LaTeX text fragments from ${sourceLanguage || 'auto'} to ${targetLanguage || 'zh-CN'}.`,
      'Output ONLY a JSON array of translated strings with the exact same length. Preserve placeholder tokens like [[M0]] / [[R0]] and LaTeX math ($...$, $$...$$, \\(...\\), \\[...\\]) verbatim.',
      JSON.stringify(parts),
    ].join('\n')
    const res = await dshLlm.runPrompt({
      system: 'You are a precise academic translator. Output only a JSON string array.',
      userText: prompt,
      maxTokens: 2048,
    })
    const raw = res.text
    const parsed = parseJsonStringArray(raw)
    if (parsed && parsed.length === parts.length) return parsed
    if (parts.length === 1 && raw.trim()) return [raw.trim()]
    throw new Error('DSH LLM translation returned unexpected format.')
  }

  async function* dshLlmTranslateStream(
    text: string,
    sourceLanguage: string,
    targetLanguage: string,
    signal?: AbortSignal,
  ): AsyncIterable<string> {
    const prompt = [
      `Translate the following academic LaTeX text from ${sourceLanguage || 'auto'} to ${targetLanguage || 'zh-CN'}.`,
      'Output ONLY the translated text directly (no JSON, no markdown code fences, no preamble). Preserve placeholder tokens like [[M0]] / [[R0]] and any LaTeX math ($...$, $$...$$, \\(...\\), \\[...\\]) verbatim.',
      '',
      text,
    ].join('\n')
    if (dshLlm.streamPrompt) {
      for await (const chunk of dshLlm.streamPrompt({
        system: 'You are a precise academic translator. Output only the direct translation without explanations or code fences.',
        userText: prompt,
        maxTokens: 2048,
        signal,
      })) {
        if (signal?.aborted) break
        if (chunk.delta) yield chunk.delta
      }
      return
    }
    const res = await dshLlm.runPrompt({
      system: 'You are a precise academic translator. Output only the direct translation without explanations or code fences.',
      userText: prompt,
      maxTokens: 2048,
      signal,
    })
    if (res.text) yield res.text
  }

  const translationService = new TranslationService(
    ref => configStore.resolveSecret(ref),
    dshLlmTranslate,
    dshLlmTranslateStream,
  )

  let broadcastFn: (event: WsServerEvent) => void = () => {}
  const workspaceManager = new WorkspaceManager(
    ws => configStore.getConfig(ws),
    event => broadcastFn(event),
    (ws, patch) => configStore.saveWorkspaceConfig(ws, patch),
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
        dictionaryService,
        dshLlm,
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
