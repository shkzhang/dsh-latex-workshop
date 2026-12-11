/**
 * Redesigned DSH-Native Dual-Surface LaTeX Workbench:
 * - Clean single-row toolbar with Lucide icons
 * - Three independent pane toggles: [LaTeX] [HTML] [PDF]
 * - Paper-directory scoped Root Project selector (only real \documentclass roots)
 * - DSH-Files-consistent collapsible Directory Tree (strictly inside paperDir)
 * - Collapsible bottom chat composer toggle (hidden by default for full canvas height)
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  AlertCircle,
  BookOpen,
  Calculator,
  ChevronDown,
  ChevronRight,
  Columns2,
  Crosshair,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  Languages,
  Lock,
  Maximize2,
  MessageSquare,
  Moon,
  PanelLeft,
  Play,
  Save,
  Square,
  Sun,
  Trash2,
  Unlock,
  Wand2,
} from 'lucide-react'
import type { OutlineNode, PreviewTheme, ProjectFileEntry } from '../../shared/types.js'
import { getWorkspaceStore, type PaneKey } from '../api.js'
import { LatexCodeEditor } from '../editor/LatexCodeEditor.js'
import { tText, type PluginLang } from '../i18n.js'
import { HtmlPreviewPane } from '../preview/HtmlPreviewPane.js'
import { PdfPreviewPane } from '../preview/PdfPreviewPane.js'

export interface LatexWorkbenchProps {
  workspace: string | undefined
  surface: 'sidebar' | 'tab'
  lang: PluginLang
  initialFile?: string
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

export function LatexWorkbench({
  workspace,
  surface,
  lang,
  initialFile,
  onOpenExternalFile,
  onOpenFullTab,
}: LatexWorkbenchProps) {
  // Default rail closed so DSH's right-sidebar 「文件」 stays the primary explorer
  const [railOpen, setRailOpen] = useState(false)
  const [railTab, setRailTab] = useState<RailTab>('files')
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({})
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('diagnostics')
  const [selectedRecipe, setSelectedRecipe] = useState<string>('')
  const [insertSnippet, setInsertSnippet] = useState<{ text: string; seq: number } | null>(null)
  const [scrollHeading, setScrollHeading] = useState<{ title: string; seq: number } | null>(null)
  const [resizingIdx, setResizingIdx] = useState<number | null>(null)
  const panesRef = useRef<HTMLDivElement | null>(null)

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

  const renderLatexPane = () => (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0 }}>
      <div className="dsh-lw-filetabs">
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
              <FileText size={13} style={{ opacity: 0.65 }} />
              <span>{name}{buf?.dirty ? ' •' : ''}</span>
              {isRoot ? <span className="dsh-lw-badge root">Root</span> : null}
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
        <div className="dsh-lw-spacer" />
        {activeFile && activeBuf ? (
          <div className="dsh-lw-toolbar-group">
            <button
              type="button"
              className="dsh-lw-btn"
              disabled={!activeBuf.dirty}
              onClick={() => { void store.saveFile(activeFile, true) }}
              title={tText(lang, 'save')}
            >
              <Save size={13} />
              <span>{activeBuf.dirty ? tText(lang, 'save') : tText(lang, 'saved')}</span>
            </button>
            <button
              type="button"
              className="dsh-lw-btn icon-only"
              onClick={() => { void store.formatFile(activeFile) }}
              title={tText(lang, 'format')}
            >
              <Wand2 size={13} />
            </button>
            <button
              type="button"
              className="dsh-lw-btn icon-only"
              onClick={() => {
                const line = state.jumpTarget?.file === activeFile ? state.jumpTarget.line : 1
                void store.synctexForward(activeFile, line, 0)
              }}
              title={tText(lang, 'synctex')}
            >
              <Crosshair size={13} />
            </button>
          </div>
        ) : null}
      </div>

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
        />
      ) : (
        <div className="dsh-lw-empty">{tText(lang, 'noRootFile')}</div>
      )}
    </div>
  )

  return (
    <div
      className="dsh-lw-root"
      data-dsh-latex-full={surface === 'tab' ? 'true' : undefined}
      data-dsh-latex-composer={surface === 'tab' ? (state.composerVisible ? 'visible' : 'hidden') : undefined}
    >
      {/* Sleek Single-Row Toolbar */}
      <div className="dsh-lw-toolbar">
        <button
          type="button"
          className={`dsh-lw-btn icon-only ${railOpen ? 'active' : ''}`}
          onClick={() => setRailOpen(v => !v)}
          title={lang === 'zh' ? '展开/收起论文侧栏（目录树 / 大纲 / 配方 / 符号）' : 'Toggle Paper Sidebar'}
        >
          <PanelLeft size={15} />
        </button>

        {/* Clean Root Project Selector — ONLY shows real \documentclass projects! */}
        <select
          className="dsh-lw-select"
          value={snap?.rootFile ?? ''}
          onChange={ev => {
            const val = ev.target.value
            void store.setRootFile(val || null, Boolean(val))
          }}
          title={lang === 'zh' ? '选择论文主文件（仅列出含 \\documentclass 的入口文件）' : 'Select Paper Root File'}
        >
          {rootProjects.length === 0 ? (
            <option value="">{lang === 'zh' ? '未检测到论文主文件' : 'No Root .tex'}</option>
          ) : (
            rootProjects.map(proj => (
              <option key={proj.path} value={proj.path}>
                {proj.relativePath}
              </option>
            ))
          )}
        </select>

        <button
          type="button"
          className={`dsh-lw-btn icon-only ${snap?.rootLocked ? 'active' : ''}`}
          onClick={() => {
            if (snap?.rootLocked) void store.setRootFile(null, false)
            else if (snap?.rootFile) void store.setRootFile(snap.rootFile, true)
          }}
          title={snap?.rootLocked ? tText(lang, 'lockRoot') : tText(lang, 'autoRoot')}
        >
          {snap?.rootLocked ? <Lock size={13} /> : <Unlock size={13} />}
        </button>

        <span className="dsh-lw-divider-v" />

        {/* Compile Group */}
        <div className="dsh-lw-toolbar-group">
          {surface === 'tab' && recipes.length > 0 ? (
            <select
              className="dsh-lw-select"
              style={{ maxWidth: 160 }}
              value={selectedRecipe}
              onChange={ev => setSelectedRecipe(ev.target.value)}
              title={lang === 'zh' ? '选择编译配方' : 'Build Recipe'}
            >
              <option value="">
                {state.config['latex.recipe.default'] === 'first' ? recipes[0]?.name : state.config['latex.recipe.default']}
              </option>
              {recipes.map(r => <option key={r.name} value={r.name}>{r.name}</option>)}
            </select>
          ) : null}

          <button
            type="button"
            className="dsh-lw-btn primary"
            disabled={isBuilding || !snap?.rootFile}
            onClick={() => { void triggerBuild() }}
          >
            <Play size={12} fill="currentColor" />
            <span>{isBuilding ? tText(lang, 'building') : tText(lang, 'build')}</span>
          </button>

          {isBuilding ? (
            <button type="button" className="dsh-lw-btn danger icon-only" onClick={() => { void store.stopBuild() }} title={tText(lang, 'stop')}>
              <Square size={12} fill="currentColor" />
            </button>
          ) : null}
        </div>

        <span className="dsh-lw-divider-v" />

        {/* Three Independent View Toggles: [LaTeX] [HTML] [PDF] */}
        <div className="dsh-lw-pane-toggles" role="group" aria-label="Visible views">
          <button
            type="button"
            className={`dsh-lw-pane-toggle ${showLatex ? 'on' : ''}`}
            onClick={() => store.togglePane('latex')}
            title={lang === 'zh' ? '启用/隐藏 LaTeX 源码视图' : 'Toggle LaTeX Editor'}
          >
            <span className="dsh-lw-pane-dot" />
            <span>LaTeX</span>
          </button>
          <button
            type="button"
            className={`dsh-lw-pane-toggle ${showHtml ? 'on' : ''}`}
            onClick={() => store.togglePane('html')}
            title={lang === 'zh' ? '启用/隐藏 HTML 预览视图' : 'Toggle HTML Preview'}
          >
            <span className="dsh-lw-pane-dot" />
            <span>HTML</span>
          </button>
          <button
            type="button"
            className={`dsh-lw-pane-toggle ${showPdf ? 'on' : ''}`}
            onClick={() => store.togglePane('pdf')}
            title={lang === 'zh' ? '启用/隐藏 PDF 预览视图' : 'Toggle PDF Preview'}
          >
            <span className="dsh-lw-pane-dot" />
            <span>PDF</span>
          </button>
        </div>

        <div className="dsh-lw-spacer" />

        {/* Right Utility Controls */}
        <div className="dsh-lw-toolbar-group">
          <button
            type="button"
            className={`dsh-lw-btn ${state.translationEnabled ? 'active' : ''}`}
            onClick={() => store.setTranslationEnabled(!state.translationEnabled)}
            title={lang === 'zh' ? '开启/关闭 HTML 与 PDF 双语翻译' : 'Toggle Translation'}
          >
            <Languages size={14} />
            <span>{tText(lang, 'translate')}</span>
          </button>

          <button
            type="button"
            className="dsh-lw-btn icon-only"
            onClick={cycleTheme}
            title={`${lang === 'zh' ? '预览主题' : 'Preview Theme'}: ${state.previewTheme}`}
          >
            {state.previewTheme === 'dark' ? <Moon size={14} /> : state.previewTheme === 'sepia' ? <BookOpen size={14} /> : <Sun size={14} />}
          </button>

          {surface === 'tab' ? (
            <button
              type="button"
              className={`dsh-lw-btn ${state.composerVisible ? 'active' : ''}`}
              onClick={() => store.toggleComposerVisible()}
              title={lang === 'zh' ? '折叠/展开底部对话输入框' : 'Toggle Chat Input'}
            >
              <MessageSquare size={13} />
              <span>{state.composerVisible ? (lang === 'zh' ? '收起输入' : 'Hide Chat') : (lang === 'zh' ? '对话输入' : 'Chat')}</span>
            </button>
          ) : null}

          {surface === 'sidebar' && onOpenFullTab ? (
            <button type="button" className="dsh-lw-btn icon-only" onClick={onOpenFullTab} title={tText(lang, 'openFullWorkbench')}>
              <Maximize2 size={14} />
            </button>
          ) : null}
        </div>
      </div>

      {state.toast ? (
        <div style={{ padding: '5px 12px', fontSize: 12, background: 'var(--lw-accent-soft)', color: 'var(--lw-accent)', borderBottom: '0.5px solid var(--lw-border)' }}>
          {state.toast}
        </div>
      ) : null}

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
                  {tab === 'files' ? tText(lang, 'railFiles')
                    : tab === 'outline' ? tText(lang, 'railOutline')
                    : tab === 'recipes' ? tText(lang, 'railRecipes')
                    : tab === 'snippets' ? tText(lang, 'railSnippets')
                    : `${tText(lang, 'railProblems')}${errorCount + warnCount > 0 ? `(${errorCount + warnCount})` : ''}`}
                </button>
              ))}
            </div>

            {railTab === 'files' ? (
              <div className="dsh-lw-rail-subhead" title={snap?.paperDir}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>
                  {snap?.paperDirRelative || '.'}
                </span>
                <span style={{ fontSize: 10.5, opacity: 0.7 }}>{snap?.files.length ?? 0}</span>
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
                  <button type="button" className="dsh-lw-list-item" onClick={() => { void store.build('both') }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Play size={12} /> {tText(lang, 'buildBoth')}</span>
                  </button>
                  <button type="button" className="dsh-lw-list-item" onClick={() => { void store.build('html') }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Play size={12} /> {tText(lang, 'buildHtml')} ({state.config['html.recipe']})</span>
                  </button>
                  <hr style={{ width: '100%', border: 'none', borderTop: '0.5px solid var(--lw-border)', margin: '6px 0' }} />
                  {recipes.map(r => (
                    <button key={r.name} type="button" className="dsh-lw-list-item" onClick={() => { void store.build('pdf', r.name) }}>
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

        {/* Center/Right Multi-Pane Viewports + Bottom Drawer */}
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
                      />
                    ) : null}
                  </div>
                  {nextKey ? (
                    <div
                      className={`dsh-lw-resizer ${resizingIdx === idx ? 'dragging' : ''}`}
                      onMouseDown={ev => startPaneResize(ev, paneKey, nextKey, idx, activePanes)}
                      onDoubleClick={() => store.resetPaneWeights()}
                      title={lang === 'zh' ? '拖拽调整视图宽度（双击均分）' : 'Drag to resize panes (double-click to reset)'}
                    />
                  ) : null}
                </Fragment>
              )
            })}
          </div>

          {/* Collapsible Bottom Status & Diagnostics Drawer */}
          <div className="dsh-lw-drawer">
            <div className="dsh-lw-drawer-bar" onClick={() => setDrawerOpen(v => !v)}>
              {drawerOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <button
                type="button"
                className={`dsh-lw-btn ${drawerOpen && drawerTab === 'diagnostics' ? 'active' : ''}`}
                style={{ height: 22, padding: '0 7px' }}
                onClick={ev => { ev.stopPropagation(); setDrawerOpen(true); setDrawerTab('diagnostics') }}
              >
                <AlertCircle size={12} />
                <span>{tText(lang, 'drawerDiagnostics')}</span>
                {errorCount > 0 ? <span className="dsh-lw-badge error">{errorCount}</span> : null}
                {warnCount > 0 ? <span className="dsh-lw-badge warn">{warnCount}</span> : null}
              </button>
              <button
                type="button"
                className={`dsh-lw-btn ${drawerOpen && drawerTab === 'log' ? 'active' : ''}`}
                style={{ height: 22, padding: '0 7px' }}
                onClick={ev => { ev.stopPropagation(); setDrawerOpen(true); setDrawerTab('log') }}
              >
                {tText(lang, 'drawerLog')}
              </button>
              <button
                type="button"
                className={`dsh-lw-btn ${drawerOpen && drawerTab === 'tools' ? 'active' : ''}`}
                style={{ height: 22, padding: '0 7px' }}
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
                title={lang === 'zh' ? '点击查看编译日志' : 'Click to inspect compiler log'}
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
    </div>
  )
}

