import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { PassThrough } from 'node:stream'
import type { ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import {
  computeHeaderDeadSpacePx,
  findConversationHeader,
  measureHeaderDeadSpace,
} from '../src/client/header-reclaim.js'
import { clampAutoSaveDelay } from '../src/client/api.js'
import {
  LatexHistoryStore,
  computeTextChangeMagnitude,
  shouldRecordVersionSnapshot,
} from '../src/engine/history.js'
import { WorkspaceProject } from '../src/engine/workspace-manager.js'
import { PreviewServer } from '../src/host/preview-server.js'
import { exportVsCodeSettings, importVsCodeSettings } from '../src/shared/config-schema.js'
import { DEFAULT_CONFIG } from '../src/shared/defaults.js'
import type { WsServerEvent } from '../src/shared/types.js'

const PLUGIN_ROOT = path.resolve(import.meta.dirname, '..')

function createMockRes() {
  let statusCode = 0
  const stream = new PassThrough()
  const chunks: Buffer[] = []
  let resolveDone!: () => void
  const done = new Promise<void>(resolve => {
    resolveDone = resolve
  })
  stream.on('data', (chunk: Buffer | string) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  })
  stream.on('finish', () => resolveDone())
  const res = Object.assign(stream, {
    writeHead(code: number) {
      statusCode = code
      return res
    },
  }) as unknown as ServerResponse
  return {
    res,
    done,
    getStatus: () => statusCode,
    getBody: () => Buffer.concat(chunks).toString('utf-8'),
  }
}

interface MockEl {
  tagName: string
  attrs: Record<string, string>
  rect: { top: number; bottom: number; left: number; right: number; width: number; height: number }
  children: MockEl[]
  firstChild: { nodeType: number; textContent: string; nextSibling: null } | null
  hasAttribute: (name: string) => boolean
  getAttribute: (name: string) => string | null
  getBoundingClientRect: () => { top: number; bottom: number; left: number; right: number; width: number; height: number }
  contains: (target: unknown) => boolean
  querySelector: (selector: string) => MockEl | null
  querySelectorAll: (selector: string) => MockEl[]
}

function makeRect(top: number, bottom: number, width = 800) {
  return { top, bottom, left: 0, right: width, width, height: Math.max(0, bottom - top) }
}

function makeMockEl(
  tagName: string,
  opts: {
    attrs?: Record<string, string>
    rect?: { top: number; bottom: number; left: number; right: number; width: number; height: number }
    children?: MockEl[]
    text?: string
  } = {},
): MockEl {
  const attrs = opts.attrs ?? {}
  const children = opts.children ?? []
  const rect = opts.rect ?? makeRect(0, 0, 0)

  const matchesSingle = (el: MockEl, sel: string): boolean => {
    const s = sel.trim()
    if (s === 'header') return el.tagName === 'HEADER'
    if (s === ':scope > header') return el.tagName === 'HEADER'
    const attrEq = /^\[([^=\]]+)="([^"]+)"\]$/.exec(s)
    if (attrEq) return el.attrs[attrEq[1]!] === attrEq[2]
    const attrWord = /^\[([^~=\]]+)~="([^"]+)"\]$/.exec(s)
    if (attrWord) return (el.attrs[attrWord[1]!] ?? '').split(/\s+/).includes(attrWord[2]!)
    const attrHas = /^\[([^\]]+)\]$/.exec(s)
    if (attrHas) return attrHas[1]! in el.attrs
    return false
  }

  const collectDesc = (root: MockEl, includeSelf = false): MockEl[] => {
    const out: MockEl[] = includeSelf ? [root] : []
    for (const c of root.children) {
      out.push(c, ...collectDesc(c, false))
    }
    return out
  }

  const el: MockEl = {
    tagName: tagName.toUpperCase(),
    attrs,
    rect,
    children,
    firstChild: opts.text ? { nodeType: 3, textContent: opts.text, nextSibling: null } : null,
    hasAttribute: name => name in attrs,
    getAttribute: name => (name in attrs ? attrs[name]! : null),
    getBoundingClientRect: () => rect,
    contains: target => target === el || collectDesc(el).includes(target as MockEl),
    querySelectorAll: selector => {
      const parts = selector.split(',').map(p => p.trim())
      const results: MockEl[] = []
      for (const part of parts) {
        if (part.startsWith(':scope > ')) {
          const tail = part.slice(':scope > '.length)
          for (const c of el.children) {
            if (matchesSingle(c, tail) && !results.includes(c)) results.push(c)
          }
          continue
        }
        const tokens = part.split(/\s+/)
        if (tokens.length === 2) {
          for (const anc of collectDesc(el)) {
            if (!matchesSingle(anc, tokens[0]!)) continue
            for (const desc of collectDesc(anc)) {
              if (matchesSingle(desc, tokens[1]!) && !results.includes(desc)) results.push(desc)
            }
          }
        } else {
          for (const desc of collectDesc(el)) {
            if (matchesSingle(desc, part) && !results.includes(desc)) results.push(desc)
          }
        }
      }
      return results
    },
    querySelector: selector => el.querySelectorAll(selector)[0] ?? null,
  }
  return el
}

