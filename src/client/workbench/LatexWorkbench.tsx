/**
 * Adaptive Dual-Surface LaTeX Workbench:
 * - surface="tab": Full-canvas Conversation View tab (with collapsible left rail, multi-file tabs,
 *   flexible 1/2/3-pane views across LaTeX/HTML/PDF, and bottom diagnostics/log/tools drawer)
 * - surface="sidebar": Compact right-sidebar panel docked beside DSH chat, sharing live state
 *   with every opened .tex tab and the full-canvas Conversation tab
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { OutlineNode, PreviewTheme, ViewMode } from '../../shared/types.js'
import { getWorkspaceStore } from '../api.js'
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

export function LatexWorkbench({
  workspace,
  surface,
  lang,
  initialFile,
  onOpenExternalFile,
  onOpenFullTab,
}: LatexWorkbenchProps) {
  const [railOpen, setRailOpen] = useState(surface === 'tab')
  const [railTab, setRailTab] = useState<RailTab>('files')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('diagnostics')
  const [selectedRecipe, setSelectedRecipe] = useState<string>('')
  const [insertSnippet, setInsertSnippet] = useState<{ text: string; seq: number } | null>(null)
  const [scrollHeading, setScrollHeading] = useState<{ title: string; seq: number } | null>(null)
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

  const handleReverseSync = useCallback((file: string, line: number, column: number) => {
    if (!store) return
    void store.openFile(file, line, column)
    if (surface === 'sidebar' && onOpenExternalFile && state?.config['dsh.sidebar.openMode'] === 'native-tabs') {
      onOpenExternalFile(file, line)
    }
  }, [store, surface, onOpenExternalFile, state?.config])

  const startResize = (ev: React.MouseEvent): void => {
    if (!store || !panesRef.current) return
    ev.preventDefault()
    const rect = panesRef.current.getBoundingClientRect()
    const onMove = (moveEv: MouseEvent): void => {
      const ratio = (moveEv.clientX - rect.left) / Math.max(1, rect.width)
      store.setSplitRatio(ratio)
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  if (!workspace || !store || !state) {
    return (
      <div className="dsh-lw-root" data-dsh-latex-full={surface === 'tab' ? 'true' : undefined}>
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
  const rootCandidates = (snap?.files ?? []).filter(f => f.isRootCandidate || f.ext === '.tex')

  const viewOptions: Array<{ id: ViewMode; label: string }> = surface === 'tab'
    ? [
        { id: 'latex', label: tText(lang, 'viewLatex') },
        { id: 'html', label: tText(lang, 'viewHtml') },
        { id: 'pdf', label: tText(lang, 'viewPdf') },
        { id: 'latex-pdf', label: tText(lang, 'viewLatexPdf') },
        { id: 'latex-html', label: tText(lang, 'viewLatexHtml') },
        { id: 'html-pdf', label: tText(lang, 'viewHtmlPdf') },
        { id: 'triple', label: tText(lang, 'viewTriple') },
      ]
    : [
        { id: 'latex', label: tText(lang, 'viewLatex') },
        { id: 'html', label: tText(lang, 'viewHtml') },
        { id: 'pdf', label: tText(lang, 'viewPdf') },
        { id: 'latex-pdf', label: tText(lang, 'viewLatexPdf') },
        { id: 'html-pdf', label: tText(lang, 'viewHtmlPdf') },
      ]

  const cycleTheme = (): void => {
    const order: PreviewTheme[] = ['normal', 'dark', 'sepia']
    const next = order[(order.indexOf(state.previewTheme) + 1) % order.length]!
    store.setPreviewTheme(next)
  }

  const showLatex = state.viewMode === 'latex' || state.viewMode === 'latex-pdf' || state.viewMode === 'latex-html' || state.viewMode === 'triple'
  const showHtml = state.viewMode === 'html' || state.viewMode === 'latex-html' || state.viewMode === 'html-pdf' || state.viewMode === 'triple'
  const showPdf = state.viewMode === 'pdf' || state.viewMode === 'latex-pdf' || state.viewMode === 'html-pdf' || state.viewMode === 'triple'
  const paneCount = Number(showLatex) + Number(showHtml) + Number(showPdf)

  const renderLatexPane = () => (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0 }}>
      {/* Multi-file tab bar */}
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
          <div className="dsh-lw-toolbar-group" style={{ paddingBottom: 3 }}>
            <button
              type="button"
              className="dsh-lw-btn"
              disabled={!activeBuf.dirty}
              onClick={() => { void store.saveFile(activeFile, true) }}
            >
              {activeBuf.dirty ? tText(lang, 'save') : tText(lang, 'saved')}
            </button>
            <button
              type="button"
              className="dsh-lw-btn"
              onClick={() => { void store.formatFile(activeFile) }}
            >
              {tText(lang, 'format')}
            </button>
            <button
              type="button"
              className="dsh-lw-btn"
              onClick={() => {
                const line = state.jumpTarget?.file === activeFile ? state.jumpTarget.line : 1
                void store.synctexForward(activeFile, line, 0)
              }}
            >
              {tText(lang, 'synctex')}
            </button>
          </div>
        ) : null}
      </div>

      {/* External change conflict banner (when Agent edits the same file) */}
      {activeFile && activeBuf?.externalChanged ? (
        <div className="dsh-lw-conflict-banner">
          <span>{tText(lang, 'externalChangedBanner')}</span>
          <div className="dsh-lw-toolbar-group">
            <button type="button" className="dsh-lw-btn primary" onClick={() => { void store.reloadFileFromDisk(activeFile) }}>
              {tText(lang, 'reloadFromDisk')}
            </button>
            <button type="button" className="dsh-lw-btn" onClick={() => store.dismissExternalChange(activeFile)}>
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
    <div className="dsh-lw-root" data-dsh-latex-full={surface === 'tab' ? 'true' : undefined}>
      {/* Top Action Toolbar */}
      <div className="dsh-lw-toolbar">
        <button
          type="button"
          className={`dsh-lw-btn ${railOpen ? 'active' : ''}`}
          onClick={() => setRailOpen(v => !v)}
          title="Toggle Navigation Rail"
        >
          ☰
        </button>

        {/* Root file selector & lock */}
        <select
          className="dsh-lw-select"
          value={snap?.rootFile ?? ''}
          onChange={ev => {
            const val = ev.target.value
            void store.setRootFile(val || null, Boolean(val))
          }}
          title="Root TeX File"
        >
          {rootCandidates.length === 0 ? <option value="">No .tex</option> : null}
          {rootCandidates.map(f => (
            <option key={f.path} value={f.path}>
              {f.relativePath}{f.isCurrentRoot ? ' (Root)' : ''}
            </option>
          ))}
        </select>

        <button
          type="button"
          className={`dsh-lw-btn ${snap?.rootLocked ? 'active' : ''}`}
          onClick={() => {
            if (snap?.rootLocked) void store.setRootFile(null, false)
            else if (snap?.rootFile) void store.setRootFile(snap.rootFile, true)
          }}
          title={snap?.rootLocked ? tText(lang, 'lockRoot') : tText(lang, 'autoRoot')}
        >
          {snap?.rootLocked ? '🔒' : '🔓'}
        </button>

        {/* Build Controls */}
        <div className="dsh-lw-toolbar-group">
          {surface === 'tab' && recipes.length > 0 ? (
            <select
              className="dsh-lw-select"
              value={selectedRecipe}
              onChange={ev => setSelectedRecipe(ev.target.value)}
            >
              <option value="">{state.config['latex.recipe.default'] === 'first' ? recipes[0]?.name : state.config['latex.recipe.default']}</option>
              {recipes.map(r => <option key={r.name} value={r.name}>{r.name}</option>)}
            </select>
          ) : null}

          <button
            type="button"
            className="dsh-lw-btn primary"
            disabled={isBuilding || !snap?.rootFile}
            onClick={() => { void store.build(undefined, selectedRecipe || undefined) }}
          >
            {isBuilding ? tText(lang, 'building') : `▶ ${tText(lang, 'build')}`}
          </button>
          <button
            type="button"
            className="dsh-lw-btn"
            disabled={isBuilding || !snap?.rootFile}
            onClick={() => { void store.build('html') }}
            title="Build HTML via Pandoc/make4ht"
          >
            HTML
          </button>
          {isBuilding ? (
            <button type="button" className="dsh-lw-btn danger" onClick={() => { void store.stopBuild() }}>
              ■ {tText(lang, 'stop')}
            </button>
          ) : null}
        </div>

        {/* View Mode Switcher */}
        <div className="dsh-lw-seg">
          {viewOptions.map(opt => (
            <button
              key={opt.id}
              type="button"
              className={state.viewMode === opt.id ? 'active' : ''}
              onClick={() => store.setViewMode(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="dsh-lw-spacer" />

        {/* Translation, Theme, Full Tab */}
        <div className="dsh-lw-toolbar-group">
          <button
            type="button"
            className={`dsh-lw-btn ${state.translationEnabled ? 'active' : ''}`}
            onClick={() => store.setTranslationEnabled(!state.translationEnabled)}
          >
            {state.translationEnabled ? tText(lang, 'translateOn') : tText(lang, 'translateOff')}
          </button>
          <button type="button" className="dsh-lw-btn" onClick={cycleTheme}>
            {state.previewTheme === 'dark' ? tText(lang, 'themeDark') : state.previewTheme === 'sepia' ? tText(lang, 'themeSepia') : tText(lang, 'themeNormal')}
          </button>
          {surface === 'sidebar' && onOpenFullTab ? (
            <button type="button" className="dsh-lw-btn" onClick={onOpenFullTab}>
              ⤢ {tText(lang, 'openFullWorkbench')}
            </button>
          ) : null}
        </div>
      </div>

      {state.toast ? (
        <div style={{ padding: '4px 12px', fontSize: 12, background: 'var(--lw-accent-soft)', color: 'var(--lw-accent)', borderBottom: '1px solid var(--lw-border)' }}>
          {state.toast}
        </div>
      ) : null}

      {/* Main Content Area: Optional Left Rail + Split Panes */}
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
            <div className="dsh-lw-rail-body">
              {railTab === 'files' ? (
                <div>
                  {(snap?.files ?? []).map(f => (
                    <button
                      key={f.path}
                      type="button"
                      className={`dsh-lw-list-item ${f.path === activeFile ? 'active' : ''}`}
                      onClick={() => { void store.openFile(f.path) }}
                      title={f.relativePath}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {f.relativePath}
                      </span>
                      <span style={{ display: 'inline-flex', gap: 3 }}>
                        {f.isCurrentRoot ? <span className="dsh-lw-badge root">R</span> : null}
                        {f.errorCount > 0 ? <span className="dsh-lw-badge error">{f.errorCount}</span> : null}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}

              {railTab === 'outline' ? (
                <div>
                  {(snap?.outline ?? []).length === 0 ? (
                    <div style={{ padding: 10, color: 'var(--lw-fg-muted)', fontSize: 12 }}>{tText(lang, 'noOutline')}</div>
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
                  )}
                </div>
              ) : null}

              {railTab === 'recipes' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <button type="button" className="dsh-lw-list-item" onClick={() => { void store.build('both') }}>
                    <span>▶ {tText(lang, 'buildBoth')} (PDF + HTML)</span>
                  </button>
                  <button type="button" className="dsh-lw-list-item" onClick={() => { void store.build('html') }}>
                    <span>▶ {tText(lang, 'buildHtml')} ({state.config['html.recipe']})</span>
                  </button>
                  <hr style={{ width: '100%', border: 'none', borderTop: '1px solid var(--lw-border)', margin: '4px 0' }} />
                  {recipes.map(r => (
                    <button
                      key={r.name}
                      type="button"
                      className="dsh-lw-list-item"
                      onClick={() => { void store.build('pdf', r.name) }}
                    >
                      <span>▶ {r.name}</span>
                    </button>
                  ))}
                  <hr style={{ width: '100%', border: 'none', borderTop: '1px solid var(--lw-border)', margin: '4px 0' }} />
                  <button type="button" className="dsh-lw-list-item" onClick={() => { void store.runClean() }}>
                    <span>🧹 {tText(lang, 'clean')}</span>
                  </button>
                  <button type="button" className="dsh-lw-list-item" onClick={() => { setDrawerOpen(true); setDrawerTab('tools'); void store.runWordCount() }}>
                    <span>📊 {tText(lang, 'wordcount')}</span>
                  </button>
                  <button type="button" className="dsh-lw-list-item" onClick={() => { setDrawerOpen(true); setDrawerTab('tools'); void store.runCheckCites() }}>
                    <span>📚 {tText(lang, 'checkcites')}</span>
                  </button>
                </div>
              ) : null}

              {railTab === 'snippets' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--lw-fg-muted)', padding: '2px 4px' }}>Snippets</div>
                  {state.completions.snippets.slice(0, 20).map(s => (
                    <button
                      key={s.label + s.detail}
                      type="button"
                      className="dsh-lw-list-item"
                      onClick={() => setInsertSnippet({ text: s.insertText, seq: Date.now() })}
                      title={s.insertText}
                    >
                      <span>{s.detail || s.label}</span>
                      <span className="dsh-lw-badge">{s.label}</span>
                    </button>
                  ))}
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--lw-fg-muted)', padding: '6px 4px 2px' }}>Math Symbols</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 4 }}>
                    {state.completions.symbols.slice(0, 64).map(sym => (
                      <button
                        key={sym.label}
                        type="button"
                        className="dsh-lw-btn"
                        style={{ justifyContent: 'center', padding: 0 }}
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
                <div>
                  {allDiags.length === 0 ? (
                    <div style={{ padding: 10, color: 'var(--lw-fg-muted)', fontSize: 12 }}>{tText(lang, 'noDiagnostics')}</div>
                  ) : (
                    allDiags.map(d => (
                      <button
                        key={d.id}
                        type="button"
                        className="dsh-lw-list-item"
                        style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}
                        onClick={() => { void store.openFile(d.file, d.line, d.column ?? 0) }}
                      >
                        <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <span className={`dsh-lw-badge ${d.severity === 'error' ? 'error' : 'warn'}`}>{d.source}</span>
                          <span style={{ fontSize: 11, color: 'var(--lw-fg-muted)' }}>{d.file.split('/').pop()}:{d.line}</span>
                        </span>
                        <span style={{ fontSize: 11.5 }}>{d.message}</span>
                      </button>
                    ))
                  )}
                </div>
              ) : null}
            </div>
          </aside>
        ) : null}

        {/* Center/Right Multi-Pane Viewports + Bottom Drawer */}
        <div className="dsh-lw-workspace-area">
          <div ref={panesRef} className="dsh-lw-panes">
            {showLatex ? (
              <div
                className="dsh-lw-pane"
                style={
                  paneCount === 1
                    ? { flex: 1 }
                    : paneCount === 2
                      ? { width: `${state.splitRatio * 100}%`, flexShrink: 0 }
                      : { flex: 1 }
                }
              >
                {renderLatexPane()}
              </div>
            ) : null}

            {showLatex && (showHtml || showPdf) && paneCount === 2 ? (
              <div className="dsh-lw-resizer" onMouseDown={startResize} />
            ) : null}

            {showHtml ? (
              <div
                className="dsh-lw-pane"
                style={
                  paneCount === 2 && !showLatex
                    ? { width: `${state.splitRatio * 100}%`, flexShrink: 0 }
                    : { flex: 1, borderLeft: showLatex && paneCount === 3 ? '1px solid var(--lw-border)' : undefined }
                }
              >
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
                  onBuildHtml={() => { void store.build('html') }}
                  onJumpToSource={(file, line) => { void store.openFile(file, line, 0) }}
                />
              </div>
            ) : null}

            {showHtml && showPdf && paneCount === 2 ? (
              <div className="dsh-lw-resizer" onMouseDown={startResize} />
            ) : null}

            {showPdf ? (
              <div
                className="dsh-lw-pane"
                style={{ flex: 1, borderLeft: paneCount === 3 ? '1px solid var(--lw-border)' : undefined }}
              >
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
                  onBuildPdf={() => { void store.build('pdf') }}
                  onReverseSync={handleReverseSync}
                />
              </div>
            ) : null}
          </div>

          {/* Collapsible Bottom Drawer */}
          <div className="dsh-lw-drawer">
            <div className="dsh-lw-drawer-bar" onClick={() => setDrawerOpen(v => !v)}>
              <span>{drawerOpen ? '▾' : '▸'}</span>
              <button
                type="button"
                className={`dsh-lw-btn ${drawerOpen && drawerTab === 'diagnostics' ? 'active' : ''}`}
                style={{ height: 22 }}
                onClick={ev => { ev.stopPropagation(); setDrawerOpen(true); setDrawerTab('diagnostics') }}
              >
                {tText(lang, 'drawerDiagnostics')}
                {errorCount > 0 ? <span className="dsh-lw-badge error">{errorCount}</span> : null}
                {warnCount > 0 ? <span className="dsh-lw-badge warn">{warnCount}</span> : null}
              </button>
              <button
                type="button"
                className={`dsh-lw-btn ${drawerOpen && drawerTab === 'log' ? 'active' : ''}`}
                style={{ height: 22 }}
                onClick={ev => { ev.stopPropagation(); setDrawerOpen(true); setDrawerTab('log') }}
              >
                {tText(lang, 'drawerLog')}
              </button>
              <button
                type="button"
                className={`dsh-lw-btn ${drawerOpen && drawerTab === 'tools' ? 'active' : ''}`}
                style={{ height: 22 }}
                onClick={ev => { ev.stopPropagation(); setDrawerOpen(true); setDrawerTab('tools') }}
              >
                {tText(lang, 'drawerTools')}
              </button>
              <div className="dsh-lw-spacer" />
              <span className={`dsh-lw-badge ${snap?.build.lastStatus === 'success' ? 'ok' : snap?.build.lastStatus === 'error' ? 'error' : ''}`}>
                {snap?.build.lastStatus === 'building'
                  ? tText(lang, 'building')
                  : snap?.build.lastStatus === 'success'
                    ? `OK (${snap.build.lastDurationMs ?? 0}ms)`
                    : snap?.build.lastStatus === 'error'
                      ? 'Failed'
                      : 'Idle'}
              </span>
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
                    <div style={{ color: 'var(--lw-fg-muted)' }}>{tText(lang, 'noDiagnostics')}</div>
                  ) : (
                    allDiags.map(d => (
                      <div
                        key={d.id}
                        style={{ padding: '3px 0', cursor: 'pointer', display: 'flex', gap: 8 }}
                        onClick={() => { void store.openFile(d.file, d.line, d.column ?? 0) }}
                      >
                        <span className={`dsh-lw-badge ${d.severity === 'error' ? 'error' : 'warn'}`}>{d.severity}</span>
                        <span style={{ color: 'var(--lw-fg-muted)' }}>[{d.source}] {d.file.split('/').pop()}:{d.line}</span>
                        <span>{d.message}</span>
                      </div>
                    ))
                  )
                ) : null}

                {drawerTab === 'tools' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div className="dsh-lw-toolbar-group">
                      <button type="button" className="dsh-lw-btn" onClick={() => { void store.runWordCount() }}>{tText(lang, 'wordcount')}</button>
                      <button type="button" className="dsh-lw-btn" onClick={() => { void store.runCheckCites() }}>{tText(lang, 'checkcites')}</button>
                      <button type="button" className="dsh-lw-btn" onClick={() => { void store.runClean() }}>{tText(lang, 'clean')}</button>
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
              {node.kind === 'figure' ? '🖼 ' : node.kind === 'table' ? '▤ ' : node.kind === 'bib' ? '📖 ' : ''}
              {node.label}
            </span>
            <span style={{ fontSize: 10.5, color: 'var(--lw-fg-muted)' }}>:{node.line}</span>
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
