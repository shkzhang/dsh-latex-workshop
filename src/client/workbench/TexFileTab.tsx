/**
 * Right-Sidebar resource tab claimed at `priority: 'extension'` for *.tex/*.bib/*.cls/*.sty.
 * Automatically triggered when the user clicks any LaTeX-family file in DSH's 「文件」 tree!
 * - Mode A ('native-tabs', default): Dedicated editable CodeMirror 6 tab per file, synchronized
 *   with WorkspaceClientStore (activeFile/rootFile) and one-click split preview (`preferNewPane: true`).
 * - Mode B ('workbench-tabs'): Unified multi-file LatexWorkbench anchored to the clicked file.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { resolveFileFromAddress } from '../../shared/routes.js'
import { getWorkspaceStore } from '../api.js'
import { LatexCodeEditor } from '../editor/LatexCodeEditor.js'
import { tText, type PluginLang } from '../i18n.js'
import { LatexWorkbench } from './LatexWorkbench.js'

export interface TexFileTabProps {
  workspace: string | undefined
  contentId: string
  visible: boolean
  navLine?: number
  navRevision?: number
  lang: PluginLang
  onOpenPreviewPane: () => void
  onOpenFullTab?: () => void
  onOpenExternalFile?: (filePath: string, line?: number) => void
}

export function TexFileTab({
  workspace,
  contentId,
  visible,
  navLine,
  navRevision,
  lang,
  onOpenPreviewPane,
  onOpenFullTab,
  onOpenExternalFile,
}: TexFileTabProps) {
  const filePath = resolveFileFromAddress(contentId, workspace)
  const store = workspace ? getWorkspaceStore(workspace) : null
  const state = useSyncExternalStore(
    store ? store.subscribe : noopSub,
    store ? store.getSnapshot : getNull,
  )

  useEffect(() => {
    if (!store || !filePath) return
    if (visible || !state?.buffers[filePath]) {
      void store.openFile(filePath, navLine)
    }
  }, [store, filePath, visible, navLine, navRevision])

  if (!workspace || !filePath || !store || !state) {
    return (
      <div className="dsh-lw-root">
        <div className="dsh-lw-empty">{tText(lang, 'noWorkspace')}</div>
      </div>
    )
  }

  // Mode B: Unified Workbench aggregation
  if (state.config['dsh.sidebar.openMode'] === 'workbench-tabs') {
    return (
      <LatexWorkbench
        workspace={workspace}
        surface="sidebar"
        lang={lang}
        initialFile={filePath}
        onOpenExternalFile={onOpenExternalFile}
        onOpenFullTab={onOpenFullTab}
      />
    )
  }

  // Mode A (Default): Native DSH Multi-Tab Editor linked with Preview Pane & Full Tab
  const buf = state.buffers[filePath]
  const snap = state.snapshot
  const isRoot = snap?.rootFile === filePath
  const isBuilding = Boolean(snap?.build.pdfBuilding || snap?.build.htmlBuilding)
  const fileDiags = (snap?.diagnostics ?? []).filter(d => d.file === filePath)

  return (
    <div className="dsh-lw-root">
      <div className="dsh-lw-toolbar">
        <span style={{ fontWeight: 600, fontSize: 12 }}>
          {filePath.split('/').pop()}{buf?.dirty ? ' •' : ''}
        </span>
        {isRoot ? (
          <span className="dsh-lw-badge root">Root</span>
        ) : (
          <button
            type="button"
            className="dsh-lw-btn"
            onClick={() => { void store.setRootFile(filePath, true) }}
            title={tText(lang, 'setAsRoot')}
          >
            {tText(lang, 'setAsRoot')}
          </button>
        )}

        <div className="dsh-lw-spacer" />

        <button
          type="button"
          className="dsh-lw-btn"
          disabled={!buf?.dirty}
          onClick={() => { void store.saveFile(filePath, true) }}
        >
          {buf?.dirty ? tText(lang, 'save') : tText(lang, 'saved')}
        </button>
        <button
          type="button"
          className="dsh-lw-btn primary"
          disabled={isBuilding}
          onClick={() => { void store.build() }}
        >
          {isBuilding ? tText(lang, 'building') : `▶ ${tText(lang, 'build')}`}
        </button>
        <button
          type="button"
          className="dsh-lw-btn"
          onClick={onOpenPreviewPane}
          title="Open PDF/HTML Preview in Split Pane"
        >
          ◫ {tText(lang, 'openPreviewPane')}
        </button>
        <button
          type="button"
          className="dsh-lw-btn"
          onClick={() => { void store.formatFile(filePath) }}
        >
          {tText(lang, 'format')}
        </button>
        <button
          type="button"
          className="dsh-lw-btn"
          onClick={() => {
            const line = state.jumpTarget?.file === filePath ? state.jumpTarget.line : 1
            void store.synctexForward(filePath, line, 0)
            onOpenPreviewPane()
          }}
        >
          {tText(lang, 'synctex')}
        </button>
      </div>

      {buf?.externalChanged ? (
        <div className="dsh-lw-conflict-banner">
          <span>{tText(lang, 'externalChangedBanner')}</span>
          <div className="dsh-lw-toolbar-group">
            <button type="button" className="dsh-lw-btn primary" onClick={() => { void store.reloadFileFromDisk(filePath) }}>
              {tText(lang, 'reloadFromDisk')}
            </button>
            <button type="button" className="dsh-lw-btn" onClick={() => store.dismissExternalChange(filePath)}>
              {tText(lang, 'keepMine')}
            </button>
          </div>
        </div>
      ) : null}

      {buf ? (
        <LatexCodeEditor
          filePath={filePath}
          content={buf.content}
          fontSize={state.config['dsh.editor.fontSize']}
          wordWrap={state.config['dsh.editor.wordWrap']}
          diagnostics={fileDiags}
          completions={state.completions}
          jumpTo={state.jumpTarget?.file === filePath ? state.jumpTarget : null}
          onChange={next => store.updateBufferContent(filePath, next)}
          onSave={() => { void store.saveFile(filePath, true) }}
          onSyncForward={(line, col) => {
            void store.synctexForward(filePath, line, col)
            onOpenPreviewPane()
          }}
        />
      ) : (
        <div className="dsh-lw-empty">Loading…</div>
      )}
    </div>
  )
}

function noopSub(): () => void { return () => {} }
function getNull() { return null }