function ScopedDirectoryTree({
  nodes,
  activeFile,
  expandedDirs,
  onToggleDir,
  onOpenFile,
}: {
  nodes: DirTreeNode[]
  activeFile: string | null
  expandedDirs: Record<string, boolean>
  onToggleDir: (dirPath: string) => void
  onOpenFile: (filePath: string) => void
}) {
  return (
    <ul className="dsh-lw-tree-level">
      {nodes.map(node => {
        if (node.type === 'dir') {
          const isOpen = expandedDirs[node.path] !== false // expand top-level folders by default
          return (
            <li key={node.path}>
              <button
                type="button"
                className="dsh-lw-tree-row"
                aria-expanded={isOpen}
                onClick={() => onToggleDir(node.path)}
              >
                <span className="dsh-lw-tree-icon">
                  {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </span>
                <span className="dsh-lw-tree-icon">
                  {isOpen ? <FolderOpen size={14} /> : <Folder size={14} />}
                </span>
                <span className="dsh-lw-tree-name">{node.name}</span>
              </button>
              {isOpen && node.children.length > 0 ? (
                <ScopedDirectoryTree
                  nodes={node.children}
                  activeFile={activeFile}
                  expandedDirs={expandedDirs}
                  onToggleDir={onToggleDir}
                  onOpenFile={onOpenFile}
                />
              ) : null}
            </li>
          )
        }

        const f = node.file!
        const isActive = f.path === activeFile
        return (
          <li key={f.path}>
            <button
              type="button"
              className={`dsh-lw-tree-row ${isActive ? 'active' : ''}`}
              onClick={() => onOpenFile(f.path)}
              title={f.relativePath}
            >
              <span className="dsh-lw-tree-icon" style={{ marginLeft: 13 }}>
                {f.ext === '.bib' ? <BookOpen size={14} /> : <FileCode2 size={14} />}
              </span>
              <span className="dsh-lw-tree-name">{f.name}</span>
              {f.isCurrentRoot ? <span className="dsh-lw-badge root">Root</span> : null}
              {f.errorCount > 0 ? <span className="dsh-lw-badge error">{f.errorCount}</span> : null}
            </button>
          </li>
        )
      })}
    </ul>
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
            title={`${node.file.split('/').pop()}:${node.line}`}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {node.label}
            </span>
            <span style={{ fontSize: 10.5, color: 'var(--lw-fg-tertiary)' }}>:{node.line}</span>
          </button>
          {node.children.length > 0 ? (
            <OutlineTree nodes={node.children} depth={depth + 1} onSelect={onSelect} />
          ) : null}
        </div>
      ))}
    </>
  )
}

function noopSubscribe(): () => void { return () => {} }
function getNullState() { return null }
