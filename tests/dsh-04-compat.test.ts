import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { WorkspaceManager } from '../src/engine/workspace-manager.js'
import { registerLatexAgentTools } from '../src/host/agent-tools.js'
import { LatexConfigStore } from '../src/host/config-store.js'
import {
  buildSessionFileAddress,
  isLocalSessionFileAddress,
  parseDshFileAddress,
  resolveFileFromAddress,
} from '../src/shared/routes.js'

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmpDirs: string[] = []

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tmpDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('DSH 0.4 + 0.2/0.3 file address compatibility', () => {
  it('builds DSH 0.4 absolute session file addresses for POSIX, Windows, and relative paths', () => {
    // POSIX absolute path preserved (matches DSH 0.4 fileAddressFor)
    expect(buildSessionFileAddress('s1', '/work/paper', '/work/paper/figs/a.png'))
      .toBe('dsh-resource://file/session/s1//work/paper/figs/a.png')

    // Relative path joined with cwd
    expect(buildSessionFileAddress('s1', '/work/paper/', './sections/intro.tex'))
      .toBe('dsh-resource://file/session/s1//work/paper/sections/intro.tex')

    // Windows drive path keeps literal colon
    expect(buildSessionFileAddress('s1', 'C:\\Users\\alice\\paper', 'sections\\intro.tex'))
      .toBe('dsh-resource://file/session/s1/C:/Users/alice/paper/sections/intro.tex')

    // Without cwd, relative path remains relative
    expect(buildSessionFileAddress('s1', undefined, './sections/intro.tex'))
      .toBe('dsh-resource://file/session/s1/sections/intro.tex')

    // Optional remote hostId query parameter
    expect(buildSessionFileAddress('s1', '/remote/paper', 'main.tex', 'gpu-01'))
      .toBe('dsh-resource://file/session/s1//remote/paper/main.tex?host=gpu-01')
  })

  it('parses DSH 0.4 ?host= remote addresses and excludes remote files from local TeX tab claiming', () => {
    const remoteAddr = 'dsh-resource://file/session/s1//remote/paper/main.tex?foo=1&host=rack-01#line=12'
    expect(parseDshFileAddress(remoteAddr)).toEqual({
      scope: 'session',
      sessionId: 's1',
      path: '/remote/paper/main.tex',
      hostId: 'rack-01',
    })
    expect(isLocalSessionFileAddress(remoteAddr)).toBe(false)

    // Empty host= is treated as local
    const emptyHostAddr = 'dsh-resource://file/session/s1//local/paper/main.tex?host='
    expect(parseDshFileAddress(emptyHostAddr)).toEqual({
      scope: 'session',
      sessionId: 's1',
      path: '/local/paper/main.tex',
    })
    expect(isLocalSessionFileAddress(emptyHostAddr)).toBe(true)

    // Legacy 0.2/0.3 relative session address still accepted and resolved
    const legacyAddr = 'dsh-resource://file/session/s1/chapters/method.tex'
    expect(isLocalSessionFileAddress(legacyAddr)).toBe(true)
    expect(resolveFileFromAddress(legacyAddr, '/local/paper')).toBe('/local/paper/chapters/method.tex')

    // Non-session absolute address is not claimed by session-scoped tab
    const absAddr = 'dsh-resource://file/absolute/local/paper/main.tex'
    expect(parseDshFileAddress(absAddr)).toEqual({ scope: 'absolute', path: '/local/paper/main.tex' })
    expect(isLocalSessionFileAddress(absAddr)).toBe(false)
  })
})

