/**
 * Per-workspace LaTeX project manager:
 * - Auto-discovers root .tex files (%! TeX root, \subfiles, \documentclass, inclusion graph)
 * - Tracks multi-file editing (activeFile vs rootFile + rootLocked)
 * - Watches active paperDir .tex/.bib/.cls/.sty files via zero-FD-blowup native fs.watch
 * - Coordinates LatexBuilder, Outline, Diagnostics, Linters, and event listeners
 */
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { redactConfigForClient } from '../shared/config-schema.js'
import { filterHistoryEntriesByFile, normalizeHistoryRelPath } from '../shared/history-filter.js'
import type {
  AnnotationAuthor,
  AnnotationCategory,
  AnnotationStatus,
  HistorySource,
  LatexAnnotation,
  LatexDiagnostic,
  LatexHistoryDiff,
  LatexHistoryEntry,
  LatexHistoryPruneResult,
  LatexHistoryStorageStats,
  LatexWorkshopConfig,
  NavigateHighlightPayload,
  OutlineNode,
  ProjectFileEntry,
  RootProjectOption,
  WorkspaceProjectSnapshot,
  WsServerEvent,
} from '../shared/types.js'
import { isMediaVisiblePath, isPaperTreeVisiblePath, isTexFamilyPath } from '../shared/routes.js'
import { LatexBuilder, type BuildRunResult, type BuildTarget } from './compile/builder.js'
import { getPdfPath } from './compile/recipe.js'
import { parseMagicComments } from './compile/recipe.js'
import { buildProjectOutline, collectIncludedTexFiles } from './parse/outline.js'
import { runLinters } from './extras/tools.js'
import { LatexAnnotationStore, type AddAnnotationInput } from './annotations.js'
import { LatexHistoryStore, MAX_BINARY_ASSET_BYTES, type ProjectSnapshotFileInput, type PruneHistoryOptions, type RecordHistoryOptions } from './history.js'

const IGNORED_DIRS = new Set(['node_modules', '.git', '.output', '_lw_pdf_images', 'dist', 'build', '.venv'])
const MAX_RECENT_LOGS = 400
const MAX_SCANNED_FILES = 1000
const MAX_LINUX_WATCH_DIRS = 32
const WATCH_DEBOUNCE_MS = 220
const STAT_POLL_INTERVAL_MS = 2000
const SELF_WRITE_TTL_MS = 15_000

export type WorkspaceEventListener = (event: WsServerEvent) => void

type SaveWorkspaceConfig = (workspace: string, patch: Partial<LatexWorkshopConfig>) => LatexWorkshopConfig

interface RootBindingUpdate {
  rootFile?: string | null
  locked?: boolean
  paperDir?: string
}

export class WorkspaceProject {
  readonly workspace: string
  readonly builder = new LatexBuilder()
  readonly history: LatexHistoryStore
  readonly annotations: LatexAnnotationStore

  private rootFile: string | null = null
  private rootLocked = false
  private activeFile: string | null = null
  private buildDiagnostics: LatexDiagnostic[] = []
  private lintDiagnostics: LatexDiagnostic[] = []
  private outline: OutlineNode[] = []
  private recentLogs: string[] = []
  private watchers: fs.FSWatcher[] = []
  private watchedDir: string | null = null
  private knownTexFiles = new Set<string>()
  private knownFileStats = new Map<string, { mtimeMs: number; size: number }>()
  private lastSelfWrites = new Map<string, { hash: string; mtimeMs: number; size: number; at: number }>()
  private pendingWatchTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private pollTick = 0
  private mediaRefreshTimer: ReturnType<typeof setTimeout> | null = null
  private autoBuildTimer: ReturnType<typeof setTimeout> | null = null
  private lastAutoBuildAt = 0
  private lastActivityAt = Date.now()
  private activeClientCount = 0
  private watchersSleeping = false

  constructor(
    workspace: string,
    private readonly getConfig: (workspace: string) => LatexWorkshopConfig,
    private readonly emit: WorkspaceEventListener,
    private readonly saveWorkspaceConfig?: SaveWorkspaceConfig,
  ) {
    this.workspace = path.resolve(workspace)
    this.history = new LatexHistoryStore(this.workspace)
    this.annotations = new LatexAnnotationStore(this.workspace)
    this.discoverInitialRoot()
    this.refreshDerivedState()
    this.syncWatcher()
    this.startStatPoller()
  }

  dispose(): void {
    if (this.autoBuildTimer) clearTimeout(this.autoBuildTimer)
    this.autoBuildTimer = null
    if (this.pollTimer) clearInterval(this.pollTimer)
    this.pollTimer = null
    if (this.mediaRefreshTimer) clearTimeout(this.mediaRefreshTimer)
    this.mediaRefreshTimer = null
    for (const timer of this.pendingWatchTimers.values()) clearTimeout(timer)
    this.pendingWatchTimers.clear()
    this.builder.stopAll()
    this.closeWatchers()
  }

  onConfigUpdated(): void {
    this.touchActivity()
    this.refreshDerivedState()
    this.syncWatcher()
    this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
  }

  touchActivity(): void {
    this.lastActivityAt = Date.now()
    if (this.watchersSleeping) {
      this.watchersSleeping = false
      this.syncWatcher()
      this.startStatPoller()
    }
  }

  setActiveClientCount(count: number): void {
    this.activeClientCount = Math.max(0, count)
    if (this.activeClientCount > 0) {
      this.touchActivity()
    }
  }

  isWatchersSleeping(): boolean {
    return this.watchersSleeping
  }

  suspendIfIdle(idleMs: number, now = Date.now()): boolean {
    if (this.watchersSleeping) return false
    if (this.activeClientCount > 0) return false
    const buildState = this.builder.getState()
    if (buildState.pdfBuilding || buildState.htmlBuilding) return false
    if (now - this.lastActivityAt < idleMs) return false
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    this.closeWatchers()
    this.watchersSleeping = true
    return true
  }

  getRootFile(): string | null {
    return this.rootFile
  }

  getActiveFile(): string | null {
    return this.activeFile
  }

  setRootFile(filePath: string | null, locked = true): WorkspaceProjectSnapshot {
    return this.updateRootBinding({ rootFile: filePath, locked })
  }