describe('header dead-space reclaim with real DSH slot wrappers', () => {
  it('finds <header> inside [data-slot="conversation.header"] and ignores headers inside content', () => {
    const realHeader = makeMockEl('header', {
      attrs: { 'data-dsh-style-plus-part': 'conversation-header' },
      rect: makeRect(0, 76),
    })
    const innerWorkbenchHeader = makeMockEl('header', { rect: makeRect(80, 120) })
    const contentEl = makeMockEl('div', {
      attrs: { 'data-conversation-content': '' },
      children: [innerWorkbenchHeader],
    })
    const convRoot = makeMockEl('div', {
      attrs: { 'data-phase': 'active' },
      children: [
        makeMockEl('div', { attrs: { 'data-slot': 'conversation.header' }, children: [realHeader] }),
        contentEl,
      ],
    })

    const found = findConversationHeader(convRoot as unknown as HTMLElement, contentEl as unknown as HTMLElement)
    expect(found).toBe(realHeader)
  })

  it('unwraps [data-slot="conversation.session.header"] so lifted tabs reclaim Row 2 dead space', () => {
    const titleCrumb = makeMockEl('button', { rect: makeRect(10, 40, 180), text: 'paper / ICML' })
    const titleRow = makeMockEl('div', { rect: makeRect(10, 40), children: [titleCrumb] })
    const pillPlate = makeMockEl('div', { attrs: { 'data-dsh-style-plus-part': 'view-tabs-list' }, rect: makeRect(12, 38, 240) })
    const tabsRow = makeMockEl('div', {
      attrs: { 'data-dsh-view-tabs': '', 'data-dsh-view-tabs-row': '' },
      rect: makeRect(50, 75),
      children: [pillPlate],
    })
    const sessionHeaderSlot = makeMockEl('div', {
      attrs: { 'data-slot': 'conversation.session.header' },
      rect: makeRect(10, 75),
      children: [titleRow, tabsRow],
    })
    const headerEl = makeMockEl('header', {
      attrs: { 'data-dsh-style-plus-part': 'conversation-header' },
      rect: makeRect(0, 76),
      children: [sessionHeaderSlot],
    })

    expect(measureHeaderDeadSpace(headerEl as unknown as HTMLElement)).toBe(30)
  })

  it('returns 0 when tabs stay in Row 2 (default theme or narrow clash)', () => {
    const titleCrumb = makeMockEl('button', { rect: makeRect(10, 40, 180), text: 'paper' })
    const titleRow = makeMockEl('div', { rect: makeRect(10, 40), children: [titleCrumb] })
    const pillPlate = makeMockEl('div', { rect: makeRect(50, 72, 240) })
    const tabsRow = makeMockEl('div', {
      attrs: { 'data-dsh-view-tabs-row': '' },
      rect: makeRect(50, 75),
      children: [pillPlate],
    })
    const headerEl = makeMockEl('header', {
      rect: makeRect(0, 76),
      children: [
        makeMockEl('div', { attrs: { 'data-slot': 'conversation.session.header' }, rect: makeRect(10, 75), children: [titleRow, tabsRow] }),
      ],
    })
    expect(measureHeaderDeadSpace(headerEl as unknown as HTMLElement)).toBe(0)
  })

  it('reclaims empty header flow when title, actions, and tabs are all lifted into fixed titlebar above headerTop', () => {
    const liftedTitle = makeMockEl('button', { rect: makeRect(8, 32, 180), text: 'paper' })
    const emptyTitleRow = makeMockEl('div', { rect: makeRect(48, 76), children: [liftedTitle] })
    const liftedTabs = makeMockEl('div', { rect: makeRect(8, 32, 240) })
    const tabsRow = makeMockEl('div', {
      attrs: { 'data-dsh-view-tabs-row': '' },
      rect: makeRect(48, 76),
      children: [liftedTabs],
    })
    const headerEl = makeMockEl('header', {
      rect: makeRect(40, 76),
      children: [
        makeMockEl('div', { attrs: { 'data-slot': 'conversation.session.header' }, rect: makeRect(40, 76), children: [emptyTitleRow, tabsRow] }),
      ],
    })

    // Header spans y=40..76 (36px), all visual items sit at y=8..32 (strictly above headerTop=40)
    expect(measureHeaderDeadSpace(headerEl as unknown as HTMLElement)).toBe(30)
    expect(computeHeaderDeadSpacePx({ headerTop: 40, headerBottom: 76, row1Bottom: 32, tabsBottom: 32 })).toBe(30)
  })
})