describe('DSH 0.4 Host workingDirectory service compatibility in Agent tools', () => {
  it('prefers ctx.workingDirectory.get(session) over session.header.cwd and falls back cleanly', async () => {
    const homeDir = makeTmpDir('dsh-lw-home-')
    const originalWs = makeTmpDir('dsh-lw-ws-orig-')
    const movedWs = makeTmpDir('dsh-lw-ws-moved-')
    fs.writeFileSync(path.join(originalWs, 'orig.tex'), '\\documentclass{article}\n\\begin{document}orig\\end{document}\n')
    fs.writeFileSync(path.join(movedWs, 'moved.tex'), '\\documentclass{article}\n\\begin{document}moved\\end{document}\n')

    const configStore = new LatexConfigStore(homeDir)
    const wm = new WorkspaceManager(ws => configStore.getConfig(ws))
    const registered = new Map<string, { execute: (args: Record<string, unknown>, exec?: unknown) => Promise<Record<string, unknown>> }>()

    let dynamicWd: string | undefined = movedWs
    const fakeCtx = {
      get(key: string) {
        if (key === 'tools') {
          return {
            register(tool: { name: string; execute: (args: Record<string, unknown>, exec?: unknown) => Promise<Record<string, unknown>> }) {
              registered.set(tool.name, tool)
              return () => { registered.delete(tool.name) }
            },
          }
        }
        if (key === 'workingDirectory') {
          return { get: () => dynamicWd }
        }
        return undefined
      },
      inject(_services: string[], cb: (owner: Context) => void) {
        cb(fakeCtx as unknown as Context)
      },
    }

    const dispose = registerLatexAgentTools(fakeCtx as unknown as Context, wm, configStore)
    try {
      const infoTool = registered.get('latex_project_info')
      expect(infoTool).toBeDefined()

      // When workingDirectory returns movedWs, tool uses movedWs instead of stale header.cwd
      const session = { header: { cwd: originalWs } }
      const resMoved = await infoTool!.execute({}, { agent: { session } })
      expect(resMoved.workspace).toBe(path.resolve(movedWs))
      expect(String(resMoved.rootFile)).toContain('moved.tex')

      // When workingDirectory returns undefined (DSH 0.2 fallback), tool uses header.cwd
      dynamicWd = undefined
      const resOrig = await infoTool!.execute({}, { agent: { session } })
      expect(resOrig.workspace).toBe(path.resolve(originalWs))
      expect(String(resOrig.rootFile)).toContain('orig.tex')
    } finally {
      dispose()
      wm.disposeAll()
    }
  })
})

describe('DSH 0.4 + 0.2/0.3 package manifest metadata & compatibility', () => {
  it('declares locale metadata, icon export, dual inject packages, and valid engines.dsh range', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'package.json'), 'utf8'))

    // DSH 0.4 display metadata exports & files
    expect(pkg.exports['./locale/*.json']).toBe('./locale/*.json')
    expect(pkg.exports['./icon']).toBe('./assets/latex-workshop-color.svg')
    expect(pkg.files).toContain('locale/*.json')

    for (const lang of ['en', 'zh']) {
      const localeFile = path.join(PLUGIN_ROOT, 'locale', `${lang}.json`)
      expect(fs.existsSync(localeFile)).toBe(true)
      const localeJson = JSON.parse(fs.readFileSync(localeFile, 'utf8'))
      expect(typeof localeJson.meta?.title).toBe('string')
      expect(localeJson.meta.title.length).toBeGreaterThan(0)
      expect(typeof localeJson.meta?.description).toBe('string')
      expect(localeJson.meta.description.length).toBeGreaterThan(0)
      expect(typeof localeJson.meta?.detail).toBe('string')
      expect(fs.existsSync(path.join(PLUGIN_ROOT, localeJson.meta.detail))).toBe(true)
    }

    // Both DSH 0.4 and DSH 0.2/0.3 client packages in dsh.client.inject
    const injectList: string[] = pkg.dsh?.client?.inject ?? []
    expect(injectList).toContain('@deepseek-ai/dsh-client-input-trigger')
    expect(injectList).toContain('@deepseek-ai/dsh-client-ui-input-trigger')
    expect(injectList).toContain('@deepseek-ai/dsh-client-ui-plugin-manager')
    expect(injectList).toContain('@deepseek-ai/dsh-client-ui-settings-plugins')

    // Compatibility declarations
    expect(pkg.engines?.dsh).toBe('>=0.2.0-0 <0.5.0-0')
    expect(pkg.dsh?.compatibility?.dshReleases?.['0.2.0+']).toBe('compatible')
  })
})
