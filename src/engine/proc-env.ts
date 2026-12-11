/**
 * Safe child-process environment and stdio helpers for spawning TeX/Pandoc/SyncTeX tools
 * from inside the Electron-hosted DSH Node runtime without leaking host IPC variables
 * (`ELECTRON_RUN_AS_NODE`, `NODE_CHANNEL_FD`) or allocating unnecessary stdin pipes.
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

export function cleanChildEnv(extra?: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of STRIPPED_HOST_ENV_KEYS) {
    delete env[key]
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined) env[k] = v
    }
  }
  if (process.platform === 'darwin') {
    const currentPath = env.PATH ?? ''
    const parts = currentPath.split(path.delimiter).filter(Boolean)
    let changed = false
    for (const dir of DARWIN_EXTRA_PATH_ENTRIES) {
      if (!parts.includes(dir)) {
        parts.push(dir)
        changed = true
      }
    }
    if (changed) {
      env.PATH = parts.join(path.delimiter)
    }
  }
  return env
}
