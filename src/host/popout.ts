/**
 * Launches a standalone, address-bar-free application window for a LaTeX workspace
 * using an installed Chromium-family browser (`--app=<url>`), with automatic fallback
 * to the OS default browser when none is installed.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { spawn } from 'node:child_process'

export interface PopoutLaunchResult {
  ok: boolean
  mode: 'app-window' | 'browser'
  browserName: string
  url: string
}

interface BrowserCandidate {
  name: string
  bin: string
}

export function findChromiumAppCandidates(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): BrowserCandidate[] {
  if (platform === 'darwin') {
    return [
      { name: 'Google Chrome', bin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' },
      { name: 'Microsoft Edge', bin: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' },
      { name: 'Brave Browser', bin: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser' },
      { name: 'Chromium', bin: '/Applications/Chromium.app/Contents/MacOS/Chromium' },
      { name: 'Vivaldi', bin: '/Applications/Vivaldi.app/Contents/MacOS/Vivaldi' },
    ]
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
    const out: BrowserCandidate[] = []
    for (const item of rels) {
      for (const root of roots) {
        out.push({ name: item.name, bin: path.join(root, item.rel) })
      }
    }
    return out
  }
  return [
    { name: 'Google Chrome', bin: '/usr/bin/google-chrome' },
    { name: 'Google Chrome', bin: '/usr/bin/google-chrome-stable' },
    { name: 'Chromium', bin: '/usr/bin/chromium' },
    { name: 'Chromium', bin: '/usr/bin/chromium-browser' },
    { name: 'Microsoft Edge', bin: '/usr/bin/microsoft-edge' },
    { name: 'Brave Browser', bin: '/usr/bin/brave-browser' },
  ]
}

export function resolveChromiumAppBrowser(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  existsFn: (p: string) => boolean = fs.existsSync,
): BrowserCandidate | null {
  for (const cand of findChromiumAppCandidates(platform, env)) {
    try {
      if (existsFn(cand.bin)) return cand
    } catch {
      // Ignore inaccessible path.
    }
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

export async function launchStandaloneWorkbenchWindow(url: string): Promise<PopoutLaunchResult> {
  const chromium = resolveChromiumAppBrowser()
  if (chromium) {
    try {
      await spawnDetached(chromium.bin, [
        `--app=${url}`,
        '--new-window',
        '--window-size=1380,880',
      ])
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
