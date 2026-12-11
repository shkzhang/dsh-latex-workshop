/**
 * Ultra-Compact DSH-Native Dual-Surface LaTeX Workbench:
 * - Single unified 36px header bar merging file tabs, root selector, animated split Compile button,
 *   3-pane view toggles [LaTeX | HTML | PDF], History & Diff, Translate, and Theme
 * - Full multi-pane drag resize between every adjacent visible viewport
 * - Zero-arrow minimalist ScopedDirectoryTree strictly inside paperDir
 * - Floating AI Dock Orb showing live DSH Agent progress & toggling overlay composer (zero double scrollbars)
 * - Selection-to-DSH-Composer quoting from LaTeX, HTML, and PDF views
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  AlertCircle,
  BookOpen,
  Calculator,
  Check,
  ChevronDown,
  ChevronRight,
  Crosshair,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  History,
  Languages,
  Loader2,
  Lock,
  Maximize2,
  MessageSquare,
  Moon,
  PanelLeft,
  Play,
  Save,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Unlock,
  Wand2,
  X,
} from 'lucide-react'
import type { OutlineNode, PreviewTheme, ProjectFileEntry } from '../../shared/types.js'
import { getWorkspaceStore, type PaneKey } from '../api.js'
import { LatexCodeEditor } from '../editor/LatexCodeEditor.js'
import { tText, type PluginLang } from '../i18n.js'
import { HtmlPreviewPane } from '../preview/HtmlPreviewPane.js'
import { PdfPreviewPane } from '../preview/PdfPreviewPane.js'
import { HistoryDiffModal } from './HistoryDiffModal.js'

export interface AiWorkStatus {
  running: boolean
  pendingCount: number
  elapsedSec: number
  justFinished: boolean
  lastError: string | null
}

export interface LatexWorkbenchProps {
  workspace: string | undefined
  surface: 'sidebar' | 'tab'
  lang: PluginLang
  initialFile?: string
  aiStatus?: AiWorkStatus
  onQuoteToComposer?: (quoteText: string) => boolean
  onOpenExternalFile?: (filePath: string, line?: number) => void
  onOpenFullTab?: () => void
}

type RailTab = 'files' | 'outline' | 'recipes' | 'snippets' | 'problems'
type DrawerTab = 'log' | 'diagnostics' | 'tools'

interface DirTreeNode {
  name: string
  path: string
  type: 'dir' | 'file'
  file?: ProjectFileEntry
  children: DirTreeNode[]
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function buildScopedFileTree(files: ProjectFileEntry[]): DirTreeNode[] {
  const rootChildren: DirTreeNode[] = []
  const dirMap = new Map<string, DirTreeNode>()

  const getOrCreateDir = (relDir: string): DirTreeNode => {
    const existing = dirMap.get(relDir)
    if (existing) return existing
    const parts = relDir.split('/')
    const name = parts[parts.length - 1]!
    const node: DirTreeNode = { name, path: relDir, type: 'dir', children: [] }
    dirMap.set(relDir, node)
    if (parts.length === 1) {
      rootChildren.push(node)
    } else {
      const parent = getOrCreateDir(parts.slice(0, -1).join('/'))
      parent.children.push(node)
    }
    return node
  }

  for (const f of files) {
    const parts = f.relativePath.split('/').filter(Boolean)
    const fileNode: DirTreeNode = {
      name: f.name,
      path: f.path,
      type: 'file',
      file: f,
      children: [],
    }
    if (parts.length <= 1) {
      rootChildren.push(fileNode)
    } else {
      const parent = getOrCreateDir(parts.slice(0, -1).join('/'))
      parent.children.push(fileNode)
    }
  }

  const sortNodes = (list: DirTreeNode[]): void => {
    list.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
      return byName.compare(a.name, b.name)
    })
    for (const item of list) {
      if (item.children.length > 0) sortNodes(item.children)
    }
  }
  sortNodes(rootChildren)
  return rootChildren
}

function formatElapsed(sec: number): string {
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

export function LatexWorkbench({
  workspace,
  surface,
  lang,
  initialFile,
  aiStatus,
  onQuoteToComposer,
  onOpenExternalFile,
  onOpenFullTab,
}: LatexWorkbenchProps) {
  const isZh = lang === 'zh'
  const [railOpen, setRailOpen] = useState(false)
  const [railTab, setRailTab] = useState<RailTab>('files')
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({})
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('diagnostics')
  const [selectedRecipe, setSelectedRecipe] = useState<string>('')
  const [buildMenuOpen, setBuildMenuOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [insertSnippet, setInsertSnippet] = useState<{ text: string; seq: number } | null>(null)
  const [scrollHeading, setScrollHeading] = useState<{ title: string; seq: number } | null>(null)
  const [resizingIdx, setResizingIdx] = useState<number | null>(null)
  const panesRef = useRef<HTMLDivElement | null>(null)
  const buildMenuRef = useRef<HTMLDivElement | null>(null)

  const store = workspace ? getWorkspaceStore(workspace) : null
  const state = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : getNullState,
  )

  useEffect(() => {
    if (store && initialFile) {
      void store.openFile(initialFile)
    }
  }, [store, initialFile])

  useEffect(() => {
    if (!buildMenuOpen) return
    const onDocDown = (ev: MouseEvent): void => {
      if (buildMenuRef.current && !buildMenuRef.current.contains(ev.target as Node)) {
        setBuildMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', onDocDown)
    return () => window.removeEventListener('mousedown', onDocDown)
  }, [buildMenuOpen])

  const fileTree = useMemo(
    () => buildScopedFileTree(state?.snapshot?.files ?? []),
    [state?.snapshot?.files],
  )

  const handleReverseSync = useCallback((file: string, line: number, column: number) => {
    if (!store) return
    void store.openFile(file, line, column)
    if (surface === 'sidebar' && onOpenExternalFile && state?.config['dsh.sidebar.openMode'] === 'native-tabs') {
      onOpenExternalFile(file, line)
    }
  }, [store, surface, onOpenExternalFile, state?.config])

  const handleQuote = useCallback((quoteText: string) => {
    if (!store) return
    if (surface === 'tab') {
      store.setComposerVisible(true)
    }
    if (onQuoteToComposer) {
      onQuoteToComposer(quoteText)
      store.showToast(isZh ? '已引用到对话输入框' : 'Quoted into chat composer', 1800)
    } else {
      void navigator.clipboard?.writeText(quoteText).catch(() => {})
      store.showToast(isZh ? '已复制引用内容' : 'Copied quote', 1800)
    }
  }, [store, surface, onQuoteToComposer, isZh])

  const startPaneResize = (
    ev: React.MouseEvent,
    leftKey: PaneKey,
    rightKey: PaneKey,
    dividerIdx: number,
    activePanes: PaneKey[],
  ): void => {
    if (!store || !panesRef.current) return
    ev.preventDefault()
    const containerRect = panesRef.current.getBoundingClientRect()
    const totalPx = Math.max(1, containerRect.width)
    const startX = ev.clientX
    const startWeights = { ...store.getSnapshot().paneWeights }
    const totalVisibleWeight = activePanes.reduce((sum, key) => sum + startWeights[key], 0)
    const pairSum = startWeights[leftKey] + startWeights[rightKey]
    const minWeight = Math.min(pairSum * 0.4, totalVisibleWeight * 0.14)

    setResizingIdx(dividerIdx)
    const prevCursor = document.body.style.cursor
    const prevSelect = document.body.style.userSelect
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'

    const onMove = (moveEv: MouseEvent): void => {
      const deltaPx = moveEv.clientX - startX
      const deltaWeight = (deltaPx / totalPx) * totalVisibleWeight
      const nextLeft = Math.max(minWeight, Math.min(pairSum - minWeight, startWeights[leftKey] + deltaWeight))
      const nextRight = pairSum - nextLeft
      store.setPaneWeights({
        ...startWeights,
        [leftKey]: nextLeft,
        [rightKey]: nextRight,
      })
    }

    const onUp = (): void => {
      setResizingIdx(null)
      document.body.style.cursor = prevCursor
      document.body.style.userSelect = prevSelect
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  if (!workspace || !store || !state) {
    return (
      <div
        className="dsh-lw-root"
        data-conversation-composer-overlay={surface === 'tab' ? '' : undefined}
        data-dsh-latex-full={surface === 'tab' ? 'true' : undefined}
        data-dsh-latex-composer="hidden"
      >
        <div className="dsh-lw-empty">{tText(lang, 'noWorkspace')}</div>
      </div>
    )
  }

  const snap = state.snapshot
  const activeFile = state.activeFile
  const activeBuf = activeFile ? state.buffers[activeFile] : undefined
  const isBuilding = Boolean(snap?.build.pdfBuilding || snap?.build.htmlBuilding)
  const allDiags = snap?.diagnostics ?? []
  const errorCount = allDiags.filter(d => d.severity === 'error').length
  const warnCount = allDiags.filter(d => d.severity === 'warning').length
  const activeDiags = activeFile ? allDiags.filter(d => d.file === activeFile) : []
  const recipes = state.config['latex.recipes'] ?? []
  const rootProjects = snap?.rootProjects ?? []
  const buildFlash = state.buildFlash

  const { latex: showLatex, html: showHtml, pdf: showPdf } = state.visiblePanes
  const activePanes: PaneKey[] = []
  if (showLatex) activePanes.push('latex')
  if (showHtml) activePanes.push('html')
  if (showPdf) activePanes.push('pdf')

  const triggerBuild = async (explicitTarget?: 'pdf' | 'html' | 'both', recipeOverride?: string): Promise<void> => {
    const chosenRecipe = recipeOverride ?? (selectedRecipe || undefined)
    let target = explicitTarget
    if (!target) {
      if (chosenRecipe) {
        target = state.config['htmlPdf.build.parallel.enabled'] ? 'both' : 'pdf'
      } else if (showHtml && showPdf) {
        target = 'both'
      } else if (showHtml && !showPdf) {
        target = 'html'
      } else {
        target = 'pdf'
      }
    }
    const res = await store.build(target, chosenRecipe)
    if (!res.success) {
      setDrawerOpen(true)
      setDrawerTab('log')
    }
  }

  const cycleTheme = (): void => {
    const order: PreviewTheme[] = ['normal', 'dark', 'sepia']
    const next = order[(order.indexOf(state.previewTheme) + 1) % order.length]!
    store.setPreviewTheme(next)
  }

  const toggleDir = (dirPath: string): void => {
    setExpandedDirs(prev => ({ ...prev, [dirPath]: !prev[dirPath] }))
  }

  const formatEditorQuote = (payload: { text: string; startLine: number; endLine: number }): string => {
    const rel = activeFile && workspace && activeFile.startsWith(workspace)
      ? activeFile.slice(workspace.length).replace(/^\/+/, '')
      : (activeFile?.split('/').pop() ?? 'main.tex')
    const rangeTag = payload.startLine === payload.endLine
      ? `L${payload.startLine}`
      : `L${payload.startLine}-L${payload.endLine}`
    return `引用 \`${rel}\` (${rangeTag})：\n\`\`\`latex\n${payload.text}\n\`\`\``
  }

  const renderLatexPane = () => (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0 }}>
      {activeFile && activeBuf?.externalChanged ? (
        <div className="dsh-lw-conflict-banner">
          <span>{tText(lang, 'externalChangedBanner')}</span>
          <div className="dsh-lw-toolbar-group">
            <button type="button" className="dsh-lw-btn primary" onClick={() => { void store.reloadFileFromDisk(activeFile) }}>
              {tText(lang, 'reloadFromDisk')}
            </button>
            <button type="button" className="dsh-lw-btn subtle" onClick={() => store.dismissExternalChange(activeFile)}>
              {tText(lang, 'keepMine')}
            </button>
          </div>
        </div>
      ) : null}

      {activeFile && activeBuf ? (
        <LatexCodeEditor
          filePath={activeFile}
          content={activeBuf.content}
          fontSize={state.config['dsh.editor.fontSize']}
          wordWrap={state.config['dsh.editor.wordWrap']}
          diagnostics={activeDiags}
          completions={state.completions}
          jumpTo={state.jumpTarget?.file === activeFile ? state.jumpTarget : null}
          insertSnippet={insertSnippet}
          onChange={next => store.updateBufferContent(activeFile, next)}
          onSave={() => { void store.saveFile(activeFile, true) }}
          onSyncForward={(line, col) => { void store.synctexForward(activeFile, line, col) }}
          onQuoteSelection={payload => handleQuote(formatEditorQuote(payload))}
        />
      ) : (
        <div className="dsh-lw-empty">{tText(lang, 'noRootFile')}</div>
      )}
    </div>
  )

  const compileBtnClass = isBuilding
    ? 'dsh-lw-compile-main building'
    : buildFlash?.kind === 'success'
      ? 'dsh-lw-compile-main success'
      : buildFlash?.kind === 'error'
        ? 'dsh-lw-compile-main error'
        : 'dsh-lw-compile-main'

  const effectiveRecipeLabel = selectedRecipe
    || (state.config['latex.recipe.default'] === 'first' ? recipes[0]?.name : state.config['latex.recipe.default'])
    || 'latexmk'

  return (
    <div
      className="dsh-lw-root"
      data-conversation-composer-overlay={surface === 'tab' ? '' : undefined}
      data-dsh-latex-full={surface === 'tab' ? 'true' : undefined}
      data-dsh-latex-composer={surface === 'tab' ? (state.composerVisible ? 'visible' : 'hidden') : undefined}
    >
      {/* Unified Ultra-Compact Single-Row Bar (File Tabs + Root + Animated Compile + Views + Tools) */}
      <div className="dsh-lw-topbar">
        <button
          type="button"
          className={`dsh-lw-btn icon-only ${railOpen ? 'active' : ''}`}
          onClick={() => setRailOpen(v => !v)}
          title={isZh ? '展开/收起论文侧栏（目录树 / 大纲 / 配方 / 符号）' : 'Toggle Paper Sidebar'}
        >
          <PanelLeft size={14} />
        </button>

        {/* Scrollable Open File Tabs merged right into the top bar */}
        <div className="dsh-lw-inline-tabs">
          {state.openFiles.map(fp => {
            const buf = state.buffers[fp]
            const name = fp.split('/').pop() ?? fp
            const isRoot = snap?.rootFile === fp
            return (
              <div
                key={fp}
                className={`dsh-lw-filetab ${fp === activeFile ? 'active' : ''}`}
                onClick={() => { void store.openFile(fp) }}
                title={fp}
              >
                <FileText size={12} style={{ opacity: 0.65, flexShrink: 0 }} />
                <span>{name}{buf?.dirty ? ' •' : ''}</span>
                {isRoot ? <span className="dsh-lw-root-dot" title="Root .tex" /> : null}
                {state.openFiles.length > 1 ? (
                  <button
                    type="button"
                    className="dsh-lw-filetab-close"
                    onClick={ev => { ev.stopPropagation(); store.closeFile(fp) }}
                  >×</button>
                ) : null}
              </div>
            )
          })}
          {activeFile && activeBuf?.dirty ? (
            <button
              type="button"
              className="dsh-lw-btn icon-only"
              style={{ width: 24, height: 24 }}
              onClick={() => { void store.saveFile(activeFile, true) }}
              title={isZh ? '保存当前文件 (Cmd+S)' : 'Save (Cmd+S)'}
            >
              <Save size={12} />
            </button>
          ) : null}
        </div>

        <span className="dsh-lw-divider-v" />

        {/* Compact Root Project Selector (only if multiple roots or sidebar) */}
        {rootProjects.length > 1 ? (
          <select
            className="dsh-lw-select compact-root"
            value={snap?.rootFile ?? ''}
            onChange={ev => {
              const val = ev.target.value
              void store.setRootFile(val || null, Boolean(val))
            }}
            title={isZh ? '切换论文主文件' : 'Switch Root .tex'}
          >
            {rootProjects.map(proj => (
              <option key={proj.path} value={proj.path}>{proj.relativePath}</option>
            ))}
          </select>
        ) : null}

        {/* Animated Split Compile Button (morphs into spinner -> green ✓ 64ms -> idle) */}
        <div className="dsh-lw-compile-split" ref={buildMenuRef}>
          <button
            type="button"
            className={compileBtnClass}
            disabled={isBuilding || !snap?.rootFile}
            onClick={() => { void triggerBuild() }}
            title={`${isZh ? '编译' : 'Build'} (${effectiveRecipeLabel})`}
          >
            {isBuilding ? (
              <>
                <Loader2 size={12} className="dsh-lw-spin" />
                <span>{tText(lang, 'building')}</span>
              </>
            ) : buildFlash?.kind === 'success' ? (
              <>
                <Check size={12} className="dsh-lw-pop" />
                <span>{buildFlash.durationMs !== undefined ? `${buildFlash.durationMs}ms` : 'OK'}</span>
              </>
            ) : buildFlash?.kind === 'error' ? (
              <>
                <X size={12} className="dsh-lw-pop" />
                <span>{isZh ? '失败' : 'Fail'}</span>
              </>
            ) : (
              <>
                <Play size={11} fill="currentColor" />
                <span>{tText(lang, 'build')}</span>
              </>
            )}
          </button>

          {isBuilding ? (
            <button
              type="button"
              className="dsh-lw-compile-caret danger"
              onClick={() => { void store.stopBuild() }}
              title={tText(lang, 'stop')}
            >
              <Square size={10} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              className="dsh-lw-compile-caret"
              onClick={() => setBuildMenuOpen(v => !v)}
              title={isZh ? '选择配方与更多编译工具' : 'Build Recipe & Tools'}
            >
              <ChevronDown size={12} />
            </button>
          )}

          {buildMenuOpen ? (
            <div className="dsh-lw-popover-menu">
              <div className="dsh-lw-popover-section">{isZh ? '编译目标' : 'Build Target'}</div>
              <button type="button" className="dsh-lw-popover-item" onClick={() => { setBuildMenuOpen(false); void triggerBuild('both') }}>
                <Play size={12} /> <span>{tText(lang, 'buildBoth')}</span>
              </button>
              <button type="button" className="dsh-lw-popover-item" onClick={() => { setBuildMenuOpen(false); void triggerBuild('html') }}>
                <Play size={12} /> <span>{tText(lang, 'buildHtml')} ({state.config['html.recipe']})</span>
              </button>
              <div className="dsh-lw-popover-divider" />
              <div className="dsh-lw-popover-section">{isZh ? 'PDF 配方' : 'PDF Recipes'}</div>
              {recipes.map(r => (
                <button
                  key={r.name}
                  type="button"
                  className={`dsh-lw-popover-item ${selectedRecipe === r.name ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedRecipe(r.name)
                    setBuildMenuOpen(false)
                    void triggerBuild('pdf', r.name)
                  }}
                >
                  <Check size={12} style={{ opacity: selectedRecipe === r.name ? 1 : 0 }} />
                  <span>{r.name}</span>
                </button>
              ))}
              <div className="dsh-lw-popover-divider" />
              <div className="dsh-lw-popover-section">{isZh ? '快捷工具' : 'Quick Actions'}</div>
              {activeFile ? (
                <>
                  <button type="button" className="dsh-lw-popover-item" onClick={() => { setBuildMenuOpen(false); void store.formatFile(activeFile) }}>
                    <Wand2 size={12} /> <span>{tText(lang, 'format')}</span>
                  </button>
                  <button
                    type="button"
                    className="dsh-lw-popover-item"
                    onClick={() => {
                      setBuildMenuOpen(false)
                      const line = state.jumpTarget?.file === activeFile ? state.jumpTarget.line : 1
                      void store.synctexForward(activeFile, line, 0)
                    }}
                  >
                    <Crosshair size={12} /> <span>{tText(lang, 'synctex')}</span>
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className="dsh-lw-popover-item"
                onClick={() => {
                  setBuildMenuOpen(false)
                  if (snap?.rootLocked) void store.setRootFile(null, false)
                  else if (snap?.rootFile) void store.setRootFile(snap.rootFile, true)
                }}
              >
                {snap?.rootLocked ? <Unlock size={12} /> : <Lock size={12} />}
                <span>{snap?.rootLocked ? (isZh ? '取消锁定主文件' : 'Unlock Root') : (isZh ? '锁定当前主文件' : 'Lock Root')}</span>
              </button>
              <button type="button" className="dsh-lw-popover-item" onClick={() => { setBuildMenuOpen(false); void store.runClean() }}>
                <Trash2 size={12} /> <span>{tText(lang, 'clean')}</span>
              </button>
            </div>
          ) : null}
        </div>

        <span className="dsh-lw-divider-v" />

        {/* Three Independent View Toggles: [LaTeX] [HTML] [PDF] */}
        <div className="dsh-lw-pane-toggles" role="group" aria-label="Visible views">
          <button
            type="button"
            className={`dsh-lw-pane-toggle ${showLatex ? 'on' : ''}`}
            onClick={() => store.togglePane('latex')}
            title={isZh ? '启用/隐藏 LaTeX 源码视图' : 'Toggle LaTeX Editor'}
          >
            <span className="dsh-lw-pane-dot" />
            <span>LaTeX</span>
          </button>
          <button
            type="button"
            className={`dsh-lw-pane-toggle ${showHtml ? 'on' : ''}`}
            onClick={() => store.togglePane('html')}
            title={isZh ? '启用/隐藏 HTML 预览视图' : 'Toggle HTML Preview'}
          >
            <span className="dsh-lw-pane-dot" />
            <span>HTML</span>
          </button>
          <button
            type="button"
            className={`dsh-lw-pane-toggle ${showPdf ? 'on' : ''}`}
            onClick={() => store.togglePane('pdf')}
            title={isZh ? '启用/隐藏 PDF 预览视图' : 'Toggle PDF Preview'}
          >
            <span className="dsh-lw-pane-dot" />
            <span>PDF</span>
          </button>
        </div>

        {/* Right Icon Utilities */}
        <div className="dsh-lw-toolbar-group">
          <button
            type="button"
            className={`dsh-lw-btn icon-only ${historyOpen ? 'active' : ''}`}
            onClick={() => setHistoryOpen(true)}
            title={isZh ? 'LaTeX 版本历史与 Diff 对比' : 'LaTeX Version History & Diff'}
          >
            <History size={14} />
          </button>

          <button
            type="button"
            className={`dsh-lw-btn icon-only ${state.translationEnabled ? 'active' : ''}`}
            onClick={() => store.setTranslationEnabled(!state.translationEnabled)}
            title={isZh ? '开启/关闭 HTML 与 PDF 双语翻译' : 'Toggle Translation'}
          >
            <Languages size={14} />
          </button>

          <button
            type="button"
            className="dsh-lw-btn icon-only"
            onClick={cycleTheme}
            title={`${isZh ? '预览主题' : 'Preview Theme'}: ${state.previewTheme}`}
          >
            {state.previewTheme === 'dark' ? <Moon size={14} /> : state.previewTheme === 'sepia' ? <BookOpen size={14} /> : <Sun size={14} />}
          </button>

          {surface === 'sidebar' && onOpenFullTab ? (
            <button type="button" className="dsh-lw-btn icon-only" onClick={onOpenFullTab} title={tText(lang, 'openFullWorkbench')}>
              <Maximize2 size={13} />
            </button>
          ) : null}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="dsh-lw-main">
        {railOpen ? (
          <aside className="dsh-lw-rail">
            <div className="dsh-lw-rail-tabs">
              {(['files', 'outline', 'recipes', 'snippets', 'problems'] as const).map(tab => (
                <button
                  key={tab}
                  type="button"
                  className={railTab === tab ? 'active' : ''}
                  onClick={() => setRailTab(tab)}
                >
                  <span>
                    {tab === 'files' ? tText(lang, 'railFiles')
                      : tab === 'outline' ? tText(lang, 'railOutline')
                      : tab === 'recipes' ? tText(lang, 'railRecipes')
                      : tab === 'snippets' ? tText(lang, 'railSnippets')
                      : tText(lang, 'railProblems')}
                  </span>
                  {tab === 'problems' && errorCount + warnCount > 0 ? (
                    <span className="dsh-lw-rail-dot" />
                  ) : null}
                </button>
              ))}
            </div>

            {railTab === 'files' ? (
              <div className="dsh-lw-rail-subhead" title={snap?.paperDir}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>
                  {snap?.paperDirRelative || '.'}
                </span>
                <span className="dsh-lw-rail-count">{snap?.files.length ?? 0}</span>
              </div>
            ) : null}

            <div className="dsh-lw-rail-body">
              {railTab === 'files' ? (
                fileTree.length === 0 ? (
                  <div style={{ padding: 12, color: 'var(--lw-fg-tertiary)', fontSize: 12 }}>{tText(lang, 'noRootFile')}</div>
                ) : (
                  <ScopedDirectoryTree
                    nodes={fileTree}
                    activeFile={activeFile}
                    expandedDirs={expandedDirs}
                    onToggleDir={toggleDir}
                    onOpenFile={fp => { void store.openFile(fp) }}
                  />
                )
              ) : null}

              {railTab === 'outline' ? (
                (snap?.outline ?? []).length === 0 ? (
                  <div style={{ padding: 12, color: 'var(--lw-fg-tertiary)', fontSize: 12 }}>{tText(lang, 'noOutline')}</div>
                ) : (
                  <OutlineTree
                    nodes={snap?.outline ?? []}
                    depth={0}
                    onSelect={node => {
                      void store.openFile(node.file, node.line, 0)
                      setScrollHeading({ title: node.label, seq: Date.now() })
                      if (state.config['view.outline.sync.viewer']) {
                        void store.synctexForward(node.file, node.line, 0)
                      }
                    }}
                  />
                )
              ) : null}

              {railTab === 'recipes' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <button type="button" className="dsh-lw-list-item" onClick={() => { void triggerBuild('both') }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Play size={12} /> {tText(lang, 'buildBoth')}</span>
                  </button>
                  <button type="button" className="dsh-lw-list-item" onClick={() => { void triggerBuild('html') }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Play size={12} /> {tText(lang, 'buildHtml')} ({state.config['html.recipe']})</span>
                  </button>
                  <hr style={{ width: '100%', border: 'none', borderTop: '0.5px solid var(--lw-border)', margin: '6px 0' }} />
                  {recipes.map(r => (
                    <button key={r.name} type="button" className="dsh-lw-list-item" onClick={() => { void triggerBuild('pdf', r.name) }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Play size={12} /> {r.name}</span>
                    </button>
                  ))}
                  <hr style={{ width: '100%', border: 'none', borderTop: '0.5px solid var(--lw-border)', margin: '6px 0' }} />
                  <button type="button" className="dsh-lw-list-item" onClick={() => { void store.runClean() }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Trash2 size={13} /> {tText(lang, 'clean')}</span>
                  </button>
                  <button type="button" className="dsh-lw-list-item" onClick={() => { setDrawerOpen(true); setDrawerTab('tools'); void store.runWordCount() }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Calculator size={13} /> {tText(lang, 'wordcount')}</span>
                  </button>
                  <button type="button" className="dsh-lw-list-item" onClick={() => { setDrawerOpen(true); setDrawerTab('tools'); void store.runCheckCites() }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><BookOpen size={13} /> {tText(lang, 'checkcites')}</span>
                  </button>
                </div>
              ) : null}

              {railTab === 'snippets' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--lw-fg-tertiary)', padding: '2px 6px' }}>Snippets</div>
                  {state.completions.snippets.slice(0, 18).map(s => (
                    <button
                      key={s.label + s.detail}
                      type="button"
                      className="dsh-lw-list-item"
                      onClick={() => setInsertSnippet({ text: s.insertText, seq: Date.now() })}
                      title={s.insertText}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.detail || s.label}</span>
                      <span className="dsh-lw-badge">{s.label}</span>
                    </button>
                  ))}
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--lw-fg-tertiary)', padding: '8px 6px 2px' }}>Math Symbols</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
                    {state.completions.symbols.slice(0, 64).map(sym => (
                      <button
                        key={sym.label}
                        type="button"
                        className="dsh-lw-btn subtle"
                        style={{ padding: 0 }}
                        title={`${sym.insertText} (${sym.documentation ?? ''})`}
                        onClick={() => setInsertSnippet({ text: sym.insertText, seq: Date.now() })}
                      >
                        {sym.detail || sym.insertText}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {railTab === 'problems' ? (
                allDiags.length === 0 ? (
                  <div style={{ padding: 12, color: 'var(--lw-fg-tertiary)', fontSize: 12 }}>{tText(lang, 'noDiagnostics')}</div>
                ) : (
                  allDiags.map(d => (
                    <button
                      key={d.id}
                      type="button"
                      className="dsh-lw-list-item"
                      style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 3 }}
                      onClick={() => { void store.openFile(d.file, d.line, d.column ?? 0) }}
                    >
                      <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <span className={`dsh-lw-badge ${d.severity === 'error' ? 'error' : 'warn'}`}>{d.source}</span>
                        <span style={{ fontSize: 11, color: 'var(--lw-fg-tertiary)' }}>{d.file.split('/').pop()}:{d.line}</span>
                      </span>
                      <span style={{ fontSize: 11.5, color: 'var(--lw-fg-secondary)' }}>{d.message}</span>
                    </button>
                  ))
                )
              ) : null}
            </div>
          </aside>
        ) : null}

        {/* Center/Right Multi-Pane Viewports + Slim Bottom Drawer */}
        <div className="dsh-lw-workspace-area">
          <div
            ref={panesRef}
            className="dsh-lw-panes"
            data-resizing={resizingIdx !== null ? 'true' : undefined}
          >
            {activePanes.map((paneKey, idx) => {
              const weight = state.paneWeights[paneKey]
              const nextKey = activePanes[idx + 1]
              return (
                <Fragment key={paneKey}>
                  <div
                    className="dsh-lw-pane"
                    style={{ flex: `${weight} 1 0%` }}
                  >
                    {paneKey === 'latex' ? renderLatexPane() : null}
                    {paneKey === 'html' ? (
                      <HtmlPreviewPane
                        workspace={workspace}
                        htmlPath={snap?.build.htmlPath}
                        htmlExists={Boolean(snap?.build.htmlExists)}
                        htmlRev={state.htmlRev}
                        theme={state.previewTheme}
                        translationEnabled={state.translationEnabled}
                        outline={snap?.outline ?? []}
                        scrollHeading={scrollHeading}
                        lang={lang}
                        onBuildHtml={() => { void triggerBuild('html') }}
                        onJumpToSource={(file, line) => { void store.openFile(file, line, 0) }}
                        onQuote={handleQuote}
                      />
                    ) : null}
                    {paneKey === 'pdf' ? (
                      <PdfPreviewPane
                        workspace={workspace}
                        pdfPath={snap?.build.pdfPath}
                        pdfExists={Boolean(snap?.build.pdfExists)}
                        pdfRev={state.pdfRev}
                        theme={state.previewTheme}
                        translationEnabled={state.translationEnabled}
                        synctexKeybinding={state.config['view.pdf.synctex.keybinding']}
                        syncForward={state.syncForward}
                        lang={lang}
                        onBuildPdf={() => { void triggerBuild('pdf') }}
                        onReverseSync={handleReverseSync}
                        onQuote={handleQuote}
                      />
                    ) : null}
                  </div>
                  {nextKey ? (
                    <div
                      className={`dsh-lw-resizer ${resizingIdx === idx ? 'dragging' : ''}`}
                      onMouseDown={ev => startPaneResize(ev, paneKey, nextKey, idx, activePanes)}
                      onDoubleClick={() => store.resetPaneWeights()}
                      title={isZh ? '拖拽调整视图宽度（双击均分）' : 'Drag to resize panes (double-click to reset)'}
                    />
                  ) : null}
                </Fragment>
              )
            })}
          </div>

          {/* Slim Collapsible Bottom Status & Diagnostics Drawer */}
          <div className="dsh-lw-drawer">
            <div className="dsh-lw-drawer-bar" onClick={() => setDrawerOpen(v => !v)}>
              {drawerOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              <button
                type="button"
                className={`dsh-lw-btn ${drawerOpen && drawerTab === 'diagnostics' ? 'active' : ''}`}
                style={{ height: 20, padding: '0 6px', fontSize: 11.5 }}
                onClick={ev => { ev.stopPropagation(); setDrawerOpen(true); setDrawerTab('diagnostics') }}
              >
                <AlertCircle size={11} />
                <span>{tText(lang, 'drawerDiagnostics')}</span>
                {errorCount > 0 ? <span className="dsh-lw-badge error">{errorCount}</span> : null}
                {warnCount > 0 ? <span className="dsh-lw-badge warn">{warnCount}</span> : null}
              </button>
              <button
                type="button"
                className={`dsh-lw-btn ${drawerOpen && drawerTab === 'log' ? 'active' : ''}`}
                style={{ height: 20, padding: '0 6px', fontSize: 11.5 }}
                onClick={ev => { ev.stopPropagation(); setDrawerOpen(true); setDrawerTab('log') }}
              >
                {tText(lang, 'drawerLog')}
              </button>
              <button
                type="button"
                className={`dsh-lw-btn ${drawerOpen && drawerTab === 'tools' ? 'active' : ''}`}
                style={{ height: 20, padding: '0 6px', fontSize: 11.5 }}
                onClick={ev => { ev.stopPropagation(); setDrawerOpen(true); setDrawerTab('tools') }}
              >
                {tText(lang, 'drawerTools')}
              </button>
              <div className="dsh-lw-spacer" />
              <button
                type="button"
                className={`dsh-lw-badge ${snap?.build.lastStatus === 'success' ? 'ok' : snap?.build.lastStatus === 'error' ? 'error' : ''}`}
                style={{ border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}
                onClick={ev => { ev.stopPropagation(); setDrawerOpen(true); setDrawerTab('log') }}
                title={isZh ? '点击查看编译日志' : 'Click to inspect compiler log'}
              >
                {snap?.build.lastStatus === 'building'
                  ? tText(lang, 'building')
                  : snap?.build.lastStatus === 'success'
                    ? `OK · ${snap.build.lastDurationMs ?? 0}ms`
                    : snap?.build.lastStatus === 'error'
                      ? 'Failed'
                      : 'Ready'}
              </button>
            </div>

            {drawerOpen ? (
              <div className="dsh-lw-drawer-content">
                {drawerTab === 'log' ? (
                  <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                    {state.logs.length > 0 ? state.logs.join('\n') : '(No compiler output yet)'}
                  </pre>
                ) : null}

                {drawerTab === 'diagnostics' ? (
                  allDiags.length === 0 ? (
                    <div style={{ color: 'var(--lw-fg-tertiary)' }}>{tText(lang, 'noDiagnostics')}</div>
                  ) : (
                    allDiags.map(d => (
                      <div
                        key={d.id}
                        style={{ padding: '3px 0', cursor: 'pointer', display: 'flex', gap: 8, alignItems: 'center' }}
                        onClick={() => { void store.openFile(d.file, d.line, d.column ?? 0) }}
                      >
                        <span className={`dsh-lw-badge ${d.severity === 'error' ? 'error' : 'warn'}`}>{d.severity}</span>
                        <span style={{ color: 'var(--lw-fg-tertiary)' }}>[{d.source}] {d.file.split('/').pop()}:{d.line}</span>
                        <span>{d.message}</span>
                      </div>
                    ))
                  )
                ) : null}

                {drawerTab === 'tools' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div className="dsh-lw-toolbar-group">
                      <button type="button" className="dsh-lw-btn subtle" onClick={() => { void store.runWordCount() }}><Calculator size={12} /> {tText(lang, 'wordcount')}</button>
                      <button type="button" className="dsh-lw-btn subtle" onClick={() => { void store.runCheckCites() }}><BookOpen size={12} /> {tText(lang, 'checkcites')}</button>
                      <button type="button" className="dsh-lw-btn subtle" onClick={() => { void store.runClean() }}><Trash2 size={12} /> {tText(lang, 'clean')}</button>
                    </div>
                    {state.wordcount ? (
                      <div>
                        <strong>TeXcount:</strong> Words {state.wordcount.words} · Headers {state.wordcount.headers} · Captions {state.wordcount.captions} · Inline Math {state.wordcount.mathInline} · Display Math {state.wordcount.mathDisplay}
                      </div>
                    ) : null}
                    {state.checkcites ? (
                      <div>
                        <strong>CheckCites:</strong> Unused ({state.checkcites.unused.length}): {state.checkcites.unused.join(', ') || 'none'} | Undefined ({state.checkcites.undefinedCites.length}): {state.checkcites.undefinedCites.join(', ') || 'none'}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Floating Non-Shifting Micro Toast (only for quote/copy hints) */}
      {state.toast ? (
        <div className="dsh-lw-floating-toast">{state.toast}</div>
      ) : null}

      {/* Floating AI Progress Orb (toggles DSH composer overlay & shows live AI running state) */}
      {surface === 'tab' ? (
        <button
          type="button"
          className={`dsh-lw-ai-orb ${aiStatus?.running ? 'running' : ''} ${state.composerVisible ? 'open' : ''}`}
          onClick={() => store.toggleComposerVisible()}
          title={aiStatus?.running
            ? (isZh ? `AI 正在工作中 (${formatElapsed(aiStatus.elapsedSec)}) — 点击展开/收起对话输入框` : `AI working (${formatElapsed(aiStatus.elapsedSec)})`)
            : (isZh ? (state.composerVisible ? '收起对话输入框' : '展开 DSH 对话输入框') : 'Toggle DSH Chat Composer')}
        >
          <span className="dsh-lw-ai-orb-ring" />
          <span className="dsh-lw-ai-orb-core">
            {aiStatus?.running ? (
              <Sparkles size={15} className="dsh-lw-orb-sparkle" />
            ) : state.composerVisible ? (
              <X size={15} />
            ) : (
              <MessageSquare size={15} />
            )}
          </span>
          {aiStatus?.running ? (
            <span className="dsh-lw-ai-orb-label">
              {isZh ? 'AI' : 'AI'} · {formatElapsed(aiStatus.elapsedSec)}
            </span>
          ) : null}
          {!aiStatus?.running && aiStatus?.justFinished && !state.composerVisible ? (
            <span className="dsh-lw-ai-orb-done" />
          ) : null}
        </button>
      ) : null}

      {/* Standalone LaTeX History & Diff Modal */}
      {historyOpen ? (
        <HistoryDiffModal
          workspace={workspace}
          activeFile={activeFile}
          lang={lang}
          onClose={() => setHistoryOpen(false)}
          onRestored={restoredFile => {
            void store.reloadFileFromDisk(restoredFile)
          }}
        />
      ) : null}
    </div>
  )
}

/**
 * Arrowless Minimalist Paper Directory Tree:
 * Uses ONLY clean Folder / FolderOpen icons (no chevron clutter) with crisp indentation and unclipped badges.
 */
function ScopedDirectoryTree({
  nodes,
  activeFile,
  expandedDirs,
  onToggleDir,
  onOpenFile,
  depth = 0,
}: {
  nodes: DirTreeNode[]
  activeFile: string | null
  expandedDirs: Record<string, boolean>
  onToggleDir: (dirPath: string) => void
  onOpenFile: (filePath: string) => void
  depth?: number
}) {
  return (
    <div className="dsh-lw-tree">
      {nodes.map(node => {
        if (node.type === 'dir') {
          const isOpen = expandedDirs[node.path] ?? false
          return (
            <div key={node.path}>
              <button
                type="button"
                className={`dsh-lw-tree-row dir ${isOpen ? 'open' : ''}`}
                style={{ paddingLeft: 10 + depth * 14 }}
                onClick={() => onToggleDir(node.path)}
              >
                {isOpen
                  ? <FolderOpen size={14} className="dsh-lw-tree-icon folder-open" />
                  : <Folder size={14} className="dsh-lw-tree-icon folder" />}
                <span className="dsh-lw-tree-name">{node.name}</span>
              </button>
              {isOpen ? (
                <div className="dsh-lw-tree-children">
                  <ScopedDirectoryTree
                    nodes={node.children}
                    activeFile={activeFile}
                    expandedDirs={expandedDirs}
                    onToggleDir={onToggleDir}
                    onOpenFile={onOpenFile}
                    depth={depth + 1}
                  />
                </div>
              ) : null}
            </div>
          )
        }

        const f = node.file!
        const isActive = activeFile === f.path
        return (
          <button
            key={f.path}
            type="button"
            className={`dsh-lw-tree-row file ${isActive ? 'active' : ''}`}
            style={{ paddingLeft: 10 + depth * 14 }}
            onClick={() => onOpenFile(f.path)}
            title={f.relativePath}
          >
            {f.ext === '.bib'
              ? <BookOpen size={13} className="dsh-lw-tree-icon bib" />
              : f.ext === '.tex'
                ? <FileCode2 size={13} className="dsh-lw-tree-icon tex" />
                : <FileText size={13} className="dsh-lw-tree-icon" />}
            <span className="dsh-lw-tree-name">{f.name}</span>
            {f.isCurrentRoot ? <span className="dsh-lw-badge root">Root</span> : null}
            {f.errorCount > 0 ? <span className="dsh-lw-badge error">{f.errorCount}</span> : null}
          </button>
        )
      })}
    </div>
  )
}

function OutlineTree({
  nodes,
  depth,
  onSelect,
}: {
  nodes: OutlineNode[]
  depth: number
  onSelect: (node: OutlineNode) => void
}) {
  return (
    <>
      {nodes.map(node => (
        <div key={node.id}>
          <button
            type="button"
            className="dsh-lw-list-item"
            style={{ paddingLeft: 8 + depth * 12 }}
            onClick={() => onSelect(node)}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{node.label}</span>
            <span style={{ fontSize: 10.5, color: 'var(--lw-fg-tertiary)', flexShrink: 0 }}>L{node.line}</span>
          </button>
          {node.children.length > 0 ? (
            <OutlineTree nodes={node.children} depth={depth + 1} onSelect={onSelect} />
          ) : null}
        </div>
      ))}
    </>
  )
}

function noopSubscribe(): () => void {
  return () => {}
}
function getNullState() {
  return null
}
