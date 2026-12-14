import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { EventEmitter } from 'node:events'
import type { ServerResponse } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { LatexConfigStore } from '../src/host/config-store.js'
import { PreviewServer, buildPdfViewerBridgeScript } from '../src/host/preview-server.js'
import { WorkspaceManager } from '../src/engine/workspace-manager.js'
import { API_ROUTES, ROUTE_PREFIX, isMediaVisiblePath, isTexFamilyPath } from '../src/shared/routes.js'
import {
  collectHistoryFilterFiles,
  filterHistoryEntriesByFile,
  findPreviousComparableEntry,
  getFileRevisionMatch,
} from '../src/shared/history-filter.js'
import { LATEX_WORKSHOP_CSS } from '../src/client/styles.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // Ignore cleanup errors.
    }
  }
})

describe('Whole-paper versioning, file tree ops, PDF CJK/cMap & media auto-open guard', () => {
  it('captures whole-paper snapshots including deduplicated binary images and restores single file or entire paper', () => {
    const dshHome = makeTempDir('dsh-wp-hist-home-')
    const ws = makeTempDir('dsh-wp-hist-ws-')
    process.env.DSH_HOME = dshHome

    const mainTex = path.join(ws, 'main.tex')
    const secDir = path.join(ws, 'sections')
    const figDir = path.join(ws, 'figures')
    fs.mkdirSync(secDir, { recursive: true })
    fs.mkdirSync(figDir, { recursive: true })

    const introTex = path.join(secDir, 'intro.tex')
    const figPng = path.join(figDir, 'arch.png')
    const pngV1 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
    const pngV2 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6, 5])

    fs.writeFileSync(mainTex, '\\documentclass{article}\n\\begin{document}\n\\input{sections/intro}\n\\end{document}\n', 'utf-8')
    fs.writeFileSync(introTex, '\\section{Introduction}\nVersion 1 text.\n', 'utf-8')
    fs.writeFileSync(figPng, pngV1)

    const cfgStore = new LatexConfigStore(dshHome)
    const wm = new WorkspaceManager(w => cfgStore.getConfig(w), () => {})
    const proj = wm.getOrCreate(ws)

    try {
      const snap1 = proj.createHistoryCheckpoint(mainTex, 'ICML 初稿')
      expect(snap1.scope).toBe('project')
      expect(snap1.files?.['main.tex']).toBeTruthy()
      expect(snap1.files?.['sections/intro.tex']).toBeTruthy()
      expect(snap1.files?.['figures/arch.png']?.binary).toBe(true)
      // Initial baseline snapshot must NOT mark all existing files as newly added
      expect(snap1.changedFiles).toEqual([])
      expect(snap1.added).toBe(0)
      expect(snap1.removed).toBe(0)

      // Modify 1 file without taking a new snapshot -> diff vs 'current' should list ONLY that file
      fs.writeFileSync(introTex, '\\section{Introduction}\nVersion 1.5 live edit.\n', 'utf-8')
      const liveDiff = proj.diffHistory(snap1.id, 'current', 'main.tex')
      expect(liveDiff.compareChangedFiles?.map(c => ({ p: c.relativePath, s: c.status }))).toEqual([
        { p: 'sections/intro.tex', s: 'modified' },
      ])
      expect(liveDiff.compareAllFiles).toEqual(['figures/arch.png', 'main.tex', 'sections/intro.tex'])

      // Modify both a nested .tex file AND the binary PNG figure
      fs.writeFileSync(introTex, '\\section{Introduction}\nVersion 2 revised text.\n', 'utf-8')
      fs.writeFileSync(figPng, pngV2)
      const snap2 = proj.createHistoryCheckpoint(mainTex, '更新图1与引言')
      expect(snap2.scope).toBe('project')
      expect(snap2.changedFiles?.some(c => c.relativePath === 'sections/intro.tex' && c.status === 'modified')).toBe(true)
      expect(snap2.changedFiles?.some(c => c.relativePath === 'figures/arch.png' && c.status === 'modified' && c.binary)).toBe(true)
      expect(snap2.changedFiles?.some(c => c.relativePath === 'main.tex')).toBe(false)

      // Diff a nested text file across project snapshots
      const texDiff = proj.diffHistory(snap1.id, snap2.id, 'sections/intro.tex')
      expect(texDiff.isBinary).toBeFalsy()
      expect(texDiff.added).toBeGreaterThan(0)
      expect(texDiff.removed).toBeGreaterThan(0)
      expect(texDiff.compareChangedFiles?.map(c => c.relativePath).sort()).toEqual([
        'figures/arch.png',
        'sections/intro.tex',
      ])

      // Diff a binary PNG figure across project snapshots
      const imgDiff = proj.diffHistory(snap1.id, snap2.id, 'figures/arch.png')
      expect(imgDiff.isBinary).toBe(true)
      expect(imgDiff.baseHash).toBeTruthy()
      expect(imgDiff.targetHash).toBeTruthy()
      expect(imgDiff.baseHash).not.toBe(imgDiff.targetHash)
      expect(proj.readHistoryBlob(imgDiff.baseHash!)).toEqual(pngV1)
      expect(proj.readHistoryBlob(imgDiff.targetHash!)).toEqual(pngV2)

      // Single-file restore (only restores figures/arch.png, leaves intro.tex at v2)
      proj.restoreHistory(snap1.id, { relativePath: 'figures/arch.png', restoreAll: false })
      expect(fs.readFileSync(figPng)).toEqual(pngV1)
      expect(fs.readFileSync(introTex, 'utf-8')).toContain('Version 2')

      // Whole-paper restore (restores both intro.tex AND figures/arch.png to v2)
      const wholeRes = proj.restoreHistory(snap2.id, { restoreAll: true })
      expect(wholeRes.restoredFiles.length).toBeGreaterThanOrEqual(3)
      expect(fs.readFileSync(introTex, 'utf-8')).toContain('Version 2')
      expect(fs.readFileSync(figPng)).toEqual(pngV2)

      // Restore whole paper back to v1
      proj.restoreHistory(snap1.id, { restoreAll: true })
      expect(fs.readFileSync(introTex, 'utf-8')).toContain('Version 1')
      expect(fs.readFileSync(figPng)).toEqual(pngV1)
    } finally {
      wm.disposeAll()
    }
  })

  it('supports directory tree rename, move, copy (auto-dedupe), delete, empty dirs, and path confinement', () => {
    const dshHome = makeTempDir('dsh-tree-ops-home-')
    const ws = makeTempDir('dsh-tree-ops-ws-')
    process.env.DSH_HOME = dshHome

    const mainTex = path.join(ws, 'main.tex')
    fs.writeFileSync(mainTex, '\\documentclass{article}\n\\begin{document}Hi\\end{document}\n', 'utf-8')

    const cfgStore = new LatexConfigStore(dshHome)
    const wm = new WorkspaceManager(w => cfgStore.getConfig(w), () => {})
    const proj = wm.getOrCreate(ws)

    try {
      // Create empty folder & file
      proj.createProjectEntry(undefined, 'chapters', 'dir')
      proj.createProjectEntry(undefined, 'draft.tex', 'file', '% draft\n')
      expect(proj.getSnapshot().dirs).toContain('chapters')

      // Copy file (auto-dedupe naming)
      const copied = proj.copyProjectEntry('draft.tex', '')
      expect(copied.relativePath).toBe('draft copy.tex')
      expect(fs.existsSync(copied.newPath)).toBe(true)

      // Move file into chapters/
      const moved = proj.moveProjectEntry('draft copy.tex', 'chapters')
      expect(moved.relativePath).toBe('chapters/draft copy.tex')
      expect(fs.existsSync(path.join(ws, 'chapters', 'draft copy.tex'))).toBe(true)

      // Rename file inside chapters/
      const renamed = proj.renameProjectEntry(moved.newPath, 'ch1.tex')
      expect(renamed.relativePath).toBe('chapters/ch1.tex')
      expect(fs.existsSync(path.join(ws, 'chapters', 'ch1.tex'))).toBe(true)

      // Refuse moving a folder into itself
      expect(() => proj.moveProjectEntry('chapters', 'chapters')).toThrow(/into itself/i)

      // Refuse deleting workspace root
      expect(() => proj.deleteProjectEntry(ws)).toThrow(/Cannot delete/i)

      // Delete file and folder cleanly
      proj.deleteProjectEntry(renamed.newPath)
      expect(fs.existsSync(renamed.newPath)).toBe(false)
      proj.deleteProjectEntry('chapters')
      expect(fs.existsSync(path.join(ws, 'chapters'))).toBe(false)
    } finally {
      wm.disposeAll()
    }
  })

  it('configures PDF.js cMap/standardFontData/wasm URLs, serves ../cmaps/ cleanly, and includes translate pin + outside-click close', async () => {
    const bridge = buildPdfViewerBridgeScript()
    // Ensure valid JS syntax (strip ES import line)
    const stripped = bridge.replace(/^\s*import\s+[^;]+;\s*/m, '')
    expect(() => new Function(stripped)).not.toThrow()

    expect(bridge).toContain("window.PDFViewerApplicationOptions.set('cMapUrl', './cmaps/')")
    expect(bridge).toContain("window.PDFViewerApplicationOptions.set('cMapPacked', true)")
    expect(bridge).toContain("window.PDFViewerApplicationOptions.set('standardFontDataUrl', './standard_fonts/')")
    expect(bridge).toContain("window.PDFViewerApplicationOptions.set('wasmUrl', './wasm/')")
    expect(bridge).toContain("window.PDFViewerApplicationOptions.set('useSystemFonts', true)")
    expect(bridge).toContain('dsh-tr-pin')
    expect(bridge).toContain('translateCardPinned')
    expect(bridge).toContain('isModalPreview')

    const pluginRoot = path.resolve(__dirname, '..')
    const server = new PreviewServer(pluginRoot)
    const checkAsset = async (reqPath: string): Promise<number> => {
      return await new Promise<number>(resolve => {
        const res = new EventEmitter() as unknown as ServerResponse & {
          statusCode: number
          headersSent: boolean
          writableEnded: boolean
          writeHead: (code: number) => void
          write: () => boolean
          end: () => void
        }
        res.statusCode = 0
        res.headersSent = false
        res.writableEnded = false
        res.writeHead = (code: number) => {
          res.statusCode = code
          res.headersSent = true
        }
        res.write = () => true
        res.end = () => {
          res.writableEnded = true
          resolve(res.statusCode)
        }
        const handled = server.serveViewerAsset(reqPath, res)
        if (!handled) resolve(404)
      })
    }

    expect(await checkAsset(`${ROUTE_PREFIX}/cmaps/UniGB-UTF16-H.bcmap`)).toBe(200)
    expect(await checkAsset(`${API_ROUTES.viewerAssets}/cmaps/UniGB-UTF16-H.bcmap`)).toBe(200)
    expect(await checkAsset(`${ROUTE_PREFIX}/standard_fonts/FoxitSerif.pfb`)).toBe(200)
  })

  it('never picks binary images as editable fallback in a directory without .tex files', () => {
    const dshHome = makeTempDir('dsh-media-only-home-')
    const ws = makeTempDir('dsh-media-only-ws-')
    process.env.DSH_HOME = dshHome

    fs.writeFileSync(path.join(ws, 'brand-2x.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const cfgStore = new LatexConfigStore(dshHome)
    const wm = new WorkspaceManager(w => cfgStore.getConfig(w), () => {})
    const proj = wm.getOrCreate(ws)

    try {
      const snap = proj.getSnapshot()
      expect(snap.rootFile).toBeNull()
      expect(snap.files.some(f => f.name === 'brand-2x.png')).toBe(true)
      expect(snap.files.find(f => isTexFamilyPath(f.path))).toBeUndefined()
      expect(isMediaVisiblePath(path.join(ws, 'brand-2x.png'))).toBe(true)
    } finally {
      wm.disposeAll()
    }
  })

  it('uses solid defined CSS tokens for confirm modal and styles inline editor TODO highlights', () => {
    expect(LATEX_WORKSHOP_CSS).not.toContain('--lw-bg-elevated')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-confirm-modal')
    expect(LATEX_WORKSHOP_CSS).toContain('.cm-dsh-todo-line-todo')
    expect(LATEX_WORKSHOP_CSS).toContain('.cm-dsh-todo-badge-todo')
    expect(LATEX_WORKSHOP_CSS).toContain('.cm-dsh-todo-badge-fixme')
    expect(LATEX_WORKSHOP_CSS).toContain('.cm-dsh-todo-badge-note')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-ov-file-filter-row')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-ov-file-filter-banner')
    expect(LATEX_WORKSHOP_CSS).toContain('.dsh-lw-ov-tree-filter-btn')
  })

  it('filters whole-paper history accurately by single file, preserves baseline & pure checkpoints, and picks per-file diff base', () => {
    const dshHome = makeTempDir('dsh-hist-file-filter-home-')
    const ws = makeTempDir('dsh-hist-file-filter-ws-')
    process.env.DSH_HOME = dshHome

    const mainTex = path.join(ws, 'main.tex')
    const secDir = path.join(ws, 'sections')
    fs.mkdirSync(secDir, { recursive: true })
    const introTex = path.join(secDir, 'intro.tex')
    const methodTex = path.join(secDir, 'method.tex')

    fs.writeFileSync(mainTex, '\\documentclass{article}\n\\begin{document}\n\\input{sections/intro}\n\\input{sections/method}\n\\end{document}\n', 'utf-8')
    fs.writeFileSync(introTex, '\\section{Intro}\nIntro v1.\n', 'utf-8')
    fs.writeFileSync(methodTex, '\\section{Method}\nMethod v1.\n', 'utf-8')

    const cfgStore = new LatexConfigStore(dshHome)
    const wm = new WorkspaceManager(w => cfgStore.getConfig(w), () => {})
    const proj = wm.getOrCreate(ws)

    try {
      // snap1: initial baseline containing main.tex, intro.tex, method.tex
      const snap1 = proj.createHistoryCheckpoint(mainTex, 'Baseline')

      // snap2: edit intro.tex ONLY
      fs.writeFileSync(introTex, '\\section{Intro}\nIntro v2 revised.\n', 'utf-8')
      const snap2 = proj.createHistoryCheckpoint(introTex, 'Intro Update')

      // snap3: edit method.tex ONLY
      fs.writeFileSync(methodTex, '\\section{Method}\nMethod v2 with new theorem.\n', 'utf-8')
      const snap3 = proj.createHistoryCheckpoint(methodTex, 'Method Update')

      // snap4: edit intro.tex ONLY again
      fs.writeFileSync(introTex, '\\section{Intro}\nIntro v3 final.\n', 'utf-8')
      const snap4 = proj.createHistoryCheckpoint(introTex, 'Intro Final')

      // snap5: pure milestone label on unchanged paper
      const snap5 = proj.createHistoryCheckpoint(mainTex, 'Camera Ready')

      const all = proj.listHistory()
      expect(all.map(e => e.id)).toEqual([snap5.id, snap4.id, snap3.id, snap2.id, snap1.id])

      // Filter by sections/method.tex: should include snap5 (pure milestone), snap3 (method edited), snap1 (baseline)
      // and EXCLUDE snap4 & snap2 (intro-only edits)
      const methodHistory = filterHistoryEntriesByFile(all, 'sections/method.tex')
      expect(methodHistory.map(e => e.id)).toEqual([snap5.id, snap3.id, snap1.id])
      expect(getFileRevisionMatch(snap3, all, 'sections/method.tex')?.change?.status).toBe('modified')
      expect(getFileRevisionMatch(snap1, all, 'sections/method.tex')?.reason).toBe('baseline')
      expect(getFileRevisionMatch(snap5, all, 'sections/method.tex')?.reason).toBe('checkpoint')
      expect(getFileRevisionMatch(snap2, all, 'sections/method.tex')).toBeNull()
      expect(getFileRevisionMatch(snap4, all, 'sections/method.tex')).toBeNull()

      // Backend listHistory(file) uses the same exact per-file filter semantics
      expect(proj.listHistory(methodTex).map(e => e.id)).toEqual([snap5.id, snap3.id, snap1.id])
      expect(proj.listHistory(introTex).map(e => e.id)).toEqual([snap5.id, snap4.id, snap2.id, snap1.id])

      // Previous comparable revision for snap3 under method.tex filter skips snap2 and lands directly on snap1
      const prevForMethod = findPreviousComparableEntry(snap3, all, 'sections/method.tex')
      expect(prevForMethod?.id).toBe(snap1.id)

      // Dropdown file options carry exact revision counts
      const options = collectHistoryFilterFiles(all)
      const methodOpt = options.find(o => o.relativePath === 'sections/method.tex')
      const introOpt = options.find(o => o.relativePath === 'sections/intro.tex')
      const mainOpt = options.find(o => o.relativePath === 'main.tex')
      expect(methodOpt?.revisionCount).toBe(3)
      expect(introOpt?.revisionCount).toBe(4)
      expect(mainOpt?.revisionCount).toBe(2)
    } finally {
      wm.disposeAll()
    }
  })
})