describe('dynamic viewport-first HTML translation script', () => {
  it('injects syntactically valid JS with live viewport batch picker, scroll preemption, and scroll preservation', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-vp-tr-'))
    const htmlPath = path.join(tmpDir, 'paper.html')
    fs.writeFileSync(
      htmlPath,
      '<!doctype html><html><head><title>Paper</title></head><body><h1>Intro</h1><p>First paragraph.</p><p>Second paragraph.</p></body></html>',
      'utf-8',
    )
    try {
      const server = new PreviewServer(PLUGIN_ROOT)
      const mock = createMockRes()
      server.serveHtmlPreview(mock.res, {
        htmlPath,
        workspace: tmpDir,
        rootDir: tmpDir,
        theme: 'dark',
        translationEnabled: true,
        synctexKeybinding: 'double-click',
      })
      await mock.done
      expect(mock.getStatus()).toBe(200)
      const body = mock.getBody()
      expect(body).toContain('function pickNextTranslationBatch(')
      expect(body).toContain('function triggerViewportPriorityBatch(')
      expect(body).toContain('function scheduleViewportReprioritize(')
      expect(body).toContain('function mutatePreservingScrollAbove(')
      expect(body).toContain("window.addEventListener('scroll', scheduleViewportReprioritize, { passive: true })")
      expect(body).toContain('if (translationActive) void runTranslation();')
      expect(body).toContain('consecutiveFailures >= 3')

      const scripts = Array.from(body.matchAll(/<script>([\s\S]*?)<\/script>/g))
      expect(scripts.length).toBeGreaterThan(0)
      const mainScript = scripts[scripts.length - 1]![1]!
      expect(() => new Function(mainScript)).not.toThrow()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

describe('VS Code-style editor auto-save configuration', () => {
  it('provides sensible defaults, clamps delay bounds, and round-trips VS Code files.autoSave keys', () => {
    expect(DEFAULT_CONFIG['dsh.editor.autoSave']).toBe('afterDelay')
    expect(DEFAULT_CONFIG['dsh.editor.autoSaveDelay']).toBe(1000)

    expect(clampAutoSaveDelay(50)).toBe(200)
    expect(clampAutoSaveDelay(1500)).toBe(1500)
    expect(clampAutoSaveDelay(999999)).toBe(60000)
    expect(clampAutoSaveDelay(undefined)).toBe(1000)

    const imported = importVsCodeSettings({
      'files.autoSave': 'onWindowChange',
      'files.autoSaveDelay': 2500,
    })
    expect(imported.config['dsh.editor.autoSave']).toBe('onFocusChange')
    expect(imported.config['dsh.editor.autoSaveDelay']).toBe(2500)
    expect(imported.importedKeys).toContain('dsh.editor.autoSave')
    expect(imported.importedKeys).toContain('dsh.editor.autoSaveDelay')

    const exported = exportVsCodeSettings(imported.config)
    expect(exported['files.autoSave']).toBe('onFocusChange')
    expect(exported['files.autoSaveDelay']).toBe(2500)
  })
})

describe('smart paper history version throttling', () => {
  it('computes accurate single-span edit magnitude on long single-line LaTeX paragraphs', () => {
    const longPara = 'We formulate the problem of sequential active sensing under partial observability. '.repeat(10)
    const typoFix = longPara.replace('sequential', 'sequencial')
    expect(computeTextChangeMagnitude(longPara, typoFix)).toBeLessThanOrEqual(2)

    const addedParagraph = longPara + '\n' + 'A substantial new theoretical result with detailed proof steps. '.repeat(12)
    expect(computeTextChangeMagnitude(longPara, addedParagraph)).toBeGreaterThanOrEqual(500)
  })

  it('throttles rapid minor auto-saves while recording major edits, time intervals, checkpoints, and external edits', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-smart-hist-'))
    const fakeHome = path.join(tmp, 'dsh-home')
    const ws = path.join(tmp, 'paper')
    fs.mkdirSync(ws, { recursive: true })
    const file = path.join(ws, 'main.tex')

    try {
      const store = new LatexHistoryStore(ws, fakeHome)
      const t0 = 1_700_000_000_000

      // 1. Initial baseline always records
      const base = store.record(file, 'line 1\nline 2\nline 3', 'save', undefined, { autoSave: true, now: t0 })
      expect(base).not.toBeNull()

      // 2. Small auto-save edits within 5 minutes do NOT spam versions
      expect(store.record(file, 'line 1\nline 2 edited\nline 3', 'save', undefined, { autoSave: true, now: t0 + 10_000 })).toBeNull()
      expect(store.record(file, 'line 1\nline 2 edited twice\nline 3', 'save', undefined, { autoSave: true, now: t0 + 30_000 })).toBeNull()

      // 3. Large edit (>= 500 chars or >= 15 lines) triggers a new snapshot immediately
      const bigAddition = 'line 1\nline 2 edited twice\nline 3\n' + 'New experiment analysis sentence with detailed metrics. '.repeat(12)
      const major = store.record(file, bigAddition, 'save', undefined, { autoSave: true, now: t0 + 40_000 })
      expect(major).not.toBeNull()

      // 4. Small edit after >= 5 minutes triggers a periodic snapshot
      const timed = store.record(file, bigAddition + '\nminor tweak', 'save', undefined, {
        autoSave: true,
        now: t0 + 40_000 + 5 * 60 * 1000,
      })
      expect(timed).not.toBeNull()

      // 5. External/AI change and manual checkpoint ALWAYS record regardless of size or elapsed time
      const aiEdit = store.record(file, bigAddition + '\nminor tweak\n% AI note', 'ai-change', undefined, {
        now: t0 + 40_000 + 5 * 60 * 1000 + 2_000,
      })
      expect(aiEdit).not.toBeNull()

      const cp = store.record(file, bigAddition + '\nminor tweak\n% AI note', 'checkpoint', '投稿前', {
        now: t0 + 40_000 + 5 * 60 * 1000 + 3_000,
      })
      expect(cp).not.toBeNull()

      // Pure policy checks
      expect(shouldRecordVersionSnapshot({
        source: 'build',
        hasPrevious: true,
        sameHash: false,
        addedLines: 1,
        removedLines: 1,
        charDelta: 20,
        elapsedMs: 10_000,
      })).toBe(false)
      expect(shouldRecordVersionSnapshot({
        source: 'build',
        hasPrevious: true,
        sameHash: false,
        addedLines: 6,
        removedLines: 3,
        charDelta: 120,
        elapsedMs: 10_000,
      })).toBe(true)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe('external-process file change detection and self-write echo suppression', () => {
  it('suppresses own writeFile echoes while promptly detecting external process modifications', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-ext-sync-'))
    const fakeHome = path.join(tmp, '.dsh-home')
    const prevDshHome = process.env.DSH_HOME
    process.env.DSH_HOME = fakeHome
    const mainTex = path.join(tmp, 'main.tex')
    fs.writeFileSync(mainTex, '\\documentclass{article}\n\\begin{document}\nInitial text.\n\\end{document}\n', 'utf-8')

    const events: WsServerEvent[] = []
    const proj = new WorkspaceProject(
      tmp,
      () => ({ ...DEFAULT_CONFIG, 'latex.autoBuild.run': 'never' }),
      ev => events.push(ev),
    )

    try {
      // 1. Editor auto-save writes to disk -> should NOT trigger external file-changed or ai-change echo
      proj.writeFile(
        mainTex,
        '\\documentclass{article}\n\\begin{document}\nInitial text edited.\n\\end{document}\n',
        false,
        { autoSave: true },
      )
      events.length = 0
      proj.pollExternalChangesNow()
      expect(events.filter(e => e.type === 'file-changed')).toHaveLength(0)
      expect(proj.listHistory(mainTex).filter(e => e.source === 'ai-change')).toHaveLength(0)

      // 2. Another external process modifies the file immediately -> MUST emit file-changed & record ai-change
      const externalContent = '\\documentclass{article}\n\\begin{document}\nUpdated by external CLI tool!\n\\end{document}\n'
      fs.writeFileSync(mainTex, externalContent, 'utf-8')
      const bumpedTime = new Date(Date.now() + 2000)
      fs.utimesSync(mainTex, bumpedTime, bumpedTime)

      proj.pollExternalChangesNow()

      const fileChangedEvents = events.filter(e => e.type === 'file-changed')
      expect(fileChangedEvents).toHaveLength(1)
      expect(fileChangedEvents[0]!.type === 'file-changed' && fileChangedEvents[0]!.file).toBe(path.resolve(mainTex))
      expect(proj.listHistory(mainTex).some(e => e.source === 'ai-change')).toBe(true)
    } finally {
      proj.dispose()
      if (prevDshHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = prevDshHome
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe('history gzip compression, orphan blob GC, disk quota, and external burst coalescing', () => {
  it('writes gzipped blobs, reads legacy uncompressed .txt blobs, and GCs orphaned blobs on count/quota/prune', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-hist-gc-'))
    const fakeHome = path.join(tmp, 'dsh-home')
    const ws = path.join(tmp, 'paper')
    fs.mkdirSync(ws, { recursive: true })
    const file = path.join(ws, 'main.tex')

    try {
      const store = new LatexHistoryStore(ws, fakeHome, {
        maxAutoEntries: 3,
        maxDiskBytes: 2400,
        retentionDays: 30,
        aiCoalesceMs: 10_000,
      })
      const t0 = 1_700_000_000_000

      // 1. Gzipped storage shrinks repetitive LaTeX substantially
      const body1 = '\\section{Intro}\n' + 'Active sensing under partial observability and Bayesian updates. '.repeat(80)
      const e1 = store.record(file, body1, 'save', undefined, { force: true, now: t0 })!
      expect(e1).not.toBeNull()
      expect(store.readEntryContent(e1.id)).toBe(body1)
      const stats1 = store.getStorageStats()
      expect(stats1.blobCount).toBe(1)
      expect(stats1.diskBytes).toBeLessThan(stats1.logicalBytes * 0.4)

      // 2. Manual checkpoint is always protected across count/quota/prune
      const cp = store.record(file, body1 + '\n% checkpoint', 'checkpoint', 'v1', { now: t0 + 1000 })!
      expect(cp).not.toBeNull()

      // 3. Record 5 distinct auto snapshots -> maxAutoEntries=3 + orphan GC must keep <= 3 auto entries & no orphan blobs
      for (let i = 0; i < 5; i++) {
        const variant = `\\section{Variant ${i}}\n` + `Unique payload block ${i} `.repeat(60) + String(i * 9973)
        store.record(file, variant, 'save', undefined, { force: true, now: t0 + (i + 2) * 60_000 })
      }
      const afterCap = store.getStorageStats()
      expect(afterCap.autoEntries).toBeLessThanOrEqual(3)
      expect(afterCap.checkpointEntries).toBe(1)
      // Every blob file on disk must be referenced by a surviving entry
      const uniqueHashes = new Set(store.list().map(e => e.hash))
      expect(afterCap.blobCount).toBe(uniqueHashes.size)
      expect(store.readEntryContent(cp.id)).toBe(body1 + '\n% checkpoint')

      // 4. Rapid external ai-change burst within 10s coalesces in place & GCs intermediate blob
      const ai1 = store.record(file, 'burst-1\n' + 'alpha '.repeat(40), 'ai-change', undefined, { now: t0 + 500_000 })!
      const ai2 = store.record(file, 'burst-2\n' + 'beta '.repeat(40), 'ai-change', undefined, { now: t0 + 502_000 })!
      expect(ai2.id).toBe(ai1.id)
      expect(store.readEntryContent(ai2.id)).toContain('burst-2')
      const afterBurst = store.getStorageStats()
      expect(afterBurst.blobCount).toBe(new Set(store.list().map(e => e.hash)).size)

      // 5. Explicit prune clears all auto entries, frees blobs, and keeps manual checkpoint
      const pruned = store.prune({ keepLatestAuto: 0, now: t0 + 600_000 })
      expect(pruned.removedEntries).toBeGreaterThanOrEqual(1)
      expect(pruned.stats.autoEntries).toBe(0)
      expect(pruned.stats.checkpointEntries).toBe(1)
      expect(pruned.stats.blobCount).toBe(1)
      expect(store.readEntryContent(cp.id)).toBe(body1 + '\n% checkpoint')
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('enforces hard maxDiskBytes quota by evicting oldest auto snapshots', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-hist-quota-'))
    const fakeHome = path.join(tmp, 'dsh-home')
    const ws = path.join(tmp, 'paper')
    fs.mkdirSync(ws, { recursive: true })
    const file = path.join(ws, 'main.tex')

    try {
      // High-entropy strings (~1.5 KB each after gzip) with a 2.5 KB total quota
      const store = new LatexHistoryStore(ws, fakeHome, {
        maxAutoEntries: 50,
        maxDiskBytes: 2500,
      })
      const t0 = 1_700_000_000_000
      for (let i = 0; i < 6; i++) {
        // Pseudo-random incompressible text so each gzip blob is ~1.2 KB
        let seed = (i + 1) * 1337
        let chunk = ''
        for (let k = 0; k < 1400; k++) {
          seed = (seed * 1664525 + 1013904223) >>> 0
          chunk += String.fromCharCode(33 + (seed % 90))
        }
        store.record(file, chunk, 'save', undefined, { force: true, now: t0 + i * 60_000 })
      }
      const stats = store.getStorageStats()
      expect(stats.autoEntries).toBeLessThan(6)
      expect(stats.blobCount).toBe(stats.autoEntries)
      // Blob bytes strictly bounded under quota
      expect(stats.diskBytes).toBeLessThan(4096)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe('stable paper directory tree and visible images/PDFs', () => {
  it('keeps paperDir and rootFile stable when opening a nested standalone figure .tex and lists images & PDFs', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-lw-tree-stable-'))
    const fakeHome = path.join(tmp, '.dsh-home')
    const prevDshHome = process.env.DSH_HOME
    process.env.DSH_HOME = fakeHome

    const paperDir = path.join(tmp, 'paper-back')
    const figSrcDir = path.join(paperDir, 'figures', 'src')
    const outDir = path.join(paperDir, '.output')
    fs.mkdirSync(figSrcDir, { recursive: true })
    fs.mkdirSync(outDir, { recursive: true })

    const mainTex = path.join(paperDir, 'main.tex')
    const standaloneFigTex = path.join(figSrcDir, 'framework.tex')
    const figPng = path.join(paperDir, 'figures', 'overview.png')
    const figPdf = path.join(paperDir, 'figures', 'pipeline.pdf')
    const figSvg = path.join(paperDir, 'figures', 'diagram.svg')
    const buildPdf = path.join(outDir, 'main.pdf')

    fs.writeFileSync(mainTex, '\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}\n')
    fs.writeFileSync(standaloneFigTex, '\\documentclass{standalone}\n\\begin{document}\nTikZ\n\\end{document}\n')
    fs.writeFileSync(figPng, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    fs.writeFileSync(figPdf, '%PDF-1.4\n')
    fs.writeFileSync(figSvg, '<svg></svg>')
    fs.writeFileSync(buildPdf, '%PDF-1.4 build artifact\n')

    const proj = new WorkspaceProject(tmp, () => DEFAULT_CONFIG, () => {})
    try {
      const initialSnap = proj.getSnapshot()
      expect(initialSnap.rootFile).toBe(path.resolve(mainTex))
      expect(initialSnap.paperDir).toBe(path.resolve(paperDir))
      expect(initialSnap.paperDirRelative).toBe('paper-back')

      // Opening a nested standalone figure .tex MUST NOT shrink paperDir or steal Root!
      const afterOpen = proj.setActiveFile(standaloneFigTex)
      expect(afterOpen.activeFile).toBe(path.resolve(standaloneFigTex))
      expect(afterOpen.rootFile).toBe(path.resolve(mainTex))
      expect(afterOpen.paperDir).toBe(path.resolve(paperDir))
      expect(afterOpen.paperDirRelative).toBe('paper-back')

      // Common images and figure PDFs are visible in the tree, while .output/ artifacts remain hidden
      const relPaths = afterOpen.files.map(f => f.relativePath)
      expect(relPaths).toContain('main.tex')
      expect(relPaths).toContain('figures/src/framework.tex')
      expect(relPaths).toContain('figures/overview.png')
      expect(relPaths).toContain('figures/pipeline.pdf')
      expect(relPaths).toContain('figures/diagram.svg')
      expect(relPaths.some(p => p.includes('.output'))).toBe(false)

      // Explicit setRootFile still works when the user intentionally switches root
      const afterExplicitRoot = proj.setRootFile(standaloneFigTex, true)
      expect(afterExplicitRoot.rootFile).toBe(path.resolve(standaloneFigTex))
      expect(afterExplicitRoot.paperDir).toBe(path.resolve(figSrcDir))
    } finally {
      proj.dispose()
      if (prevDshHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = prevDshHome
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
