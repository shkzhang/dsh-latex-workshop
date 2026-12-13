/**
 * Right-Sidebar resource tab claimed at `priority: 'extension'` for *.tex/*.bib/*.cls/*.sty.
 * Triggered directly when clicking any LaTeX-family file in DSH's right-sidebar 「文件」 tree!
 */
import { useEffect, useSyncExternalStore } from 'react'
import { Columns2, Crosshair, Play, Save, Wand2 } from 'lucide-react'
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

  const buf = state.buffers[filePath]
  const snap = state.snapshot
  const isRoot = snap?.rootFile === filePath
  const isBuilding = Boolean(snap?.build.pdfBuilding || snap?.build.htmlBuilding)
  const fileDiags = (snap?.diagnostics ?? []).filter(d => d.file === filePath)

  return (
    <div className="dsh-lw-root">
      <div className="dsh-lw-toolbar">
        <span style={{ fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {filePath.split('/').pop()}{buf?.dirty ? ' •' : ''}
        </span>
        {isRoot ? (
          <span className="dsh-lw-badge root">Root</span>
        ) : (
          <button
            type="button"
            className="dsh-lw-btn subtle"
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
          title={tText(lang, 'save')}
        >
          <Save size={13} />
          <span>{buf?.dirty ? tText(lang, 'save') : tText(lang, 'saved')}</span>
        </button>
        <button
          type="button"
          className="dsh-lw-btn primary"
          disabled={isBuilding}
          onClick={() => { void store.build() }}
        >
          <Play size={12} fill="currentColor" />
          <span>{isBuilding ? tText(lang, 'building') : tText(lang, 'build')}</span>
        </button>
        <button
          type="button"
          className="dsh-lw-btn subtle"
          onClick={onOpenPreviewPane}
          title={tText(lang, 'openPreviewPane')}
        >
          <Columns2 size={13} />
          <span>{tText(lang, 'openPreviewPane')}</span>
        </button>
        <button
          type="button"
          className="dsh-lw-btn icon-only"
          onClick={() => { void store.formatFile(filePath) }}
          title={tText(lang, 'format')}
        >
          <Wand2 size={13} />
        </button>
        <button
          type="button"
          className="dsh-lw-btn icon-only"
          onClick={() => {
            const line = state.jumpTarget?.file === filePath ? state.jumpTarget.line : 1
            void store.synctexForward(filePath, line, 0)
            onOpenPreviewPane()
          }}
          title={tText(lang, 'synctex')}
        >
          <Crosshair size={13} />
        </button>
      </div>

      {buf?.externalChanged ? (
        <div className="dsh-lw-conflict-banner">
          <span>{tText(lang, 'externalChangedBanner')}</span>
          <div className="dsh-lw-toolbar-group">
            <button type="button" className="dsh-lw-btn primary" onClick={() => { void store.reloadFileFromDisk(filePath) }}>
              {tText(lang, 'reloadFromDisk')}
            </button>
            <button type="button" className="dsh-lw-btn subtle" onClick={() => store.dismissExternalChange(filePath)}>
              {tText(lang, 'keepMine')}
            </button>
          </div>
        </div>
      ) : null}

      {buf ? (
        <LatexCodeEditor
          workspace={workspace}
          filePath={filePath}
          content={buf.content}
          lang={lang}
          fontSize={state.config['dsh.editor.fontSize']}
          fontFamily={state.config['dsh.editor.fontFamily']}
          wordWrap={state.config['dsh.editor.wordWrap']}
          syncKeybinding={
            (state.config['dsh.editor.synctex.keybinding'] ?? 'follow') === 'follow'
              ? (state.config['view.pdf.synctex.keybinding'] ?? 'ctrl-click')
              : (state.config['dsh.editor.synctex.keybinding'] as 'ctrl-click' | 'double-click')
          }
          wordCompletionEnabled={state.config['dsh.completion.dictionary.enabled'] !== false}
          wordCompletionSource={state.config['dsh.completion.dictionary.source'] ?? 'dictionary'}
          wordCompletionAiModelKey={`${state.config['dsh.completion.dictionary.ai.provider'] || state.config['dsh.completion.ai.provider'] || ''}::${state.config['dsh.completion.dictionary.ai.model'] || state.config['dsh.completion.ai.model'] || ''}`}
          aiCompletionEnabled={Boolean(state.config['dsh.completion.ai.enabled'])}
          aiCompletionModelKey={`${state.config['dsh.completion.ai.provider'] || ''}::${state.config['dsh.completion.ai.model'] || ''}`}
          aiCompletionDebounceMs={state.config['dsh.completion.ai.debounceMs'] ?? 250}
          annotations={state.annotations.filter(a => a.file === filePath)}
          diagnostics={fileDiags}
          completions={state.completions}
          jumpTo={state.jumpTarget?.file === filePath ? state.jumpTarget : null}
          onChange={next => store.updateBufferContent(filePath, next)}
          onSave={() => { void store.saveFile(filePath, true) }}
          onBlur={() => { void store.handleEditorBlur(filePath) }}
          onFormat={() => { void store.formatFile(filePath) }}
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