  /** Persist and publish a workspace root/paper-directory update shared by the UI and Agent tools. */
  updateRootBinding(update: RootBindingUpdate): WorkspaceProjectSnapshot {
    const changesRoot = update.rootFile !== undefined || update.locked !== undefined
    const root = update.rootFile === undefined ? this.rootFile : update.rootFile
    const nextRoot = changesRoot && root !== null ? this.validateBindingPath(root, 'file') : root
    const locked = nextRoot !== null && (update.locked ?? (update.rootFile !== undefined || this.rootLocked))
    const patch: Partial<LatexWorkshopConfig> = {}
    if (changesRoot) {
      patch['dsh.rootFile'] = nextRoot ? this.workspaceRelative(nextRoot) : ''
      patch['dsh.rootLocked'] = locked
    }
    if (update.paperDir !== undefined) {
      const paperDir = update.paperDir.trim()
      patch['dsh.paperDir'] = paperDir ? this.workspaceRelative(this.validateBindingPath(paperDir, 'directory')) : ''
    }
    this.persistBinding(patch)
    if (changesRoot) {
      this.rootFile = nextRoot
      this.rootLocked = locked
      if (!nextRoot) this.discoverInitialRoot()
    }
    this.touchActivity()
    this.refreshDerivedState()
    this.syncWatcher()
    const snap = this.getSnapshot()
    this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: snap })
    return snap
  }

  private workspaceRelative(file: string): string {
    return path.relative(this.workspace, file).split(path.sep).join('/') || '.'
  }

  private validateBindingPath(filePath: string, kind: 'file' | 'directory'): string {
    const abs = this.assertInsideWorkspace(filePath)
    const stat = fs.statSync(abs, { throwIfNoEntry: false })
    if (kind === 'file' ? !stat?.isFile() || path.extname(abs).toLowerCase() !== '.tex' : !stat?.isDirectory()) {
      throw new Error(`Expected ${kind === 'file' ? 'an existing .tex file' : 'an existing directory'}: ${filePath}`)
    }
    const realRelative = path.relative(fs.realpathSync(this.workspace), fs.realpathSync(abs))
    if (realRelative === '..' || realRelative.startsWith(`..${path.sep}`) || path.isAbsolute(realRelative)) {
      throw new Error(`Path "${filePath}" points outside workspace "${this.workspace}"`)
    }
    return abs
  }

  private persistBinding(patch: Partial<LatexWorkshopConfig>): void {
    if (!this.saveWorkspaceConfig || Object.keys(patch).length === 0) return
    const config = this.saveWorkspaceConfig(this.workspace, patch)
    this.emit({ type: 'config-updated', workspace: this.workspace, config: redactConfigForClient(config) })
  }

  private updateSavedRootAfterFileChange(previousRoot: string, nextRoot: string | null): void {
    const configured = this.getConfig(this.workspace)['dsh.rootFile']
    if (!configured || path.resolve(this.workspace, configured) !== previousRoot) return
    try {
      this.persistBinding(nextRoot ? { 'dsh.rootFile': this.workspaceRelative(nextRoot) } : { 'dsh.rootFile': '', 'dsh.rootLocked': false })
    } catch (err) {
      const line = `Could not save the changed LaTeX root binding: ${String(err)}`
      this.appendLog(line)
      this.emit({ type: 'log', workspace: this.workspace, line, channel: 'system' })
    }
  }

  setActiveFile(filePath: string): WorkspaceProjectSnapshot {
    const abs = this.assertInsideWorkspace(filePath)
    this.activeFile = abs
    // Keep rootFile & paperDir stable as the user opens files inside the tree;
    // only auto-resolve when no valid rootFile currently exists (explicit Root switches use setRootFile).
    if (!this.rootLocked && (!this.rootFile || !fs.existsSync(this.rootFile))) {
      const detected = this.resolveRootForFile(abs)
      if (detected) {
        this.rootFile = detected
      }
    }
    this.refreshDerivedState()
    this.syncWatcher()
    const snap = this.getSnapshot()
    this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: snap })
    return snap
  }

  readFile(filePath: string): { path: string; content: string; mtimeMs: number } {
    const abs = this.assertInsideWorkspace(filePath)
    const content = fs.readFileSync(abs, 'utf-8')
    const stat = fs.statSync(abs)
    this.knownTexFiles.add(abs)
    this.knownFileStats.set(abs, { mtimeMs: stat.mtimeMs, size: stat.size })
    return { path: abs, content, mtimeMs: stat.mtimeMs }
  }

  writeFile(
    filePath: string,
    content: string,
    triggerBuild = false,
    options?: { autoSave?: boolean },
  ): { path: string; mtimeMs: number } {
    const abs = this.assertInsideWorkspace(filePath)
    // Capture prior disk version on first edit so diff has a clean baseline
    if (fs.existsSync(abs) && this.history.list(abs).length === 0) {
      this.recordHistorySafe(abs, safeRead(abs), 'checkpoint', '初始版本', { force: true })
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, content, 'utf-8')
    const stat = fs.statSync(abs)
    const contentHash = sha256Text(content)
    this.knownTexFiles.add(abs)
    this.knownFileStats.set(abs, { mtimeMs: stat.mtimeMs, size: stat.size })
    this.lastSelfWrites.set(abs, {
      hash: contentHash,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      at: Date.now(),
    })
    this.recordHistorySafe(abs, content, 'save', undefined, { autoSave: Boolean(options?.autoSave) })
    if (this.annotations.relocateForFile(abs, content)) {
      this.emit({ type: 'annotations-updated', workspace: this.workspace, annotations: this.annotations.list() })
    }

    const config = this.getConfig(this.workspace)
    this.clearStaleBuildDiagnostics(abs)
    this.lintDiagnostics = runLinters(abs, this.rootFile, config)
    this.refreshOutline()
    this.emit({ type: 'file-changed', workspace: this.workspace, file: abs, mtimeMs: stat.mtimeMs })
    this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })

    if (triggerBuild || config['latex.autoBuild.run'] === 'onSave') {
      this.scheduleAutoBuild(200)
    } else if (config['latex.autoBuild.run'] === 'onFileChange') {
      this.scheduleAutoBuild(config['latex.autoBuild.interval'] ?? 1000)
    }
    return { path: abs, mtimeMs: stat.mtimeMs }
  }

  listHistory(filePath?: string): LatexHistoryEntry[] {
    const all = this.history.list()
    if (!filePath) return all
    const abs = this.assertInsideWorkspace(filePath)
    const config = this.getConfig(this.workspace)
    const paperDir = this.resolvePaperDir(config)
    const rel = normalizeHistoryRelPath(path.relative(paperDir, abs))
    const byRel = filterHistoryEntriesByFile(all, rel)
    if (byRel.length > 0) return byRel
    return all.filter(e => e.file === abs)
  }

  getHistoryStats(): LatexHistoryStorageStats {
    return this.history.getStorageStats()
  }

  pruneHistory(options?: PruneHistoryOptions): LatexHistoryPruneResult {
    return this.history.prune(options)
  }

  readHistoryBlob(hash: string): Buffer | null {
    return this.history.readBinaryBlob(hash)
  }

  createHistoryCheckpoint(filePath?: string, label?: string): LatexHistoryEntry {
    const config = this.getConfig(this.workspace)
    const paperDir = this.resolvePaperDir(config)
    const target = filePath ? this.assertInsideWorkspace(filePath) : (this.activeFile ?? this.rootFile ?? path.join(paperDir, 'main.tex'))
    const files = this.collectPaperHistoryFiles(paperDir, config)
    if (files.length === 0) {
      throw new Error('No paper files available to snapshot')
    }
    const entry = this.history.recordProjectSnapshot({
      paperDir,
      primaryFile: target,
      source: 'checkpoint',
      label: label || '论文里程碑快照',
      files,
      options: { force: true },
    })
    if (!entry) {
      throw new Error('Failed to create history checkpoint')
    }
    return entry
  }

  labelHistoryEntry(entryId: string, label: string): LatexHistoryEntry {
    return this.history.labelEntry(entryId, label)
  }

  uploadFiles(
    targetDir: string | undefined,
    files: Array<{ name: string; contentBase64: string; overwrite?: boolean }>,
  ): Array<{ path: string; relativePath: string; bytes: number }> {
    this.touchActivity()
    const config = this.getConfig(this.workspace)
    const paperDir = this.resolvePaperDir(config)
    const destDir = targetDir && targetDir.trim()
      ? this.assertInsideWorkspace(path.isAbsolute(targetDir) ? targetDir : path.join(paperDir, targetDir))
      : paperDir
    fs.mkdirSync(destDir, { recursive: true })

    const uploaded: Array<{ path: string; relativePath: string; bytes: number }> = []
    for (const item of files) {
      const rawName = (item.name ?? '').trim()
      if (!rawName) continue
      const safeBase = path.basename(rawName).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
      if (!safeBase || safeBase === '.' || safeBase === '..') continue

      let destPath = this.assertInsideWorkspace(path.join(destDir, safeBase))
      if (!item.overwrite && fs.existsSync(destPath)) {
        const ext = path.extname(safeBase)
        const stem = ext ? safeBase.slice(0, -ext.length) : safeBase
        let n = 1
        while (fs.existsSync(destPath) && n < 1000) {
          destPath = this.assertInsideWorkspace(path.join(destDir, `${stem}-${n}${ext}`))
          n++
        }
      }

      const buf = Buffer.from(item.contentBase64 || '', 'base64')
      fs.writeFileSync(destPath, buf)
      const stat = fs.statSync(destPath)
      if (isTexFamilyPath(destPath)) {
        this.knownTexFiles.add(destPath)
        this.knownFileStats.set(destPath, { mtimeMs: stat.mtimeMs, size: stat.size })
      }
      uploaded.push({
        path: destPath,
        relativePath: path.relative(paperDir, destPath).split(path.sep).join('/'),
        bytes: stat.size,
      })
    }

    if (uploaded.length > 0) {
      this.recordHistorySafe(uploaded[0]!.path, '', 'save', undefined, { force: true })
      this.refreshDerivedState()
      this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
    }
    return uploaded
  }

  createProjectEntry(
    targetDir: string | undefined,
    name: string,
    kind: 'file' | 'dir',
    content = '',
  ): { path: string; relativePath: string; kind: 'file' | 'dir' } {
    this.touchActivity()
    const trimmed = name.trim()
    if (!trimmed) throw new Error('Name is required')
    const config = this.getConfig(this.workspace)
    const paperDir = this.resolvePaperDir(config)
    const baseDir = targetDir && targetDir.trim()
      ? this.assertInsideWorkspace(path.isAbsolute(targetDir) ? targetDir : path.join(paperDir, targetDir))
      : paperDir
    const normalized = trimmed.replace(/^[/\\]+/, '')
    if (!normalized || normalized.includes('..')) {
      throw new Error('Invalid file or directory name')
    }
    const destPath = this.assertInsideWorkspace(path.join(baseDir, normalized))
    if (kind === 'dir') {
      fs.mkdirSync(destPath, { recursive: true })
    } else {
      fs.mkdirSync(path.dirname(destPath), { recursive: true })
      if (!fs.existsSync(destPath)) {
        fs.writeFileSync(destPath, content, 'utf-8')
      }
      const stat = fs.statSync(destPath)
      if (isTexFamilyPath(destPath)) {
        this.knownTexFiles.add(destPath)
        this.knownFileStats.set(destPath, { mtimeMs: stat.mtimeMs, size: stat.size })
      }
    }
    this.refreshDerivedState()
    this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
    return {
      path: destPath,
      relativePath: path.relative(paperDir, destPath).split(path.sep).join('/'),
      kind,
    }
  }

  private resolveEntryPath(targetPath: string, paperDir: string): string {
    const trimmed = targetPath.trim()
    if (!trimmed) throw new Error('Path is required')
    const raw = path.isAbsolute(trimmed) ? trimmed : path.join(paperDir, trimmed)
    return this.assertInsideWorkspace(raw)
  }

  private remapTrackedPaths(oldPath: string, newPath: string): void {
    const remap = (p: string): string => {
      if (p === oldPath) return newPath
      if (p.startsWith(oldPath + path.sep)) return newPath + p.slice(oldPath.length)
      return p
    }
    if (this.rootFile) {
      const previous = this.rootFile
      this.rootFile = remap(previous)
      if (previous !== this.rootFile) {
        this.updateSavedRootAfterFileChange(previous, this.rootFile)
      }
    }
    if (this.activeFile) this.activeFile = remap(this.activeFile)
    const nextKnown = new Set<string>()
    for (const f of this.knownTexFiles) nextKnown.add(remap(f))
    this.knownTexFiles = nextKnown
    const nextStats = new Map<string, { mtimeMs: number; size: number }>()
    for (const [k, v] of this.knownFileStats) nextStats.set(remap(k), v)
    this.knownFileStats = nextStats
  }

  private removeTrackedPaths(deletedPath: string): void {
    const isAffected = (p: string): boolean =>
      p === deletedPath || p.startsWith(deletedPath + path.sep)
    if (this.activeFile && isAffected(this.activeFile)) this.activeFile = null
    if (this.rootFile && isAffected(this.rootFile)) {
      this.updateSavedRootAfterFileChange(this.rootFile, null)
      this.rootFile = null
      this.rootLocked = false
      this.discoverInitialRoot()
    }
    for (const f of [...this.knownTexFiles]) {
      if (isAffected(f)) this.knownTexFiles.delete(f)
    }
    for (const f of [...this.knownFileStats.keys()]) {
      if (isAffected(f)) this.knownFileStats.delete(f)
    }
    this.buildDiagnostics = this.buildDiagnostics.filter(d => !isAffected(path.resolve(d.file)))
    this.lintDiagnostics = this.lintDiagnostics.filter(d => !isAffected(path.resolve(d.file)))
  }

  renameProjectEntry(
    sourcePath: string,
    newName: string,
  ): { oldPath: string; newPath: string; relativePath: string; kind: 'file' | 'dir' } {
    this.touchActivity()
    const config = this.getConfig(this.workspace)
    const paperDir = this.resolvePaperDir(config)
    const srcAbs = this.resolveEntryPath(sourcePath, paperDir)
    if (!fs.existsSync(srcAbs)) throw new Error('Source path does not exist')
    if (srcAbs === this.workspace || srcAbs === paperDir) {
      throw new Error('Cannot rename workspace or paper root directory')
    }
    const cleanName = newName.trim()
    if (!cleanName || cleanName === '.' || cleanName === '..' || /[/\\:\u0000-\u001f]/.test(cleanName)) {
      throw new Error('Invalid new name')
    }
    const destAbs = this.assertInsideWorkspace(path.join(path.dirname(srcAbs), cleanName))
    const kind: 'file' | 'dir' = fs.statSync(srcAbs).isDirectory() ? 'dir' : 'file'
    if (destAbs === srcAbs) {
      return {
        oldPath: srcAbs,
        newPath: destAbs,
        relativePath: path.relative(paperDir, destAbs).split(path.sep).join('/'),
        kind,
      }
    }
    const isCaseOnlyRename = destAbs.toLowerCase() === srcAbs.toLowerCase()
    if (!isCaseOnlyRename && fs.existsSync(destAbs)) {
      throw new Error(`Target "${cleanName}" already exists`)
    }
    fs.renameSync(srcAbs, destAbs)
    this.remapTrackedPaths(srcAbs, destAbs)
    this.refreshDerivedState()
    this.syncWatcher()
    this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
    return {
      oldPath: srcAbs,
      newPath: destAbs,
      relativePath: path.relative(paperDir, destAbs).split(path.sep).join('/'),
      kind,
    }
  }

  moveProjectEntry(
    sourcePath: string,
    targetDir?: string,
  ): { oldPath: string; newPath: string; relativePath: string; kind: 'file' | 'dir' } {
    this.touchActivity()
    const config = this.getConfig(this.workspace)
    const paperDir = this.resolvePaperDir(config)
    const srcAbs = this.resolveEntryPath(sourcePath, paperDir)
    if (!fs.existsSync(srcAbs)) throw new Error('Source path does not exist')
    if (srcAbs === this.workspace || srcAbs === paperDir) {
      throw new Error('Cannot move workspace or paper root directory')
    }
    const destDir = targetDir && targetDir.trim()
      ? this.resolveEntryPath(targetDir, paperDir)
      : paperDir
    if (!fs.existsSync(destDir) || !fs.statSync(destDir).isDirectory()) {
      throw new Error('Target directory does not exist')
    }
    const kind: 'file' | 'dir' = fs.statSync(srcAbs).isDirectory() ? 'dir' : 'file'
    if (kind === 'dir' && (destDir === srcAbs || destDir.startsWith(srcAbs + path.sep))) {
      throw new Error('Cannot move a folder into itself or its subfolder')
    }
    const destAbs = this.assertInsideWorkspace(path.join(destDir, path.basename(srcAbs)))
    if (destAbs === srcAbs) {
      return {
        oldPath: srcAbs,
        newPath: destAbs,
        relativePath: path.relative(paperDir, destAbs).split(path.sep).join('/'),
        kind,
      }
    }
    if (fs.existsSync(destAbs)) {
      throw new Error(`Target "${path.basename(srcAbs)}" already exists in destination folder`)
    }
    try {
      fs.renameSync(srcAbs, destAbs)
    } catch {
      fs.cpSync(srcAbs, destAbs, { recursive: true })
      fs.rmSync(srcAbs, { recursive: true, force: true })
    }
    this.remapTrackedPaths(srcAbs, destAbs)
    this.refreshDerivedState()
    this.syncWatcher()
    this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
    return {
      oldPath: srcAbs,
      newPath: destAbs,
      relativePath: path.relative(paperDir, destAbs).split(path.sep).join('/'),
      kind,
    }
  }

  copyProjectEntry(
    sourcePath: string,
    targetDir?: string,
  ): { sourcePath: string; newPath: string; relativePath: string; kind: 'file' | 'dir' } {
    this.touchActivity()
    const config = this.getConfig(this.workspace)
    const paperDir = this.resolvePaperDir(config)
    const srcAbs = this.resolveEntryPath(sourcePath, paperDir)
    if (!fs.existsSync(srcAbs)) throw new Error('Source path does not exist')
    const destDir = targetDir && targetDir.trim()
      ? this.resolveEntryPath(targetDir, paperDir)
      : path.dirname(srcAbs)
    fs.mkdirSync(destDir, { recursive: true })
    const kind: 'file' | 'dir' = fs.statSync(srcAbs).isDirectory() ? 'dir' : 'file'
    if (kind === 'dir' && (destDir === srcAbs || destDir.startsWith(srcAbs + path.sep))) {
      throw new Error('Cannot copy a folder into itself or its subfolder')
    }
    const baseName = path.basename(srcAbs)
    const ext = kind === 'file' ? path.extname(baseName) : ''
    const stem = ext ? baseName.slice(0, -ext.length) : baseName
    let destAbs = this.assertInsideWorkspace(path.join(destDir, baseName))
    if (fs.existsSync(destAbs)) {
      destAbs = this.assertInsideWorkspace(path.join(destDir, `${stem} copy${ext}`))
      let n = 2
      while (fs.existsSync(destAbs) && n < 1000) {
        destAbs = this.assertInsideWorkspace(path.join(destDir, `${stem} copy ${n}${ext}`))
        n++
      }
    }
    fs.cpSync(srcAbs, destAbs, { recursive: true, force: false, errorOnExist: true })
    this.refreshDerivedState()
    this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
    return {
      sourcePath: srcAbs,
      newPath: destAbs,
      relativePath: path.relative(paperDir, destAbs).split(path.sep).join('/'),
      kind,
    }
  }

  deleteProjectEntry(targetPath: string): { deletedPath: string; kind: 'file' | 'dir' } {
    this.touchActivity()
    const config = this.getConfig(this.workspace)
    const paperDir = this.resolvePaperDir(config)
    const abs = this.resolveEntryPath(targetPath, paperDir)
    if (!fs.existsSync(abs)) throw new Error('Target path does not exist')
    if (abs === this.workspace || abs === paperDir) {
      throw new Error('Cannot delete workspace or paper root directory')
    }
    const kind: 'file' | 'dir' = fs.statSync(abs).isDirectory() ? 'dir' : 'file'
    fs.rmSync(abs, { recursive: true, force: true })
    this.removeTrackedPaths(abs)
    this.refreshDerivedState()
    this.syncWatcher()
    this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
    return { deletedPath: abs, kind }
  }

  diffHistory(
    baseId: string,
    targetId: string | 'current' = 'current',
    relativePath?: string,
  ): LatexHistoryDiff {
    const config = this.getConfig(this.workspace)
    return this.history.computeDiff(baseId, targetId, file => safeRead(file), {
      relativePath,
      currentBinaryProvider: file => {
        try {
          if (!fs.existsSync(file)) return null
          const st = fs.statSync(file)
          if (!st.isFile() || st.size > MAX_BINARY_ASSET_BYTES) return null
          return fs.readFileSync(file)
        } catch {
          return null
        }
      },
      currentProjectFilesProvider: paperDir => this.collectPaperHistoryFiles(paperDir, config),
    })
  }

  restoreHistory(
    entryId: string,
    options?: { relativePath?: string; restoreAll?: boolean },
  ): { path: string; content: string; mtimeMs: number; restoredFiles: string[] } {
    const entry = this.history.getEntry(entryId)
    if (!entry) throw new Error(`History snapshot "${entryId}" not found`)
    const config = this.getConfig(this.workspace)
    const paperDir = entry.paperDir ? this.assertInsideWorkspace(entry.paperDir) : this.resolvePaperDir(config)

    // Always capture a whole-paper pre-restore safety backup before touching disk
    this.recordHistorySafe(entry.file, '', 'restore-backup', '恢复前自动备份', { force: true })

    const restoredFiles: string[] = []
    let primaryPath = entry.file
    let primaryContent = ''
    let primaryMtimeMs = Date.now()

    const writeRestoredSingle = (relPath: string, targetAbs: string): void => {
      const fileData = this.history.readEntryFile(entryId, relPath)
      if (!fileData) return
      fs.mkdirSync(path.dirname(targetAbs), { recursive: true })
      if (fileData.isBinary && fileData.binary) {
        fs.writeFileSync(targetAbs, fileData.binary)
      } else {
        const text = fileData.text ?? ''
        fs.writeFileSync(targetAbs, text, 'utf-8')
        const stat = fs.statSync(targetAbs)
        this.knownTexFiles.add(targetAbs)
        this.knownFileStats.set(targetAbs, { mtimeMs: stat.mtimeMs, size: stat.size })
        this.lastSelfWrites.set(targetAbs, {
          hash: sha256Text(text),
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          at: Date.now(),
        })
        if (this.annotations.relocateForFile(targetAbs, text)) {
          this.emit({ type: 'annotations-updated', workspace: this.workspace, annotations: this.annotations.list() })
        }
        if (targetAbs === primaryPath || !primaryContent) {
          primaryContent = text
          primaryMtimeMs = stat.mtimeMs
        }
      }
      const stat = fs.statSync(targetAbs)
      restoredFiles.push(targetAbs)
      this.emit({ type: 'file-changed', workspace: this.workspace, file: targetAbs, mtimeMs: stat.mtimeMs })
    }

    if (options?.restoreAll && entry.scope === 'project' && entry.files) {
      for (const rel of Object.keys(entry.files)) {
        const abs = this.assertInsideWorkspace(path.resolve(paperDir, rel))
        writeRestoredSingle(rel, abs)
      }
      primaryPath = this.activeFile ?? this.rootFile ?? restoredFiles[0] ?? entry.file
    } else {
      const rel = options?.relativePath?.trim()
        ? options.relativePath.split(path.sep).join('/')
        : entry.relativePath
      const targetAbs = entry.scope === 'project'
        ? this.assertInsideWorkspace(path.resolve(paperDir, rel))
        : this.assertInsideWorkspace(entry.file)
      primaryPath = targetAbs
      const fileData = this.history.readEntryFile(entryId, rel)
      if (!fileData) throw new Error(`History blob missing for "${entryId}" (${rel})`)
      writeRestoredSingle(rel, targetAbs)
    }

    const restoreTitle = options?.restoreAll
      ? `整篇论文已恢复至 ${entry.label || entry.id.slice(0, 6)}`
      : `已恢复至 ${entry.label || entry.id.slice(0, 6)}`
    this.recordHistorySafe(primaryPath, primaryContent, 'checkpoint', restoreTitle, { force: true })
    this.refreshOutline()
    this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
    return { path: primaryPath, content: primaryContent, mtimeMs: primaryMtimeMs, restoredFiles }
  }

  listAnnotations(filter?: {
    file?: string
    author?: AnnotationAuthor
    status?: AnnotationStatus
  }): LatexAnnotation[] {
    const file = filter?.file ? this.assertInsideWorkspace(filter.file) : undefined
    return this.annotations.list({ ...filter, file })
  }

  addAnnotation(input: Omit<AddAnnotationInput, 'file'> & { file?: string }): LatexAnnotation {
    const target = input.file ? this.assertInsideWorkspace(input.file) : (this.activeFile ?? this.rootFile)
    if (!target) {
      throw new Error('No LaTeX file specified or active for annotation.')
    }
    const created = this.annotations.add({ ...input, file: target })
    this.emit({ type: 'annotations-updated', workspace: this.workspace, annotations: this.annotations.list() })
    return created
  }

  resolveAnnotation(id: string, status: AnnotationStatus = 'resolved', resolutionNote?: string): LatexAnnotation {
    const updated = this.annotations.resolve(id, status, resolutionNote)
    this.emit({ type: 'annotations-updated', workspace: this.workspace, annotations: this.annotations.list() })
    return updated
  }

  deleteAnnotation(id: string): boolean {
    const ok = this.annotations.delete(id)
    if (ok) {
      this.emit({ type: 'annotations-updated', workspace: this.workspace, annotations: this.annotations.list() })
    }
    return ok
  }

  navigateHighlight(options: {
    file?: string
    line: number
    endLine?: number
    view?: 'latex' | 'pdf' | 'html'
    message?: string
    openTab?: boolean
  }): NavigateHighlightPayload {
    const target = options.file ? this.assertInsideWorkspace(options.file) : (this.activeFile ?? this.rootFile)
    if (!target) {
      throw new Error('No LaTeX file available to navigate to.')
    }
    this.activeFile = target
    const startLine = Math.max(1, Math.floor(options.line || 1))
    const endLine = Math.max(startLine, Math.floor(options.endLine ?? startLine))
    const payload: NavigateHighlightPayload = {
      id: `nav-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      workspace: this.workspace,
      file: target,
      line: startLine,
      endLine,
      view: options.view ?? 'latex',
      message: options.message?.trim() || undefined,
      openTab: options.openTab !== false,
    }
    this.emit({ type: 'navigate-highlight', workspace: this.workspace, payload })
    return payload
  }

  getRecentLogs(limit = 120): string[] {
    const n = Math.max(1, Math.min(MAX_RECENT_LOGS, Math.floor(limit)))
    return this.recentLogs.slice(-n)
  }

  private collectPaperHistoryFiles(paperDir: string, config: LatexWorkshopConfig): ProjectSnapshotFileInput[] {
    const compiledPdf = this.rootFile ? path.resolve(getPdfPath(this.rootFile, config, this.workspace)) : null
    const allFiles = this.walkWorkspaceFiles(paperDir, true)
    const out: ProjectSnapshotFileInput[] = []
    for (const abs of allFiles) {
      // Skip generated compiled PDF output so builds do not bloat version history; keep source figures & images!
      if (compiledPdf && path.resolve(abs) === compiledPdf) continue
      const rel = path.relative(paperDir, abs).split(path.sep).join('/')
      if (!rel || rel.startsWith('..')) continue
      try {
        const st = fs.statSync(abs)
        if (!st.isFile()) continue
        const isBinary = isMediaVisiblePath(abs) && !abs.toLowerCase().endsWith('.svg')
        if (isBinary) {
          if (st.size > MAX_BINARY_ASSET_BYTES) continue
          out.push({ absPath: abs, relativePath: rel, binary: true, buffer: fs.readFileSync(abs) })
        } else {
          if (st.size > 4 * 1024 * 1024) continue
          out.push({ absPath: abs, relativePath: rel, binary: false, text: fs.readFileSync(abs, 'utf-8') })
        }
      } catch {
        // Ignore transiently inaccessible files during snapshot scan.
      }
    }
    return out
  }

  private recordHistorySafe(
    filePath: string,
    content: string,
    source: HistorySource,
    label?: string,
    options?: RecordHistoryOptions,
  ): void {
    try {
      const config = this.getConfig(this.workspace)
      const paperDir = this.resolvePaperDir(config)
      const files = this.collectPaperHistoryFiles(paperDir, config)
      if (files.length > 0) {
        this.history.recordProjectSnapshot({
          paperDir,
          primaryFile: filePath,
          source,
          label,
          files,
          options,
        })
        return
      }
      if (content) {
        this.history.record(filePath, content, source, label, options)
      }
    } catch {
      // History errors must never break file saving or watching.
    }
  }

  async build(options: {
    target?: BuildTarget
    recipeName?: string
    htmlRecipeName?: string
    rootFile?: string
  } = {}): Promise<BuildRunResult> {
    if (options.rootFile) {
      this.setRootFile(options.rootFile, this.rootLocked)
    }
    if (!this.rootFile) {
      this.discoverInitialRoot()
    }
    if (!this.rootFile) {
      return {
        success: false,
        target: options.target ?? 'pdf',
        diagnostics: [],
        error: 'No LaTeX root file found in workspace.',
        durationMs: 0,
      }
    }

    const config = this.getConfig(this.workspace)
    // Snapshot entire paper project once before build if modified
    if (fs.existsSync(this.rootFile)) {
      this.recordHistorySafe(this.rootFile, safeRead(this.rootFile), 'build')
    }
    const res = await this.builder.build(this.rootFile, config, {
      target: options.target,
      recipeName: options.recipeName,
      htmlRecipeName: options.htmlRecipeName,
      workspaceDir: this.workspace,
      callbacks: {
        onLog: (line, channel) => {
          this.appendLog(line)
          this.emit({ type: 'log', workspace: this.workspace, line, channel })
        },
        onStateChange: build => {
          this.emit({ type: 'build-status', workspace: this.workspace, build })
        },
        onDiagnostics: diagnostics => {
          this.buildDiagnostics = diagnostics
        },
        onPdfUpdated: (pdfPath, mtimeMs) => {
          this.emit({ type: 'pdf-updated', workspace: this.workspace, pdfPath, mtimeMs })
        },
        onHtmlUpdated: (htmlPath, mtimeMs) => {
          this.emit({ type: 'html-updated', workspace: this.workspace, htmlPath, mtimeMs })
        },
      },
    })

    if (this.activeFile) {
      this.lintDiagnostics = runLinters(this.activeFile, this.rootFile, config)
    }
    this.refreshDerivedState()
    this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
    return res
  }

  stopBuild(): void {
    this.builder.stopAll()
  }

  runLintNow(filePath?: string): LatexDiagnostic[] {
    const target = filePath ? this.assertInsideWorkspace(filePath) : (this.activeFile ?? this.rootFile)
    if (!target) return []
    const config = this.getConfig(this.workspace)
    this.lintDiagnostics = runLinters(target, this.rootFile, config)
    this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
    return this.getAllDiagnostics()
  }

  getAllDiagnostics(): LatexDiagnostic[] {
    return [...this.buildDiagnostics, ...this.lintDiagnostics]
  }

  getSnapshot(): WorkspaceProjectSnapshot {
    const config = this.getConfig(this.workspace)
    const build = this.builder.refreshArtifacts(this.rootFile, config, this.workspace)
    const paperDir = this.resolvePaperDir(config)
    const paperDirRelative = path.relative(this.workspace, paperDir).split(path.sep).join('/') || '.'
    const rootProjects = this.listRootProjects()
    const files = this.scanProjectFiles(paperDir)
    const dirs = this.walkWorkspaceDirs(paperDir)
    return {
      workspace: this.workspace,
      paperDir,
      paperDirRelative,
      rootFile: this.rootFile,
      rootLocked: this.rootLocked,
      activeFile: this.activeFile,
      rootProjects,
      files,
      dirs,
      build,
      diagnostics: this.getAllDiagnostics(),
      outline: this.outline,
      recentLogs: [...this.recentLogs],
    }
  }

  private resolvePaperDir(config: LatexWorkshopConfig): string {
    const configured = (config['dsh.paperDir'] ?? '').trim()
    if (configured) {
      try {
        const candidate = this.assertInsideWorkspace(configured)
        if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
          return candidate
        }
      } catch {
        // Ignore invalid configured paperDir outside workspace.
      }
    }
    if (this.rootFile && fs.existsSync(this.rootFile)) {
      return path.dirname(path.resolve(this.rootFile))
    }
    return this.workspace
  }

  private listRootProjects(): RootProjectOption[] {
    return this.findRootCandidates().map(abs => {
      const dir = path.dirname(abs)
      return {
        path: abs,
        relativePath: path.relative(this.workspace, abs).split(path.sep).join('/'),
        paperDir: dir,
        paperDirRelative: path.relative(this.workspace, dir).split(path.sep).join('/') || '.',
      }
    })
  }

  assertInsideWorkspace(filePath: string): string {
    const abs = path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(this.workspace, filePath)
    const rel = path.relative(this.workspace, abs)
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`Path "${filePath}" is outside workspace "${this.workspace}"`)
    }
    return abs
  }

  private discoverInitialRoot(): void {
    const config = this.getConfig(this.workspace)
    if (config['dsh.rootFile']) {
      let root: string | null = null
      try {
        root = this.validateBindingPath(config['dsh.rootFile'], 'file')
      } catch (err) {
        // A saved root may have been deleted or moved while the workbench was closed.
      }
      if (root) {
        this.rootFile = root
        this.rootLocked = config['dsh.rootLocked'] === true
        if (!this.activeFile) this.activeFile = root
        return
      }
    }
    this.rootLocked = false
    const candidates = this.findRootCandidates()
    if (candidates.length === 0) {
      this.rootFile = null
      return
    }
    // Prefer root-level main.tex / paper.tex / thesis.tex, else shallowest root candidate
    candidates.sort((a, b) => {
      const aScore = rootPriorityScore(a, this.workspace)
      const bScore = rootPriorityScore(b, this.workspace)
      return aScore - bScore
    })
    this.rootFile = candidates[0]!
    if (!this.activeFile) this.activeFile = this.rootFile
  }

  private resolveRootForFile(filePath: string): string | null {
    // 1. Magic comment %! TeX root = ...
    const magic = parseMagicComments(filePath)
    if (magic.root) {
      const candidate = path.resolve(path.dirname(filePath), magic.root)
      if (fs.existsSync(candidate)) return candidate
    }

    // 2. If the file itself has \documentclass (and is not a subfile pointing elsewhere)
    const content = safeRead(filePath)
    const subfileMatch = /\\documentclass(?:\[([^\]]+)\])?\{subfiles\}/.exec(content)
    if (subfileMatch?.[1]) {
      const parentCandidate = path.resolve(path.dirname(filePath), subfileMatch[1].trim())
      const withExt = parentCandidate.endsWith('.tex') ? parentCandidate : `${parentCandidate}.tex`
      if (fs.existsSync(withExt)) return withExt
    }
    if (/\\documentclass\b/.test(content) && /\\begin\{document\}/.test(content)) {
      return filePath
    }

    // 3. Check if any root candidate in the workspace includes this file
    const absTarget = path.resolve(filePath)
    const candidates = this.findRootCandidates()
    for (const candidate of candidates) {
      const included = collectIncludedTexFiles(candidate)
      if (included.has(absTarget)) {
        return candidate
      }
    }

    // 4. Nearest ancestor directory with a root candidate
    let dir = path.dirname(absTarget)
    while (dir.startsWith(this.workspace)) {
      const inDir = candidates.find(c => path.dirname(c) === dir)
      if (inDir) return inDir
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }

    return this.rootFile ?? candidates[0] ?? null
  }

  private findRootCandidates(): string[] {
    const texFiles = this.walkWorkspaceFiles().filter(f => f.toLowerCase().endsWith('.tex'))
    const roots: string[] = []
    for (const f of texFiles) {
      const text = safeRead(f)
      if (/\\documentclass\b/.test(text) && !/\\documentclass(?:\[[^\]]*\])?\{subfiles\}/.test(text)) {
        roots.push(f)
      }
    }
    return roots
  }

  private scanProjectFiles(scopeDir: string = this.workspace): ProjectFileEntry[] {
    const allFiles = this.walkWorkspaceFiles(scopeDir, true)
    const includedSet = this.rootFile ? collectIncludedTexFiles(this.rootFile) : new Set<string>()
    const diags = this.getAllDiagnostics()
    const diagCounts = new Map<string, { errors: number; warnings: number }>()
    for (const d of diags) {
      const key = path.resolve(d.file)
      const cur = diagCounts.get(key) ?? { errors: 0, warnings: 0 }
      if (d.severity === 'error') cur.errors++
      else if (d.severity === 'warning') cur.warnings++
      diagCounts.set(key, cur)
    }

    return allFiles.map(abs => {
      const text = abs.toLowerCase().endsWith('.tex') ? safeRead(abs) : ''
      const isRootCandidate = abs.toLowerCase().endsWith('.tex')
        && /\\documentclass\b/.test(text)
        && !/\\documentclass(?:\[[^\]]*\])?\{subfiles\}/.test(text)
      const counts = diagCounts.get(abs) ?? { errors: 0, warnings: 0 }
      let mtimeMs = 0
      try { mtimeMs = fs.statSync(abs).mtimeMs } catch { /* ignore */ }
      return {
        path: abs,
        relativePath: path.relative(scopeDir, abs).split(path.sep).join('/'),
        name: path.basename(abs),
        ext: path.extname(abs).toLowerCase(),
        isRootCandidate,
        isCurrentRoot: this.rootFile !== null && path.resolve(this.rootFile) === abs,
        includedByRoot: includedSet.has(abs),
        errorCount: counts.errors,
        warningCount: counts.warnings,
        mtimeMs,
      }
    })
  }

  private walkWorkspaceFiles(baseDir: string = this.workspace, includeMedia = false): string[] {
    const results: string[] = []
    const walk = (dir: string, depth: number): void => {
      if (depth > 6 || results.length >= MAX_SCANNED_FILES) return
      let entries: fs.Dirent[]
      try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const entry of entries) {
        if (results.length >= MAX_SCANNED_FILES) return
        if (entry.name.startsWith('.') && entry.name !== '.dsh-latex.json') continue
        if (IGNORED_DIRS.has(entry.name)) continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          walk(full, depth + 1)
        } else if (entry.isFile() && (includeMedia ? isPaperTreeVisiblePath(entry.name) : isTexFamilyPath(entry.name))) {
          results.push(full)
        }
      }
    }
    walk(baseDir, 0)
    results.sort((a, b) => a.localeCompare(b))
    return results
  }

  private walkWorkspaceDirs(baseDir: string = this.workspace): string[] {
    const results: string[] = []
    const walk = (dir: string, depth: number): void => {
      if (depth > 5 || results.length >= 250) return
      let entries: fs.Dirent[]
      try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const entry of entries) {
        if (results.length >= 250) return
        if (!entry.isDirectory()) continue
        if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue
        const full = path.join(dir, entry.name)
        results.push(path.relative(baseDir, full).split(path.sep).join('/'))
        walk(full, depth + 1)
      }
    }
    walk(baseDir, 0)
    results.sort((a, b) => a.localeCompare(b))
    return results
  }

  private refreshDerivedState(): void {
    const config = this.getConfig(this.workspace)
    this.builder.refreshArtifacts(this.rootFile, config, this.workspace)
    this.refreshOutline()
  }

  private refreshOutline(): void {
    if (!this.rootFile || !fs.existsSync(this.rootFile)) {
      this.outline = []
      return
    }
    const config = this.getConfig(this.workspace)
    this.outline = buildProjectOutline(this.rootFile, {
      includeFloats: config['view.outline.floats.enabled'],
    })
  }

  private closeWatchers(): void {
    for (const w of this.watchers) {
      try { w.close() } catch { /* ignore already-closed watcher */ }
    }
    this.watchers = []
    this.watchedDir = null
  }

  /**
   * Watch ONLY the active paperDir using OS-native recursive FSEvents/ReadDirectoryChangesW
   * on macOS/Windows (0 per-file FDs, prevents EMFILE / spawn EBADF in DSH Host).
   * Falls back to strictly bounded subdirectory watching on Linux.
   */
  private syncWatcher(): void {
    const config = this.getConfig(this.workspace)
    const targetDir = this.resolvePaperDir(config)
    if (this.watchedDir === targetDir && this.watchers.length > 0) {
      return
    }
    this.closeWatchers()
    if (!fs.existsSync(targetDir)) return

    this.knownTexFiles = new Set(this.walkWorkspaceFiles(targetDir).map(f => path.resolve(f)))
    if (this.activeFile) this.knownTexFiles.add(path.resolve(this.activeFile))
    if (this.rootFile) this.knownTexFiles.add(path.resolve(this.rootFile))
    for (const f of this.knownTexFiles) {
      this.seedFileStat(f)
    }
    this.watchedDir = targetDir

    const onFsEvent = (baseDir: string, filename: string | Buffer | null): void => {
      if (!filename) return
      const relStr = Buffer.isBuffer(filename) ? filename.toString('utf-8') : filename
      if (!relStr || isIgnoredRelativePath(relStr)) return
      const abs = path.resolve(baseDir, relStr)
      if (isTexFamilyPath(abs)) {
        this.scheduleWatchedFileEvent(abs)
      } else if (isMediaVisiblePath(abs)) {
        this.scheduleMediaSnapshotRefresh()
      }
    }

    try {
      if (process.platform === 'darwin' || process.platform === 'win32') {
        const watcher = fs.watch(targetDir, { recursive: true, persistent: false }, (_eventType, filename) => {
          onFsEvent(targetDir, filename)
        })
        watcher.on('error', () => {
          this.removeWatcher(watcher)
        })
        this.watchers.push(watcher)
      } else {
        // Bounded shallow directory watch on Linux to avoid inotify/FD exhaustion.
        const dirs = this.collectWatchableDirs(targetDir, MAX_LINUX_WATCH_DIRS)
        for (const dir of dirs) {
          try {
            const watcher = fs.watch(dir, { persistent: false }, (_eventType, filename) => {
              onFsEvent(dir, filename)
            })
            watcher.on('error', () => {
              this.removeWatcher(watcher)
            })
            this.watchers.push(watcher)
          } catch {
            // Skip unreadable or limit-hit subdirectory without crashing the host.
          }
        }
      }
    } catch {
      // Watcher failure should never crash the plugin or DSH host.
    }
  }

  private removeWatcher(watcher: fs.FSWatcher): void {
    try { watcher.close() } catch { /* ignore */ }
    const idx = this.watchers.indexOf(watcher)
    if (idx >= 0) this.watchers.splice(idx, 1)
  }

  private collectWatchableDirs(baseDir: string, maxDirs: number): string[] {
    const dirs: string[] = [baseDir]
    const queue: Array<{ dir: string; depth: number }> = [{ dir: baseDir, depth: 0 }]
    while (queue.length > 0 && dirs.length < maxDirs) {
      const current = queue.shift()!
      if (current.depth >= 4) continue
      let entries: fs.Dirent[]
      try { entries = fs.readdirSync(current.dir, { withFileTypes: true }) } catch { continue }
      for (const entry of entries) {
        if (dirs.length >= maxDirs) break
        if (!entry.isDirectory()) continue
        if (entry.name.startsWith('.') || IGNORED_DIRS.has(entry.name)) continue
        const full = path.join(current.dir, entry.name)
        dirs.push(full)
        queue.push({ dir: full, depth: current.depth + 1 })
      }
    }
    return dirs
  }

  private seedFileStat(abs: string): void {
    try {
      const stat = fs.statSync(abs)
      if (stat.isFile()) {
        this.knownFileStats.set(abs, { mtimeMs: stat.mtimeMs, size: stat.size })
      }
    } catch {
      // File may not exist yet.
    }
  }

  private startStatPoller(): void {
    if (this.pollTimer) return
    this.pollTimer = setInterval(() => {
      this.pollExternalChangesNow()
    }, STAT_POLL_INTERVAL_MS)
    if (typeof this.pollTimer.unref === 'function') {
      this.pollTimer.unref()
    }
  }

  /**
   * Lightweight stat-based fallback poller so external process edits (CloudDriver/FUSE sync,
   * atomic temp-file renames, git checkout, CLI scripts, or files outside paperDir) are
   * always detected promptly even if OS fs.watch misses an event.
   */
  pollExternalChangesNow(): void {
    this.pollTick++
    // Periodically rescan watchedDir (~10s) to catch newly created external files
    if (this.pollTick % 5 === 0 && this.watchedDir && fs.existsSync(this.watchedDir)) {
      const scanned = this.walkWorkspaceFiles(this.watchedDir).map(f => path.resolve(f))
      for (const f of scanned) {
        if (!this.knownTexFiles.has(f)) {
          this.handleWatchedFileEvent(f)
        }
      }
    }

    const candidates = new Set<string>(this.knownTexFiles)
    if (this.activeFile) candidates.add(path.resolve(this.activeFile))
    if (this.rootFile) {
      candidates.add(path.resolve(this.rootFile))
      for (const inc of collectIncludedTexFiles(this.rootFile)) {
        candidates.add(path.resolve(inc))
      }
    }

    for (const abs of candidates) {
      let stat: fs.Stats
      try {
        stat = fs.statSync(abs)
        if (!stat.isFile()) continue
      } catch {
        if (this.knownTexFiles.has(abs)) {
          this.handleWatchedFileEvent(abs)
        }
        continue
      }
      const prev = this.knownFileStats.get(abs)
      if (!prev) {
        this.knownFileStats.set(abs, { mtimeMs: stat.mtimeMs, size: stat.size })
        continue
      }
      if (Math.abs(prev.mtimeMs - stat.mtimeMs) > 0.5 || prev.size !== stat.size) {
        this.handleWatchedFileEvent(abs)
      }
    }
  }

  private scheduleWatchedFileEvent(abs: string): void {
    const existing = this.pendingWatchTimers.get(abs)
    if (existing) clearTimeout(existing)
    const timer = setTimeout(() => {
      this.pendingWatchTimers.delete(abs)
      this.handleWatchedFileEvent(abs)
    }, WATCH_DEBOUNCE_MS)
    this.pendingWatchTimers.set(abs, timer)
  }

  private scheduleMediaSnapshotRefresh(): void {
    if (this.mediaRefreshTimer) clearTimeout(this.mediaRefreshTimer)
    this.mediaRefreshTimer = setTimeout(() => {
      this.mediaRefreshTimer = null
      this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
    }, 300)
  }

  private handleWatchedFileEvent(abs: string): void {
    const exists = fs.existsSync(abs)
    const wasKnown = this.knownTexFiles.has(abs)

    if (!exists) {
      if (!wasKnown) return
      this.knownTexFiles.delete(abs)
      this.knownFileStats.delete(abs)
      this.lastSelfWrites.delete(abs)
      if (this.rootFile && path.resolve(abs) === path.resolve(this.rootFile)) {
        this.updateSavedRootAfterFileChange(this.rootFile, null)
        this.rootFile = null
        this.rootLocked = false
        this.discoverInitialRoot()
      }
      this.refreshDerivedState()
      this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
      return
    }

    let stat: fs.Stats
    try {
      stat = fs.statSync(abs)
      if (!stat.isFile()) return
    } catch {
      return
    }

    this.knownFileStats.set(abs, { mtimeMs: stat.mtimeMs, size: stat.size })

    if (!wasKnown) {
      this.knownTexFiles.add(abs)
      if (!this.rootFile) this.discoverInitialRoot()
      this.refreshDerivedState()
      this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
      return
    }

    const freshContent = safeRead(abs)
    const freshHash = sha256Text(freshContent)
    const selfWrite = this.lastSelfWrites.get(abs)
    if (selfWrite) {
      if (selfWrite.hash === freshHash && Date.now() - selfWrite.at < SELF_WRITE_TTL_MS) {
        // Own writeFile/restoreHistory echo — suppress duplicate ai-change snapshot & false external event
        return
      }
      if (selfWrite.hash !== freshHash || Date.now() - selfWrite.at >= SELF_WRITE_TTL_MS) {
        this.lastSelfWrites.delete(abs)
      }
    }

    this.clearStaleBuildDiagnostics(abs)
    this.recordHistorySafe(abs, freshContent, 'ai-change')
    if (this.annotations.relocateForFile(abs, freshContent)) {
      this.emit({ type: 'annotations-updated', workspace: this.workspace, annotations: this.annotations.list() })
    }
    this.emit({ type: 'file-changed', workspace: this.workspace, file: abs, mtimeMs: stat.mtimeMs })
    this.refreshOutline()
    this.emit({ type: 'snapshot', workspace: this.workspace, snapshot: this.getSnapshot() })
    const config = this.getConfig(this.workspace)
    if (config['latex.autoBuild.run'] === 'onFileChange') {
      this.scheduleAutoBuild(config['latex.autoBuild.interval'] ?? 1000)
    }
  }

  private scheduleAutoBuild(delayMs: number): void {
    if (this.autoBuildTimer) clearTimeout(this.autoBuildTimer)
    const wait = Math.max(200, delayMs)
    this.autoBuildTimer = setTimeout(() => {
      this.autoBuildTimer = null
      const now = Date.now()
      if (now - this.lastAutoBuildAt < 500) return
      this.lastAutoBuildAt = now
      void this.build()
    }, wait)
  }

  private clearStaleBuildDiagnostics(editedAbsPath: string): void {
    if (this.buildDiagnostics.length === 0) return
    const target = path.resolve(editedAbsPath)
    this.buildDiagnostics = this.buildDiagnostics.filter(d => {
      if (!d.file) return false
      const diagAbs = path.isAbsolute(d.file) ? path.resolve(d.file) : path.resolve(this.workspace, d.file)
      return diagAbs !== target
    })
  }

  private appendLog(line: string): void {
    this.recentLogs.push(line)
    if (this.recentLogs.length > MAX_RECENT_LOGS) {
      this.recentLogs.splice(0, this.recentLogs.length - MAX_RECENT_LOGS)
    }
  }
}

const IDLE_WATCHER_SLEEP_MS = 5 * 60 * 1000
const IDLE_SWEEP_INTERVAL_MS = 60 * 1000

export class WorkspaceManager {
  private readonly projects = new Map<string, WorkspaceProject>()
  private readonly idleSweepTimer: ReturnType<typeof setInterval>

  constructor(
    private readonly getConfig: (workspace: string) => LatexWorkshopConfig,
    private readonly emit: WorkspaceEventListener,
    private readonly saveWorkspaceConfig?: SaveWorkspaceConfig,
  ) {
    this.idleSweepTimer = setInterval(() => {
      this.suspendIdleProjects()
    }, IDLE_SWEEP_INTERVAL_MS)
    if (typeof this.idleSweepTimer.unref === 'function') {
      this.idleSweepTimer.unref()
    }
  }

  getOrCreate(workspace: string): WorkspaceProject {
    const abs = path.resolve(workspace)
    let project = this.projects.get(abs)
    if (!project) {
      project = new WorkspaceProject(abs, this.getConfig, this.emit, this.saveWorkspaceConfig)
      this.projects.set(abs, project)
    } else {
      project.touchActivity()
    }
    return project
  }

  setActiveClientCount(workspace: string, count: number): void {
    const proj = this.projects.get(path.resolve(workspace))
    proj?.setActiveClientCount(count)
  }

  suspendIdleProjects(idleMs = IDLE_WATCHER_SLEEP_MS, now = Date.now()): number {
    let suspended = 0
    for (const proj of this.projects.values()) {
      if (proj.suspendIfIdle(idleMs, now)) {
        suspended++
      }
    }
    return suspended
  }

  disposeAll(): void {
    clearInterval(this.idleSweepTimer)
    for (const proj of this.projects.values()) {
      proj.dispose()
    }
    this.projects.clear()
  }

  onConfigUpdated(workspace?: string): void {
    if (workspace) {
      const proj = this.projects.get(path.resolve(workspace))
      proj?.onConfigUpdated()
      return
    }
    for (const proj of this.projects.values()) {
      proj.onConfigUpdated()
    }
  }
}

function isIgnoredRelativePath(relPath: string): boolean {
  const segments = relPath.split(/[/\\]+/).filter(Boolean)
  for (const seg of segments) {
    if (IGNORED_DIRS.has(seg)) return true
    if (seg.startsWith('.') && seg !== '.dsh-latex.json') return true
  }
  return false
}

function rootPriorityScore(filePath: string, workspace: string): number {
  const rel = path.relative(workspace, filePath)
  const depth = rel.split(path.sep).length
  const base = path.basename(filePath).toLowerCase()
  const nameBonus = base === 'main.tex' ? 0 : base === 'paper.tex' ? 1 : base === 'thesis.tex' ? 2 : 10
  return depth * 20 + nameBonus
}

function sha256Text(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf-8').digest('hex')
}

function safeRead(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf-8')
  } catch {
    return ''
  }
}
