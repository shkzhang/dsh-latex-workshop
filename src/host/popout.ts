/**
 * Launches a standalone, address-bar-free application window for a LaTeX workspace
 * using an installed Chromium-family browser (`--app=<url>`), with automatic fallback
 * to the OS default browser when none is installed.
 */
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { spawn } from 'node:child_process'
import type { StandaloneWindowBounds } from '../shared/types.js'
import { ROUTE_PREFIX } from '../shared/routes.js'

const DEFAULT_POPOUT_WIDTH = 1380
const DEFAULT_POPOUT_HEIGHT = 880
const MIN_POPOUT_WIDTH = 640
const MIN_POPOUT_HEIGHT = 480
const MAX_POPOUT_WIDTH = 7680
const MAX_POPOUT_HEIGHT = 4320
const MAX_TRACKED_WORKSPACES = 64

export function sanitizeStandaloneWindowBounds(raw: unknown): StandaloneWindowBounds | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const x = typeof obj.x === 'number' && Number.isFinite(obj.x) ? Math.round(obj.x) : NaN
  const y = typeof obj.y === 'number' && Number.isFinite(obj.y) ? Math.round(obj.y) : NaN
  const width = typeof obj.width === 'number' && Number.isFinite(obj.width) ? Math.round(obj.width) : NaN
  const height = typeof obj.height === 'number' && Number.isFinite(obj.height) ? Math.round(obj.height) : NaN
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) {
    return null
  }
  // Ignore OS-minimized or sentinel coordinates (e.g., Windows -32000,-32000 or collapsed frames)
  if (x < -10_000 || x > 10_000 || y < -10_000 || y > 10_000) return null
  if (width < 320 || height < 240) return null

  const clampedW = Math.max(MIN_POPOUT_WIDTH, Math.min(MAX_POPOUT_WIDTH, width))
  const clampedH = Math.max(MIN_POPOUT_HEIGHT, Math.min(MAX_POPOUT_HEIGHT, height))
  const screenWidth =
    typeof obj.screenWidth === 'number' && Number.isFinite(obj.screenWidth) && obj.screenWidth >= 320
      ? Math.round(obj.screenWidth)
      : undefined
  const screenHeight =
    typeof obj.screenHeight === 'number' && Number.isFinite(obj.screenHeight) && obj.screenHeight >= 240
      ? Math.round(obj.screenHeight)
      : undefined
  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
      ? obj.updatedAt
      : Date.now()
  return {
    x,
    y,
    width: clampedW,
    height: clampedH,
    ...(screenWidth ? { screenWidth } : {}),
    ...(screenHeight ? { screenHeight } : {}),
    updatedAt,
  }
}

interface PersistedPopoutBoundsFile {
  version: 1
  last?: StandaloneWindowBounds
  byWorkspace: Record<string, StandaloneWindowBounds>
}

/**
 * Durable host-side persistence for standalone LaTeX window geometry (`x, y, width, height`).
 * Stored under `$DSH_HOME/dsh-latex-workshop/popout-bounds.json` so geometry survives
 * DSH restarts and random localhost port changes.
 */
export class PopoutBoundsStore {
  private readonly filePath: string
  private data: PersistedPopoutBoundsFile

  constructor(dshHome?: string) {
    const baseHome = dshHome || process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
    this.filePath = path.join(baseHome, 'dsh-latex-workshop', 'popout-bounds.json')
    this.data = this.load()
  }

