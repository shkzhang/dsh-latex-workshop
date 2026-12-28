/**
 * Persistent configuration store:
 * - Global config: `$DSH_HOME/dsh-latex-workshop/config.json` (fallback `~/.dsh/dsh-latex-workshop/config.json`)
 * - Per-workspace override: `<workspace>/.dsh-latex.json`
 * - Optional secrets via DSH `credentials` service (never written plaintext when credentials service is available)
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type { LatexWorkshopConfig } from '../shared/types.js'
import { DEFAULT_CONFIG } from '../shared/defaults.js'
import { importVsCodeSettings, mergeLatexConfig } from '../shared/config-schema.js'

export interface DshCredentialsLike {
  resolve?(ref: string): Promise<{ ok: boolean; value?: string }> | Promise<string | undefined>
  get?(ref: string): Promise<string | undefined>
  set?(ref: string, value: string): Promise<unknown>
}

export class LatexConfigStore {
  private readonly globalPath: string
  private globalConfig: LatexWorkshopConfig
  private readonly workspaceCache = new Map<string, Partial<LatexWorkshopConfig>>()

  constructor(
    dshHome?: string,
    private readonly credentials?: DshCredentialsLike,
  ) {
    const baseHome = dshHome || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
    this.globalPath = path.join(baseHome, 'dsh-latex-workshop', 'config.json')
    this.globalConfig = this.loadGlobalFromDisk()
  }

  getGlobalConfig(): LatexWorkshopConfig {
    return structuredClone(this.globalConfig)
  }

  getConfig(workspace?: string): LatexWorkshopConfig {
    if (!workspace) return this.getGlobalConfig()
    const abs = path.resolve(workspace)
    let wsPatch = this.workspaceCache.get(abs)
    if (wsPatch === undefined) {
      wsPatch = this.loadWorkspaceOverride(abs)
      this.workspaceCache.set(abs, wsPatch)
    }
    return mergeLatexConfig(this.globalConfig, wsPatch)
  }

  saveGlobalConfig(patch: Partial<LatexWorkshopConfig>): LatexWorkshopConfig {
    this.globalConfig = mergeLatexConfig(this.globalConfig, patch)
    this.persistJson(this.globalPath, this.globalConfig)
    return this.getGlobalConfig()
  }

  saveWorkspaceConfig(workspace: string, patch: Partial<LatexWorkshopConfig>): LatexWorkshopConfig {
    const abs = path.resolve(workspace)
    const existing = this.loadWorkspaceOverride(abs)
    const mergedOverride = { ...existing, ...patch }
    this.persistJson(path.join(abs, '.dsh-latex.json'), mergedOverride)
    this.workspaceCache.set(abs, mergedOverride)
    return this.getConfig(abs)
  }

  importFromVsCode(
    vscodeJson: Record<string, unknown>,
    workspace?: string,
  ): { config: LatexWorkshopConfig; importedKeys: string[] } {
    const base = workspace ? this.getConfig(workspace) : this.getGlobalConfig()
    const { config, importedKeys } = importVsCodeSettings(vscodeJson, base)
    if (workspace) {
      this.saveWorkspaceConfig(workspace, config)
    } else {
      this.globalConfig = config
      this.persistJson(this.globalPath, this.globalConfig)
    }
    return { config, importedKeys }
  }

  async resolveSecret(ref: string): Promise<string | undefined> {
    if (!this.credentials) return undefined
    try {
      if (typeof this.credentials.resolve === 'function') {
        const res = await this.credentials.resolve(ref)
        if (typeof res === 'string') return res
        if (res && typeof res === 'object' && res.ok && typeof res.value === 'string') {
          return res.value
        }
      }
      if (typeof this.credentials.get === 'function') {
        return await this.credentials.get(ref)
      }
    } catch {
      // Fallback to inline config if credentials service rejects.
    }
    return undefined
  }

  private loadGlobalFromDisk(): LatexWorkshopConfig {
    try {
      if (fs.existsSync(this.globalPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.globalPath, 'utf-8')) as Partial<LatexWorkshopConfig>
        return mergeLatexConfig(DEFAULT_CONFIG, parsed)
      }
    } catch {
      // Malformed config falls back safely to defaults.
    }
    return structuredClone(DEFAULT_CONFIG)
  }

  private loadWorkspaceOverride(absWorkspace: string): Partial<LatexWorkshopConfig> {
    const wsFile = path.join(absWorkspace, '.dsh-latex.json')
    if (fs.existsSync(wsFile)) {
      try {
        return JSON.parse(fs.readFileSync(wsFile, 'utf-8')) as Partial<LatexWorkshopConfig>
      } catch {
        return {}
      }
    }
    return {}
  }

  private persistJson(targetPath: string, data: unknown): void {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    const tmp = `${targetPath}.tmp-${process.pid}`
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf-8', mode: 0o600 })
    let lastError: unknown
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        fs.renameSync(tmp, targetPath)
        return
      } catch (err) {
        lastError = err
        const code = (err as NodeJS.ErrnoException | undefined)?.code
        if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw err
        // Brief busy-wait retry for transient Windows file locks.
        const until = Date.now() + 25 * (attempt + 1)
        while (Date.now() < until) { /* spin */ }
      }
    }
    throw lastError
  }
}
