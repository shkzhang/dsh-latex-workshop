import { DEFAULT_CONFIG } from './defaults.js'
import type { LatexWorkshopConfig, TranslationEngineSettings } from './types.js'

const DIRECT_KEYS = new Set<string>(
  Object.keys(DEFAULT_CONFIG).filter(k => k !== 'extra'),
)

function mergeEngine(
  base: TranslationEngineSettings,
  patch: Partial<TranslationEngineSettings> | undefined,
): TranslationEngineSettings {
  if (!patch) return { ...base }
  const next: TranslationEngineSettings = {
    ...base,
    ...patch,
    extraBody: patch.extraBody !== undefined ? { ...patch.extraBody } : { ...(base.extraBody ?? {}) },
  }
  // Never overwrite an already-stored secret key with a redacted placeholder ('***') or blank string.
  if (patch.apiKey === '***' || patch.apiKey === '') {
    if (base.apiKey && base.apiKey !== '***') {
      next.apiKey = base.apiKey
    } else if (patch.apiKey === '***') {
      delete next.apiKey
    }
  }
  return next
}

/**
 * Merge partial or persisted config onto DEFAULT_CONFIG safely.
 */
export function mergeLatexConfig(
  base: LatexWorkshopConfig,
  patch?: Partial<LatexWorkshopConfig> | Record<string, unknown>,
): LatexWorkshopConfig {
  if (!patch || typeof patch !== 'object') {
    return structuredClone(base)
  }
  const next: LatexWorkshopConfig = structuredClone(base)
  const raw = patch as Record<string, unknown>

  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue
    if (key === 'extra' && typeof value === 'object' && value !== null) {
      next.extra = { ...next.extra, ...(value as Record<string, unknown>) }
      continue
    }
    if (
      key === 'html.translation.google' ||
      key === 'html.translation.microsoft' ||
      key === 'html.translation.ai' ||
      key === 'html.translation.fallback.google' ||
      key === 'html.translation.fallback.microsoft' ||
      key === 'html.translation.fallback.ai'
    ) {
      next[key] = mergeEngine(next[key], value as Partial<TranslationEngineSettings>)
      continue
    }
    if (DIRECT_KEYS.has(key)) {
      ;(next as unknown as Record<string, unknown>)[key] = structuredClone(value)
    } else {
      next.extra[key] = structuredClone(value)
    }
  }
  return next
}

/**
 * Import standard VS Code `settings.json` entries prefixed with `latex-workshop.`.
 * Supports flat translation keys (`html.translation.ai.baseUrl`, etc.) and preserves
 * all 213 `latex-workshop.*` keys without loss.
 */