  private load(): PersistedPopoutBoundsFile {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { version: 1, byWorkspace: {} }
      }
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as Partial<PersistedPopoutBoundsFile>
      const last = sanitizeStandaloneWindowBounds(parsed?.last) ?? undefined
      const byWorkspace: Record<string, StandaloneWindowBounds> = {}
      if (parsed?.byWorkspace && typeof parsed.byWorkspace === 'object') {
        for (const [wsKey, val] of Object.entries(parsed.byWorkspace)) {
          const clean = sanitizeStandaloneWindowBounds(val)
          if (clean) byWorkspace[wsKey] = clean
        }
      }
      return { version: 1, ...(last ? { last } : {}), byWorkspace }
    } catch {
      return { version: 1, byWorkspace: {} }
    }
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const entries = Object.entries(this.data.byWorkspace)
      if (entries.length > MAX_TRACKED_WORKSPACES) {
        entries.sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0))
        this.data.byWorkspace = Object.fromEntries(entries.slice(0, MAX_TRACKED_WORKSPACES))
      }
      const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf-8')
      try {
        fs.renameSync(tmp, this.filePath)
      } catch {
        fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf-8')
        try { fs.unlinkSync(tmp) } catch { /* ignore */ }
      }
    } catch {
      // Non-fatal if disk is read-only.
    }
  }

  get(workspace?: string): StandaloneWindowBounds | null {
    if (workspace) {
      const abs = path.resolve(workspace)
      const exact = this.data.byWorkspace[abs]
      if (exact) return { ...exact }
    }
    return this.data.last ? { ...this.data.last } : null
  }

  save(workspace: string | undefined, raw: unknown): StandaloneWindowBounds | null {
    const clean = sanitizeStandaloneWindowBounds(raw)
    if (!clean) return null
    clean.updatedAt = Date.now()
    this.data.last = clean
    if (workspace) {
      this.data.byWorkspace[path.resolve(workspace)] = clean
    }
    this.persist()
    return { ...clean }
  }
}

export function buildChromiumAppArgs(url: string, bounds?: StandaloneWindowBounds | null): string[] {
  const width = bounds?.width ?? DEFAULT_POPOUT_WIDTH
  const height = bounds?.height ?? DEFAULT_POPOUT_HEIGHT
  const args = [
    `--app=${url}`,
    '--new-window',
    `--window-size=${Math.round(width)},${Math.round(height)}`,
  ]
  if (bounds && Number.isFinite(bounds.x) && Number.isFinite(bounds.y)) {
    args.push(`--window-position=${Math.round(bounds.x)},${Math.round(bounds.y)}`)
  }
  return args
}

export const POPOUT_TOKEN_QUERY = 'popout_token'
export const POPOUT_COOKIE_PREFIX = 'dsh-latex-popout-'
const POPOUT_LAUNCH_TOKEN_TTL_MS = 120_000
const MAX_POPOUT_TOKENS = 64

function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  return bufA.byteLength === bufB.byteLength && crypto.timingSafeEqual(bufA, bufB)
}

function readHeaderValue(
  headers: Record<string, string | string[] | undefined> | Headers | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined
  if (typeof (headers as Headers).get === 'function') {
    return (headers as Headers).get(name) ?? undefined
  }
  const record = headers as Record<string, string | string[] | undefined>
  const direct = record[name] ?? record[name.toLowerCase()]
  if (typeof direct === 'string') return direct
  if (Array.isArray(direct) && direct.length > 0) return direct.join('; ')
  return undefined
}

function extractCookieValues(rawCookie: string, name: string): string[] {
  const out: string[] = []
  for (const part of rawCookie.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    if (part.slice(0, eq).trim() === name) {
      const val = part.slice(eq + 1).trim()
      if (val) out.push(val)
    }
  }
  return out
}

/**
 * Manages scoped authentication for popped-out standalone LaTeX windows on DSH 0.3+,
 * where `ctx.webServer` enforces auth by default and external browsers do not share
 * Electron's private `dsh-desktop-session` cookie.
 *
 * Flow:
 * 1. Only an already-authenticated DSH client can call `POST /dsh-latex-workshop/api/popout`,
 *    which mints a short-lived, single-use `popout_token`.
 * 2. The standalone window opens `/dsh-latex-workshop/standalone?...&popout_token=<tok>`,
 *    exchanges it for an `HttpOnly; SameSite=Strict; Path=/dsh-latex-workshop` cookie,
 *    and immediately 303-redirects to the clean URL without the token.
 * 3. Subsequent `/dsh-latex-workshop/*` HTTP and `/dsh-latex-workshop/ws` requests from
 *    that standalone window authenticate via the cookie while remaining behind DSH's
 *    Host/Origin trust fence.
 */
export class PopoutAuthManager {
  private readonly launchTokens = new Map<string, { workspace: string; expiresAt: number }>()
  private readonly sessionTokens = new Set<string>()
  private readonly launchTtlMs: number

