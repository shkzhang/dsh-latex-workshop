/**
 * Safe child-process environment and stdio helpers for spawning TeX/Pandoc/SyncTeX tools
 * from inside the Electron-hosted DSH Node runtime without leaking host IPC variables
 * (`ELECTRON_RUN_AS_NODE`, `NODE_CHANNEL_FD`) or allocating unnecessary stdin pipes.
 * Supports user-configured cross-platform extra PATH entries (`latex.env.path`).
 */
import * as path from 'node:path'

const STRIPPED_HOST_ENV_KEYS = [
  'ELECTRON_RUN_AS_NODE',
  'NODE_CHANNEL_FD',
  'NODE_CHANNEL_SERIALIZATION_MODE',
  'NODE_OPTIONS',
] as const

const DARWIN_EXTRA_PATH_ENTRIES = [
  '/Library/TeX/texbin',
  '/opt/homebrew/bin',
  '/usr/local/bin',
]

export const NON_INTERACTIVE_STDIO: ['ignore', 'pipe', 'pipe'] = ['ignore', 'pipe', 'pipe']

let globalCustomToolPath = ''

export function setCustomToolPath(rawPath: string | undefined): void {
  globalCustomToolPath = typeof rawPath === 'string' ? rawPath.trim() : ''
}

export function getCustomToolPath(): string {
  return globalCustomToolPath
}

export function parseCustomPathEntries(rawPath: string, platform: NodeJS.Platform = process.platform): string[] {
  const trimmed = rawPath.trim()
  if (!trimmed) return []
  const out: string[] = []
  for (const line of trimmed.split(/\r?\n/)) {
    const looksWindows = platform === 'win32' || line.includes(';') || /[A-Za-z]:\\/.test(line)
    const parts = looksWindows ? line.split(';') : line.split(':')
    for (const part of parts) {
      const clean = part.trim().replace(/^["']|["']$/g, '')
      if (clean && !out.includes(clean)) {
        out.push(clean)
      }
    }
  }
  return out
}

export function cleanChildEnv(
  extra?: Record<string, string | undefined>,
  customPathOverride?: string,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of STRIPPED_HOST_ENV_KEYS) {
    delete env[key]
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined) env[k] = v
    }
  }

  const pathKey = process.platform === 'win32'
    ? (Object.keys(env).find(k => k.toLowerCase() === 'path') ?? 'PATH')
    : 'PATH'
  const currentPath = env[pathKey] ?? ''
  const parts = currentPath.split(path.delimiter).filter(Boolean)

  // Prepend user-configured custom PATH entries so explicit TeX Live / MiKTeX / Pandoc paths win
  const customEntries = parseCustomPathEntries(
    customPathOverride !== undefined ? customPathOverride : globalCustomToolPath,
  )
  const merged: string[] = []
  for (const dir of customEntries) {
    if (!merged.includes(dir)) merged.push(dir)
  }
  for (const dir of parts) {
    if (!merged.includes(dir)) merged.push(dir)
  }
  if (process.platform === 'darwin') {
    for (const dir of DARWIN_EXTRA_PATH_ENTRIES) {
      if (!merged.includes(dir)) merged.push(dir)
    }
  }
  if (merged.length > 0) {
    env[pathKey] = merged.join(path.delimiter)
  }
  return env
}