export function importVsCodeSettings(
  vscodeSettings: Record<string, unknown>,
  base: LatexWorkshopConfig = DEFAULT_CONFIG,
): { config: LatexWorkshopConfig; importedKeys: string[] } {
  const next = structuredClone(base)
  const importedKeys: string[] = []

  const engineFlatMap: Array<[string, keyof LatexWorkshopConfig, keyof TranslationEngineSettings]> = [
    ['html.translation.google.baseUrl', 'html.translation.google', 'baseUrl'],
    ['html.translation.microsoft.baseUrl', 'html.translation.microsoft', 'baseUrl'],
    ['html.translation.microsoft.apiKey', 'html.translation.microsoft', 'apiKey'],
    ['html.translation.microsoft.region', 'html.translation.microsoft', 'region'],
    ['html.translation.ai.baseUrl', 'html.translation.ai', 'baseUrl'],
    ['html.translation.ai.apiKey', 'html.translation.ai', 'apiKey'],
    ['html.translation.ai.model', 'html.translation.ai', 'model'],
    ['html.translation.ai.extraBody', 'html.translation.ai', 'extraBody'],
    ['html.translation.fallback.google.baseUrl', 'html.translation.fallback.google', 'baseUrl'],
    ['html.translation.fallback.microsoft.baseUrl', 'html.translation.fallback.microsoft', 'baseUrl'],
    ['html.translation.fallback.microsoft.apiKey', 'html.translation.fallback.microsoft', 'apiKey'],
    ['html.translation.fallback.microsoft.region', 'html.translation.fallback.microsoft', 'region'],
    ['html.translation.fallback.ai.baseUrl', 'html.translation.fallback.ai', 'baseUrl'],
    ['html.translation.fallback.ai.apiKey', 'html.translation.fallback.ai', 'apiKey'],
    ['html.translation.fallback.ai.model', 'html.translation.fallback.ai', 'model'],
    ['html.translation.fallback.ai.extraBody', 'html.translation.fallback.ai', 'extraBody'],
  ]
  const flatLookup = new Map(engineFlatMap.map(([flat, target, prop]) => [flat, { target, prop }]))

  for (const [fullKey, value] of Object.entries(vscodeSettings)) {
    if (fullKey === 'files.autoSave') {
      const normalized = value === 'off'
        ? 'off'
        : (value === 'onFocusChange' || value === 'onWindowChange')
          ? 'onFocusChange'
          : value === 'afterDelay'
            ? 'afterDelay'
            : null
      if (normalized) {
        next['dsh.editor.autoSave'] = normalized
        importedKeys.push('dsh.editor.autoSave')
      }
      continue
    }
    if (fullKey === 'files.autoSaveDelay' && typeof value === 'number' && Number.isFinite(value)) {
      next['dsh.editor.autoSaveDelay'] = Math.max(200, Math.min(60000, Math.round(value)))
      importedKeys.push('dsh.editor.autoSaveDelay')
      continue
    }
    const key = fullKey.startsWith('latex-workshop.')
      ? fullKey.slice('latex-workshop.'.length)
      : fullKey
    if (!fullKey.startsWith('latex-workshop.') && !DIRECT_KEYS.has(key)) continue

    importedKeys.push(key)
    const flatMatch = flatLookup.get(key)
    if (flatMatch) {
      const targetObj = next[flatMatch.target] as TranslationEngineSettings
      ;(targetObj as unknown as Record<string, unknown>)[flatMatch.prop] = structuredClone(value)
      continue
    }
    if (DIRECT_KEYS.has(key)) {
      ;(next as unknown as Record<string, unknown>)[key] = structuredClone(value)
    } else {
      next.extra[key] = structuredClone(value)
    }
  }

  return { config: next, importedKeys }
}

/**
 * Export DSH LaTeX config back into VS Code `settings.json` format (without secret keys).
 */
export function exportVsCodeSettings(config: LatexWorkshopConfig): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(config)) {
    if (key === 'extra' || key.startsWith('dsh.')) continue
    if (key.startsWith('html.translation.') && typeof value === 'object' && value !== null && 'baseUrl' in value) {
      const eng = value as TranslationEngineSettings
      if (eng.baseUrl) out[`latex-workshop.${key}.baseUrl`] = eng.baseUrl
      if (eng.region) out[`latex-workshop.${key}.region`] = eng.region
      if (eng.model) out[`latex-workshop.${key}.model`] = eng.model
      if (eng.extraBody && Object.keys(eng.extraBody).length > 0) {
        out[`latex-workshop.${key}.extraBody`] = eng.extraBody
      }
      continue
    }
    out[`latex-workshop.${key}`] = value
  }
  for (const [extraKey, extraVal] of Object.entries(config.extra ?? {})) {
    out[`latex-workshop.${extraKey}`] = extraVal
  }
  out['files.autoSave'] = config['dsh.editor.autoSave'] ?? 'afterDelay'
  out['files.autoSaveDelay'] = config['dsh.editor.autoSaveDelay'] ?? 1000
  return out
}

/**
 * Strip inline API keys before sending config over HTTP to browser clients.
 */
export function redactConfigForClient(config: LatexWorkshopConfig): LatexWorkshopConfig {
  const copy = structuredClone(config)
  const keys = [
    'html.translation.google',
    'html.translation.microsoft',
    'html.translation.ai',
    'html.translation.fallback.google',
    'html.translation.fallback.microsoft',
    'html.translation.fallback.ai',
  ] as const
  for (const k of keys) {
    if (copy[k]?.apiKey) {
      copy[k] = { ...copy[k], apiKey: '***' }
    }
  }
  return copy
}