  constructor(launchTtlMs = POPOUT_LAUNCH_TOKEN_TTL_MS) {
    this.launchTtlMs = launchTtlMs
  }

  private pruneExpired(now: number): void {
    for (const [token, entry] of this.launchTokens) {
      if (entry.expiresAt <= now) this.launchTokens.delete(token)
    }
  }

  cookieName(hostHeader?: string): string {
    const normalized = (hostHeader ?? '').trim().toLowerCase() || '127.0.0.1'
    const digest = crypto.createHash('sha256').update(normalized).digest('base64url').slice(0, 12)
    return `${POPOUT_COOKIE_PREFIX}${digest}`
  }

  mintLaunchToken(workspace: string, now = Date.now()): string {
    this.pruneExpired(now)
    const token = crypto.randomBytes(32).toString('base64url')
    this.launchTokens.set(token, { workspace, expiresAt: now + this.launchTtlMs })
    while (this.launchTokens.size > MAX_POPOUT_TOKENS) {
      const oldest = this.launchTokens.keys().next().value
      if (oldest !== undefined) this.launchTokens.delete(oldest)
      else break
    }
    return token
  }

  hasValidLaunchToken(token: string | null | undefined, now = Date.now()): boolean {
    if (!token || token.length < 16 || token.length > 128) return false
    this.pruneExpired(now)
    for (const key of this.launchTokens.keys()) {
      if (constantTimeEqual(token, key)) return true
    }
    return false
  }

  redeemLaunchToken(token: string | null | undefined, now = Date.now()): string | null {
    if (!token || token.length < 16 || token.length > 128) return null
    this.pruneExpired(now)
    let matchedKey: string | null = null
    for (const key of this.launchTokens.keys()) {
      if (constantTimeEqual(token, key)) {
        matchedKey = key
        break
      }
    }
    if (!matchedKey) return null
    this.launchTokens.delete(matchedKey)
    const sessionSecret = crypto.randomBytes(32).toString('base64url')
    this.sessionTokens.add(sessionSecret)
    while (this.sessionTokens.size > MAX_POPOUT_TOKENS) {
      const oldest = this.sessionTokens.values().next().value
      if (oldest !== undefined) this.sessionTokens.delete(oldest)
      else break
    }
    return sessionSecret
  }

  hasValidSessionCookie(
    headers: Record<string, string | string[] | undefined> | Headers | undefined,
  ): boolean {
    if (this.sessionTokens.size === 0) return false
    const rawCookie = readHeaderValue(headers, 'cookie')
    if (!rawCookie) return false
    const host = readHeaderValue(headers, 'host')
    const values = extractCookieValues(rawCookie, this.cookieName(host))
    for (const val of values) {
      for (const secret of this.sessionTokens) {
        if (constantTimeEqual(val, secret)) return true
      }
    }
    return false
  }

  buildSetCookieHeader(hostHeader: string | undefined, sessionSecret: string, secure: boolean): string {
    const parts = [
      `${this.cookieName(hostHeader)}=${sessionSecret}`,
      'HttpOnly',
      `Path=${ROUTE_PREFIX}`,
      'SameSite=Strict',
    ]
    if (secure) parts.push('Secure')
    return parts.join('; ')
  }

  clear(): void {
    this.launchTokens.clear()
    this.sessionTokens.clear()
  }
}

export interface PopoutLaunchResult {
  ok: boolean
  mode: 'app-window' | 'browser'
  browserName: string
  url: string
  alreadyOpen?: boolean
  focused?: boolean
}

interface BrowserCandidate {
  name: string
  bin: string
}

const DARWIN_CHROMIUM_APPS = [
  { name: 'Google Chrome', app: 'Google Chrome.app', exe: 'Google Chrome', bundleId: 'com.google.Chrome' },
  { name: 'Microsoft Edge', app: 'Microsoft Edge.app', exe: 'Microsoft Edge', bundleId: 'com.microsoft.edgemac' },
  { name: 'Brave Browser', app: 'Brave Browser.app', exe: 'Brave Browser', bundleId: 'com.brave.Browser' },
  { name: 'Chromium', app: 'Chromium.app', exe: 'Chromium', bundleId: 'org.chromium.Chromium' },
  { name: 'Vivaldi', app: 'Vivaldi.app', exe: 'Vivaldi', bundleId: 'com.vivaldi.Vivaldi' },
] as const

