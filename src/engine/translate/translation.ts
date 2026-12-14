/**
 * Headless port of LaTeX-Workshop Plus `src/preview/translation.ts` with DSH LLM support.
 * Supports Google, Microsoft, OpenAI-compatible AI, and DSH's configured LLM provider,
 * with automatic fallback, retries, and in-memory caching.
 */
import * as crypto from 'node:crypto'
import type {
  LatexWorkshopConfig,
  TranslationEngineName,
  TranslationEngineSettings,
  TranslationRequestPayload,
  TranslationResponsePayload,
} from '../../shared/types.js'

export type SecretResolver = (ref: string) => Promise<string | undefined>
export type DshLlmTranslator = (
  parts: string[],
  sourceLanguage: string,
  targetLanguage: string,
) => Promise<string[]>

export type DshLlmStreamTranslator = (
  text: string,
  sourceLanguage: string,
  targetLanguage: string,
  signal?: AbortSignal,
) => AsyncIterable<string>

export interface StreamTranslationResult {
  engine: TranslationEngineName
  targetLanguage: string
  text: string
  cached: boolean
  fallback?: boolean
}

export class TranslationService {
  private readonly cache = new Map<string, TranslationResponsePayload>()

  constructor(
    private readonly resolveSecret?: SecretResolver,
    private readonly dshLlmTranslate?: DshLlmTranslator,
    private readonly dshLlmTranslateStream?: DshLlmStreamTranslator,
  ) {}

  clearCache(): void {
    this.cache.clear()
  }