const DARWIN_SKIP_VOLUMES = new Set(['Preboot', 'VM', 'Update', 'Recovery', 'xarts', 'iSCPreboot', 'Hardware'])

function listMountedDarwinVolumeAppDirs(): string[] {
  try {
    const entries = fs.readdirSync('/Volumes')
    const dirs: string[] = []
    for (const entry of entries) {
      if (!entry || entry.startsWith('.') || DARWIN_SKIP_VOLUMES.has(entry)) continue
      dirs.push(path.join('/Volumes', entry, 'Applications'))
    }
    return dirs
  } catch {
    return []
  }
}

function resolveEnvBrowserOverride(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): BrowserCandidate | null {
  const raw = (env.DSH_LATEX_POPOUT_BROWSER || env.CHROME_BIN || '').trim()
  if (!raw) return null
  if (platform === 'darwin' && raw.endsWith('.app')) {
    const base = path.basename(raw, '.app')
    return { name: base, bin: path.join(raw, 'Contents', 'MacOS', base) }
  }
  const base = path.basename(raw).replace(/\.exe$/i, '')
  return { name: base || 'Chromium', bin: raw }
}

export function findChromiumAppCandidates(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  extraDarwinAppDirs?: string[],
): BrowserCandidate[] {
  const out: BrowserCandidate[] = []
  const override = resolveEnvBrowserOverride(env, platform)
  if (override) out.push(override)

  if (platform === 'darwin') {
    const homeDir = env.HOME || os.homedir()
    const rawDirs = [
      '/Applications',
      ...(homeDir ? [path.join(homeDir, 'Applications')] : []),
      ...(extraDarwinAppDirs ?? listMountedDarwinVolumeAppDirs()),
    ]
    const appDirs = [...new Set(rawDirs.filter(Boolean))]
    for (const spec of DARWIN_CHROMIUM_APPS) {
      for (const dir of appDirs) {
        out.push({
          name: spec.name,
          bin: path.join(dir, spec.app, 'Contents', 'MacOS', spec.exe),
        })
      }
    }
    return out
  }
  if (platform === 'win32') {
    const roots = [
      env.PROGRAMFILES,
      env['PROGRAMFILES(X86)'],
      env.LOCALAPPDATA,
    ].filter((r): r is string => Boolean(r))
    const rels: Array<{ name: string; rel: string }> = [
      { name: 'Google Chrome', rel: path.join('Google', 'Chrome', 'Application', 'chrome.exe') },
      { name: 'Microsoft Edge', rel: path.join('Microsoft', 'Edge', 'Application', 'msedge.exe') },
      { name: 'Brave Browser', rel: path.join('BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') },
    ]
    for (const item of rels) {
      for (const root of roots) {
        out.push({ name: item.name, bin: path.join(root, item.rel) })
      }
    }
    return out
  }
  out.push(
    { name: 'Google Chrome', bin: '/usr/bin/google-chrome' },
    { name: 'Google Chrome', bin: '/usr/bin/google-chrome-stable' },
    { name: 'Chromium', bin: '/usr/bin/chromium' },
    { name: 'Chromium', bin: '/usr/bin/chromium-browser' },
    { name: 'Chromium', bin: '/snap/bin/chromium' },
    { name: 'Microsoft Edge', bin: '/usr/bin/microsoft-edge' },
    { name: 'Brave Browser', bin: '/usr/bin/brave-browser' },
  )
  return out
}

export function resolveChromiumAppBrowser(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  existsFn: (p: string) => boolean = fs.existsSync,
  extraDarwinAppDirs?: string[],
): BrowserCandidate | null {
  for (const cand of findChromiumAppCandidates(platform, env, extraDarwinAppDirs)) {
    try {
      if (existsFn(cand.bin)) return cand
    } catch {
      // Ignore inaccessible path.
    }
  }
  return null
}

let cachedSpotlightBrowser: BrowserCandidate | null | undefined

function runCaptureCommand(command: string, args: string[], timeoutMs = 1200): Promise<string> {
  return new Promise(resolve => {
    try {
      const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'ignore'] })
      let stdout = ''
      let done = false
      const finish = (text: string) => {
        if (!done) {
          done = true
          clearTimeout(timer)
          resolve(text)
        }
      }
      const timer = setTimeout(() => {
        try { child.kill('SIGTERM') } catch { /* ignore */ }
        finish('')
      }, timeoutMs)
      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        if (stdout.length < 4096) stdout += chunk
      })
      child.once('error', () => finish(''))
      child.once('exit', code => finish(code === 0 ? stdout : ''))
    } catch {
      resolve('')
    }
  })
}

async function resolveDarwinBrowserViaSpotlight(
  existsFn: (p: string) => boolean = fs.existsSync,
): Promise<BrowserCandidate | null> {
  if (process.env.VITEST) return null
  if (cachedSpotlightBrowser && existsFn(cachedSpotlightBrowser.bin)) {
    return cachedSpotlightBrowser
  }
  for (const spec of DARWIN_CHROMIUM_APPS) {
    const out = await runCaptureCommand('mdfind', [`kMDItemCFBundleIdentifier == '${spec.bundleId}'`], 1200)
    const appPaths = out
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => line.endsWith('.app'))
    for (const appPath of appPaths) {
      const bin = path.join(appPath, 'Contents', 'MacOS', spec.exe)
      try {
        if (existsFn(bin)) {
          cachedSpotlightBrowser = { name: spec.name, bin }
          return cachedSpotlightBrowser
        }
      } catch {
        // Ignore inaccessible path.
      }
    }
  }
  return null
}

export async function resolveChromiumAppBrowserAsync(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  existsFn: (p: string) => boolean = fs.existsSync,
): Promise<BrowserCandidate | null> {
  const direct = resolveChromiumAppBrowser(platform, env, existsFn)
  if (direct) return direct
  if (platform === 'darwin') {
    return resolveDarwinBrowserViaSpotlight(existsFn)
  }
  return null
}

function spawnDetached(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const child = spawn(command, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      })
      let settled = false
      child.once('error', err => {
        if (!settled) {
          settled = true
          reject(err)
        }
      })
      child.once('spawn', () => {
        if (!settled) {
          settled = true
          child.unref()
          resolve()
        }
      })
    } catch (err) {
      reject(err)
    }
  })
}

export async function launchStandaloneWorkbenchWindow(
  url: string,
  bounds?: StandaloneWindowBounds | null,
): Promise<PopoutLaunchResult> {
  const chromium = await resolveChromiumAppBrowserAsync()
  if (chromium) {
    try {
      await spawnDetached(chromium.bin, buildChromiumAppArgs(url, bounds))
      return {
        ok: true,
        mode: 'app-window',
        browserName: chromium.name,
        url,
      }
    } catch {
      // Fall through to OS default browser opener.
    }
  }

  if (process.platform === 'darwin') {
    await spawnDetached('open', [url])
    return { ok: true, mode: 'browser', browserName: 'Default Browser', url }
  }
  if (process.platform === 'win32') {
    await spawnDetached('cmd', ['/c', 'start', '', url])
    return { ok: true, mode: 'browser', browserName: 'Default Browser', url }
  }
  await spawnDetached('xdg-open', [url])
  return { ok: true, mode: 'browser', browserName: 'Default Browser', url }
}

function escapeAppleScriptString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function runQuickCommand(command: string, args: string[], timeoutMs = 1500): Promise<boolean> {
  return new Promise(resolve => {
    try {
      const child = spawn(command, args, { stdio: 'ignore' })
      let done = false
      const finish = (ok: boolean) => {
        if (!done) {
          done = true
          clearTimeout(timer)
          resolve(ok)
        }
      }
      const timer = setTimeout(() => {
        try { child.kill('SIGTERM') } catch { /* ignore */ }
        finish(false)
      }, timeoutMs)
      child.once('error', () => finish(false))
      child.once('exit', code => finish(code === 0))
    } catch {
      resolve(false)
    }
  })
}

/**
 * Brings an already-open standalone LaTeX window to the foreground on the host OS.
 */