  async translate(
    request: TranslationRequestPayload,
    config: LatexWorkshopConfig,
  ): Promise<TranslationResponsePayload> {
    const engineName = request.engine ?? config['html.translation.engine'] ?? 'google'
    const sourceLanguage = request.sourceLanguage ?? config['html.translation.sourceLanguage'] ?? 'auto'
    const targetLanguage = request.targetLanguage ?? config['html.translation.targetLanguage'] ?? 'zh-CN'
    const parts = request.parts.map(p => p.trim())
    if (parts.length === 0) {
      return { engine: engineName, targetLanguage, translatedParts: [], cached: true }
    }

    try {
      return await this.runEngine(engineName, parts, sourceLanguage, targetLanguage, config, false)
    } catch (primaryErr) {
      if (!config['html.translation.fallback.enabled']) {
        throw primaryErr
      }
      const fallbackEngine = config['html.translation.fallback.engine'] ?? 'google'
      try {
        const res = await this.runEngine(fallbackEngine, parts, sourceLanguage, targetLanguage, config, true)
        return { ...res, fallback: true }
      } catch (fallbackErr) {
        const pMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
        const fMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)
        throw new Error(`Primary (${engineName}) failed: ${pMsg}; Fallback (${fallbackEngine}) failed: ${fMsg}`)
      }
    }
  }

  /**
   * Translates a single text/LaTeX block with real-time token streaming for AI / DSH engines.
   * Non-streaming engines (Google / Microsoft) and cache hits emit a single delta before resolving.
   */
  async translateSingleStream(
    rawText: string,
    config: LatexWorkshopConfig,
    options: {
      engine?: TranslationEngineName
      sourceLanguage?: string
      targetLanguage?: string
      signal?: AbortSignal
      onDelta?: (accumulated: string, info: { engine: TranslationEngineName; fallback?: boolean }) => void
    } = {},
  ): Promise<StreamTranslationResult> {
    const engineName = options.engine ?? config['html.translation.engine'] ?? 'google'
    const sourceLanguage = options.sourceLanguage ?? config['html.translation.sourceLanguage'] ?? 'auto'
    const targetLanguage = options.targetLanguage ?? config['html.translation.targetLanguage'] ?? 'zh-CN'
    const text = rawText.trim()
    if (!text) {
      return { engine: engineName, targetLanguage, text: '', cached: true }
    }

    try {
      return await this.runSingleStreamEngine(engineName, text, sourceLanguage, targetLanguage, config, false, options)
    } catch (primaryErr) {
      if (options.signal?.aborted || !config['html.translation.fallback.enabled']) {
        throw primaryErr
      }
      const fallbackEngine = config['html.translation.fallback.engine'] ?? 'google'
      try {
        const res = await this.runSingleStreamEngine(
          fallbackEngine,
          text,
          sourceLanguage,
          targetLanguage,
          config,
          true,
          options,
        )
        return { ...res, fallback: true }
      } catch (fallbackErr) {
        const pMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
        const fMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)
        throw new Error(`Primary (${engineName}) failed: ${pMsg}; Fallback (${fallbackEngine}) failed: ${fMsg}`)
      }
    }
  }

  private async runSingleStreamEngine(
    engine: TranslationEngineName,
    text: string,
    sourceLanguage: string,
    targetLanguage: string,
    config: LatexWorkshopConfig,
    isFallback: boolean,
    options: {
      signal?: AbortSignal
      onDelta?: (accumulated: string, info: { engine: TranslationEngineName; fallback?: boolean }) => void
    },
  ): Promise<StreamTranslationResult> {
    const settings = this.getEngineSettings(engine, config, isFallback)
    const cacheKey = crypto
      .createHash('sha1')
      .update(JSON.stringify([engine, settings.baseUrl, settings.model, sourceLanguage, targetLanguage, [text]]))
      .digest('hex')

    const hit = this.cache.get(cacheKey)
    if (hit && hit.translatedParts[0]) {
      const cachedText = hit.translatedParts[0]
      options.onDelta?.(cachedText, { engine, fallback: isFallback || undefined })
      return { engine, targetLanguage, text: cachedText, cached: true, fallback: isFallback || undefined }
    }

    if (engine === 'dsh' && this.dshLlmTranslateStream) {
      let acc = ''
      for await (const delta of this.dshLlmTranslateStream(text, sourceLanguage, targetLanguage, options.signal)) {
        if (options.signal?.aborted) break
        if (!delta) continue
        acc += delta
        options.onDelta?.(acc, { engine, fallback: isFallback || undefined })
      }
      const cleaned = stripMarkdownCodeFences(acc)
      if (!cleaned) {
        throw new Error('DSH LLM streaming translation returned empty output.')
      }
      this.cache.set(cacheKey, { engine, targetLanguage, translatedParts: [cleaned], cached: false })
      return { engine, targetLanguage, text: cleaned, cached: false, fallback: isFallback || undefined }
    }

    if (engine === 'ai') {
      const cleaned = await this.translateAiStream(
        text,
        sourceLanguage,
        targetLanguage,
        settings,
        acc => options.onDelta?.(acc, { engine, fallback: isFallback || undefined }),
        options.signal,
      )
      this.cache.set(cacheKey, { engine, targetLanguage, translatedParts: [cleaned], cached: false })
      return { engine, targetLanguage, text: cleaned, cached: false, fallback: isFallback || undefined }
    }

    const res = await this.runEngine(engine, [text], sourceLanguage, targetLanguage, config, isFallback)
    const out = res.translatedParts[0] ?? ''
    if (out) {
      options.onDelta?.(out, { engine: res.engine, fallback: isFallback || undefined })
    }
    return {
      engine: res.engine,
      targetLanguage: res.targetLanguage,
      text: out,
      cached: res.cached,
      fallback: isFallback || undefined,
    }
  }

  async testConnection(
    engine: TranslationEngineName,
    config: LatexWorkshopConfig,
    isFallback = false,
  ): Promise<{ ok: boolean; sample?: string; latencyMs: number; error?: string }> {
    const start = Date.now()
    try {
      const res = await this.runEngine(
        engine,
        ['LaTeX Workshop translation connection test.'],
        'en',
        config['html.translation.targetLanguage'] || 'zh-CN',
        config,
        isFallback,
        true,
      )
      return {
        ok: true,
        sample: res.translatedParts[0] ?? '',
        latencyMs: Date.now() - start,
      }
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  private async runEngine(
    engine: TranslationEngineName,
    parts: string[],
    sourceLanguage: string,
    targetLanguage: string,
    config: LatexWorkshopConfig,
    isFallback: boolean,
    bypassCache = false,
  ): Promise<TranslationResponsePayload> {
    const settings = this.getEngineSettings(engine, config, isFallback)
    const retries = isFallback
      ? (config['html.translation.fallback.maxRetries'] ?? 2)
      : (config['html.translation.maxRetries'] ?? 2)

    const cacheKey = crypto
      .createHash('sha1')
      .update(JSON.stringify([engine, settings.baseUrl, settings.model, sourceLanguage, targetLanguage, parts]))
      .digest('hex')

    if (!bypassCache) {
      const hit = this.cache.get(cacheKey)
      if (hit) return { ...hit, cached: true }
    }

    let lastErr: unknown
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        let translatedParts: string[]
        if (engine === 'google') {
          translatedParts = await this.translateGoogle(parts, sourceLanguage, targetLanguage, settings)
        } else if (engine === 'microsoft') {
          translatedParts = await this.translateMicrosoft(parts, sourceLanguage, targetLanguage, settings)
        } else if (engine === 'dsh') {
          if (!this.dshLlmTranslate) {
            throw new Error('DSH built-in LLM service is unavailable in this host session.')
          }
          translatedParts = await this.dshLlmTranslate(parts, sourceLanguage, targetLanguage)
        } else {
          translatedParts = await this.translateAi(parts, sourceLanguage, targetLanguage, settings)
        }
        const payload: TranslationResponsePayload = {
          engine,
          targetLanguage,
          translatedParts,
          cached: false,
        }
        if (!bypassCache) this.cache.set(cacheKey, payload)
        return payload
      } catch (err) {
        lastErr = err
        if (attempt < retries) {
          await new Promise(r => setTimeout(r, 350 * (attempt + 1)))
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr))
  }

  private getEngineSettings(
    engine: TranslationEngineName,
    config: LatexWorkshopConfig,
    isFallback: boolean,
  ): TranslationEngineSettings {
    if (engine === 'dsh') return { baseUrl: 'dsh://llm' }
    if (isFallback) {
      if (engine === 'google') return config['html.translation.fallback.google']
      if (engine === 'microsoft') return config['html.translation.fallback.microsoft']
      return config['html.translation.fallback.ai']
    }
    if (engine === 'google') return config['html.translation.google']
    if (engine === 'microsoft') return config['html.translation.microsoft']
    return config['html.translation.ai']
  }

  private async resolveApiKey(settings: TranslationEngineSettings): Promise<string> {
    if (settings.credentialRef && this.resolveSecret) {
      const fromCred = await this.resolveSecret(settings.credentialRef)
      if (fromCred) return fromCred
    }
    if (settings.apiKey && settings.apiKey !== '***') {
      return settings.apiKey
    }
    return ''
  }

  private async translateGoogle(
    parts: string[],
    sourceLanguage: string,
    targetLanguage: string,
    settings: TranslationEngineSettings,
  ): Promise<string[]> {
    const baseUrl = settings.baseUrl || 'https://translate.googleapis.com/translate_a/single'
    const results: string[] = []
    for (const part of parts) {
      if (!part) {
        results.push('')
        continue
      }
      const url = new URL(baseUrl)
      url.searchParams.set('client', 'gtx')
      url.searchParams.set('sl', sourceLanguage || 'auto')
      url.searchParams.set('tl', targetLanguage || 'zh-CN')
      url.searchParams.set('dt', 't')
      url.searchParams.set('q', part)

      const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(15000) })
      if (!resp.ok) throw new Error(`Google Translate HTTP ${resp.status}`)
      const data = (await resp.json()) as unknown[]
      const segments = Array.isArray(data[0]) ? (data[0] as unknown[][]) : []
      const text = segments.map(s => (typeof s[0] === 'string' ? s[0] : '')).join('')
      results.push(text || part)
    }
    return results
  }

  private async translateMicrosoft(
    parts: string[],
    sourceLanguage: string,
    targetLanguage: string,
    settings: TranslationEngineSettings,
  ): Promise<string[]> {
    const apiKey = await this.resolveApiKey(settings)
    if (!apiKey) throw new Error('Microsoft Translator API key is not configured.')
    const baseUrl = settings.baseUrl || 'https://api.cognitive.microsofttranslator.com/translate'
    const url = new URL(baseUrl)
    url.searchParams.set('api-version', '3.0')
    url.searchParams.set('to', targetLanguage || 'zh-Hans')
    if (sourceLanguage && sourceLanguage !== 'auto') {
      url.searchParams.set('from', sourceLanguage)
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Ocp-Apim-Subscription-Key': apiKey,
    }
    if (settings.region) headers['Ocp-Apim-Subscription-Region'] = settings.region

    const resp = await fetch(url.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify(parts.map(text => ({ text }))),
      signal: AbortSignal.timeout(20000),
    })
    if (!resp.ok) throw new Error(`Microsoft Translator HTTP ${resp.status}`)
    const data = (await resp.json()) as Array<{ translations?: Array<{ text?: string }> }>
    return parts.map((orig, idx) => data[idx]?.translations?.[0]?.text ?? orig)
  }

  private async translateAi(
    parts: string[],
    sourceLanguage: string,
    targetLanguage: string,
    settings: TranslationEngineSettings,
  ): Promise<string[]> {
    const apiKey = await this.resolveApiKey(settings)
    const baseUrl = settings.baseUrl || 'https://api.openai.com/v1/chat/completions'
    const model = settings.model || 'gpt-4o-mini'
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`

    const prompt = [
      `Translate the following JSON array of academic LaTeX text fragments from ${sourceLanguage || 'auto'} into ${targetLanguage || 'zh-CN'}.`,
      'Return ONLY a valid JSON array of strings of the exact same length. Preserve academic terminology, placeholder tokens like [[M0]] / [[R0]], and any LaTeX math ($...$, $$...$$, \\(...\\), \\[...\\]) verbatim without modifying or translating them.',
      JSON.stringify(parts),
    ].join('\n')

    const body = {
      model,
      temperature: 0.2,
      ...(settings.extraBody ?? {}),
      messages: [
        { role: 'system', content: 'You are a precise academic translator. Output only a JSON array of translated strings.' },
        { role: 'user', content: prompt },
      ],
    }

    const resp = await fetch(baseUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    })
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '')
      throw new Error(`AI Translate HTTP ${resp.status}: ${errText.slice(0, 200)}`)
    }
    const json = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> }
    const content = json.choices?.[0]?.message?.content?.trim() ?? ''
    const parsed = parseJsonStringArray(content)
    if (parsed && parsed.length === parts.length) {
      return parsed
    }
    if (parts.length === 1 && content) {
      return [content.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()]
    }
    throw new Error('AI translation returned malformed array length.')
  }

  private async translateAiStream(
    text: string,
    sourceLanguage: string,
    targetLanguage: string,
    settings: TranslationEngineSettings,
    onDelta: (accumulated: string) => void,
    signal?: AbortSignal,
  ): Promise<string> {
    const apiKey = await this.resolveApiKey(settings)
    const baseUrl = settings.baseUrl || 'https://api.openai.com/v1/chat/completions'
    const model = settings.model || 'gpt-4o-mini'
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`

    const prompt = [
      `Translate the following academic LaTeX text from ${sourceLanguage || 'auto'} into ${targetLanguage || 'zh-CN'}.`,
      'Output ONLY the translated text directly (no JSON, no markdown code fences, no preamble). Preserve academic terminology, placeholder tokens like [[M0]] / [[R0]], and any LaTeX math ($...$, $$...$$, \\(...\\), \\[...\\]) verbatim without modifying or translating them.',
      '',
      text,
    ].join('\n')

    const body = {
      model,
      temperature: 0.2,
      ...(settings.extraBody ?? {}),
      stream: true,
      messages: [
        { role: 'system', content: 'You are a precise academic translator. Output only the direct translation without explanations or code fences.' },
        { role: 'user', content: prompt },
      ],
    }

    const timeoutSignal = AbortSignal.timeout(45000)
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal

    const resp = await fetch(baseUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: combinedSignal,
    })
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '')
      throw new Error(`AI Translate HTTP ${resp.status}: ${errText.slice(0, 200)}`)
    }

    const contentType = resp.headers.get('content-type') ?? ''
    // Graceful fallback if an OpenAI-compatible proxy returns non-SSE JSON despite stream:true
    if (contentType.includes('application/json') || !resp.body) {
      const json = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> }
      const content = stripMarkdownCodeFences(json.choices?.[0]?.message?.content ?? '')
      if (!content) throw new Error('AI translation returned empty content.')
      onDelta(content)
      return content
    }

    const reader = resp.body.getReader()
    const decoder = new TextDecoder()
    let sseBuf = ''
    let acc = ''

    try {
      while (true) {
        if (signal?.aborted) break
        const { done, value } = await reader.read()
        if (done) break
        sseBuf += decoder.decode(value, { stream: true })
        let nl = sseBuf.indexOf('\n')
        while (nl >= 0) {
          const line = sseBuf.slice(0, nl).trim()
          sseBuf = sseBuf.slice(nl + 1)
          nl = sseBuf.indexOf('\n')
          if (!line.startsWith('data:')) continue
          const data = line.slice(5).trim()
          if (!data || data === '[DONE]') continue
          try {
            const parsed = JSON.parse(data) as {
              choices?: Array<{ delta?: { content?: string }; text?: string }>
            }
            const delta = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.text ?? ''
            if (delta) {
              acc += delta
              onDelta(stripMarkdownCodeFences(acc, true))
            }
          } catch {
            // Ignore malformed SSE comment/keepalive frames.
          }
        }
      }
    } finally {
      try { reader.releaseLock() } catch { /* ignore */ }
    }

    const finalText = stripMarkdownCodeFences(acc)
    if (!finalText) {
      throw new Error('AI streaming translation returned empty output.')
    }
    return finalText
  }
}

function stripMarkdownCodeFences(raw: string, partial = false): string {
  let out = raw.replace(/^```(?:[a-zA-Z0-9_-]+)?\s*\r?\n?/, '')
  if (!partial) {
    out = out.replace(/\r?\n?```\s*$/, '').trim()
  }
  return out
}

export function parseJsonStringArray(raw: string): string[] | null {
  const cleaned = raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim()
  try {
    const parsed = JSON.parse(cleaned)
    if (Array.isArray(parsed) && parsed.every(item => typeof item === 'string')) {
      return parsed
    }
  } catch {
    const start = cleaned.indexOf('[')
    const end = cleaned.lastIndexOf(']')
    if (start >= 0 && end > start) {
      try {
        const sliced = JSON.parse(cleaned.slice(start, end + 1))
        if (Array.isArray(sliced) && sliced.every(item => typeof item === 'string')) {
          return sliced
        }
      } catch {
        return null
      }
    }
  }
  return null
}