export async function focusExistingStandaloneWindow(
  titleNeedle: string,
  browserName?: string,
): Promise<boolean> {
  // Never spawn OS window-focusing scripts during unit tests.
  if (process.env.VITEST) return false

  if (process.platform === 'darwin') {
    const appCandidates = browserName && browserName !== 'Default Browser'
      ? [browserName]
      : ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium', 'Vivaldi', 'Safari']
    const safeNeedle = escapeAppleScriptString(titleNeedle)
    const appListLiteral = appCandidates.map(name => `"${escapeAppleScriptString(name)}"`).join(', ')
    const script = [
      `tell application "System Events"`,
      `  repeat with appNameRef in {${appListLiteral}}`,
      `    set appNameStr to (contents of appNameRef) as text`,
      `    if exists process appNameStr then`,
      `      tell process appNameStr`,
      `        repeat with w in windows`,
      `          try`,
      `            if (name of w) contains "${safeNeedle}" then`,
      `              set frontmost to true`,
      `              try`,
      `                perform action "AXRaise" of w`,
      `              end try`,
      `              return "focused"`,
      `            end if`,
      `          end try`,
      `        end repeat`,
      `      end tell`,
      `    end if`,
      `  end repeat`,
      `end tell`,
      `error "no matching window"`,
    ].join('\n')
    return runQuickCommand('osascript', ['-e', script], 2000)
  }
  if (process.platform === 'win32') {
    const safeNeedle = titleNeedle.replace(/'/g, "''")
    const ps = `$ws = New-Object -ComObject WScript.Shell; if (-not $ws.AppActivate('${safeNeedle}')) { exit 1 }`
    return runQuickCommand('powershell', ['-NoProfile', '-Command', ps])
  }
  return false
}

/**
 * Brings the DeepSeek Harness Desktop window to the foreground so cross-window
 * quoting and AI orb focus jump smoothly straight into the DSH chat composer.
 */
export async function activateDshHostWindow(): Promise<boolean> {
  // Never steal OS window focus during unit tests.
  if (process.env.VITEST) return false

  if (process.platform === 'darwin') {
    const script = [
      'try',
      '  tell application "DeepSeek Harness" to activate',
      'on error',
      '  tell application "System Events"',
      '    set frontmost of (first process whose name contains "DeepSeek") to true',
      '  end tell',
      'end try',
    ].join('\n')
    return runQuickCommand('osascript', ['-e', script])
  }
  if (process.platform === 'win32') {
    const ps = `$ws = New-Object -ComObject WScript.Shell; if (-not $ws.AppActivate('DeepSeek Harness')) { exit 1 }`
    return runQuickCommand('powershell', ['-NoProfile', '-Command', ps])
  }
  return false
}

export interface StandaloneWindowTarget {
  titleNeedle: string
  browserName?: string
}

/**
 * Best-effort OS-level close for popped-out standalone LaTeX windows when DSH exits.
 * Matches ONLY windows whose title contains the exact tracked `— DSH LaTeX Workshop`
 * needle so unrelated browser windows and tabs are never touched.
 * Uses a detached OS script so closing completes cleanly even as the DSH host exits.
 */
export function closeStandaloneWindowsOnHost(targets: StandaloneWindowTarget[]): boolean {
  if (process.env.VITEST || targets.length === 0) return false

  const needles = [...new Set(targets.map(t => t.titleNeedle.trim()).filter(Boolean))]
  if (needles.length === 0) return false

  if (process.platform === 'darwin') {
    const preferredBrowsers = targets
      .map(t => t.browserName)
      .filter((b): b is string => Boolean(b && b !== 'Default Browser'))
    const appNames = [...new Set([
      ...preferredBrowsers,
      'Google Chrome',
      'Microsoft Edge',
      'Brave Browser',
      'Chromium',
      'Vivaldi',
    ])]
    const needleLiteral = needles.map(n => `"${escapeAppleScriptString(n)}"`).join(', ')
    const appLiteral = appNames.map(a => `"${escapeAppleScriptString(a)}"`).join(', ')
    const script = [
      `delay 0.15`,
      `set targetNeedles to {${needleLiteral}}`,
      `set targetApps to {${appLiteral}}`,
      `tell application "System Events"`,
      `  repeat with appNameRef in targetApps`,
      `    set appNameStr to (contents of appNameRef) as text`,
      `    if exists process appNameStr then`,
      `      tell process appNameStr`,
      `        repeat with w in (every window)`,
      `          try`,
      `            set wName to name of w`,
      `            repeat with needleRef in targetNeedles`,
      `              set needleStr to (contents of needleRef) as text`,
      `              if wName contains needleStr then`,
      `                try`,
      `                  click (first button of w whose subrole is "AXCloseButton")`,
      `                on error`,
      `                  try`,
      `                    perform action "AXPress" of (first button of w whose subrole is "AXCloseButton")`,
      `                  end try`,
      `                end try`,
      `                exit repeat`,
      `              end if`,
      `            end repeat`,
      `          end try`,
      `        end repeat`,
      `      end tell`,
      `    end if`,
      `  end repeat`,
      `end tell`,
    ].join('\n')
    try {
      const child = spawn('osascript', ['-e', script], {
        detached: true,
        stdio: 'ignore',
      })
      child.unref()
      return true
    } catch {
      return false
    }
  }

  if (process.platform === 'win32') {
    const patterns = needles.map(n => `'${n.replace(/'/g, "''")}'`).join(',')
    const ps = [
      'Start-Sleep -Milliseconds 150',
      `$needles = @(${patterns})`,
      'Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object {',
      '  $t = $_.MainWindowTitle',
      '  foreach ($n in $needles) {',
      '    if ($t.Contains($n)) { [void]$_.CloseMainWindow(); break }',
      '  }',
      '}',
    ].join('; ')
    try {
      const child = spawn('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
      child.unref()
      return true
    } catch {
      return false
    }
  }

  return false
}

/**
 * Applies saved window bounds `(x, y, width, height)` to a newly opened standalone
 * Chromium `--app` window at the OS level, ensuring placement is honored even when
 * an already-running browser process ignores `--window-position` / `--window-size`.
 */
export async function applyStandaloneWindowBoundsOnHost(
  titleNeedle: string,
  bounds: StandaloneWindowBounds,
  browserName?: string,
): Promise<boolean> {
  if (process.env.VITEST) return false
  const clean = sanitizeStandaloneWindowBounds(bounds)
  if (!clean) return false

  if (process.platform === 'darwin') {
    const appCandidates = browserName && browserName !== 'Default Browser'
      ? [browserName]
      : ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium', 'Vivaldi', 'Safari']
    const safeNeedle = escapeAppleScriptString(titleNeedle)
    const appListLiteral = appCandidates.map(name => `"${escapeAppleScriptString(name)}"`).join(', ')
    const script = [
      `tell application "System Events"`,
      `  repeat with appNameRef in {${appListLiteral}}`,
      `    set appNameStr to (contents of appNameRef) as text`,
      `    if exists process appNameStr then`,
      `      tell process appNameStr`,
      `        repeat with w in (every window)`,
      `          try`,
      `            if (name of w) contains "${safeNeedle}" then`,
      `              set position of w to {${clean.x}, ${clean.y}}`,
      `              set size of w to {${clean.width}, ${clean.height}}`,
      `              return "placed"`,
      `            end if`,
      `          end try`,
      `        end repeat`,
      `      end tell`,
      `    end if`,
      `  end repeat`,
      `end tell`,
      `error "no matching window"`,
    ].join('\n')
    return runQuickCommand('osascript', ['-e', script], 2000)
  }

  if (process.platform === 'win32') {
    const safeNeedle = titleNeedle.replace(/'/g, "''")
    const ps = [
      `Add-Type -Namespace DshWin -Name Native -MemberDefinition '[DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);'`,
      `$hit = $false`,
      `Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle.Contains('${safeNeedle}') } | ForEach-Object {`,
      `  if ([DshWin.Native]::MoveWindow($_.MainWindowHandle, ${clean.x}, ${clean.y}, ${clean.width}, ${clean.height}, $true)) { $hit = $true }`,
      `}`,
      `if (-not $hit) { exit 1 }`,
    ].join('; ')
    return runQuickCommand('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], 2500)
  }

  return false
}
