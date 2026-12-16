/**
 * HTML5 live preview pane (Pandoc / make4ht output):
 * - Auto-refreshes when htmlRev bumps
 * - Supports Light / Dark / Sepia theme & live dual-language HTML translation
 * - Full 3-way bidirectional sync (LaTeX/PDF -> HTML highlight scroll, HTML gesture -> LaTeX + PDF)
 * - Live configurable SyncTeX gesture (`ctrl-click` / `double-click`)
 * - Text selection supports Quote-to-Composer (DSH native chip) & Add-Annotation
 */
import { useEffect, useRef } from 'react'
import { API_ROUTES } from '../../shared/routes.js'
import type { HtmlSyncAnchor, HtmlSyncTarget, OutlineNode, PreviewTheme } from '../../shared/types.js'
import { tText, type PluginLang } from '../i18n.js'
import type { LatexQuotePayload } from '../quote-bridge.js'

export interface HtmlAnnotateRequest {
  text: string
  heading?: string
  matchedFile?: string
  matchedLine?: number
}

export interface HtmlPreviewPaneProps {
  workspace: string
  htmlPath?: string
  htmlExists: boolean
  htmlRev: number
  theme: PreviewTheme
  translationEnabled: boolean
  synctexKeybinding: 'ctrl-click' | 'double-click'
  outline: OutlineNode[]
  scrollHeading?: { title: string; seq: number } | null
  syncToHtml?: (HtmlSyncTarget & { seq: number }) | null
  clearTranslateHighlightSeq?: number
  lang: PluginLang
  onBuildHtml: () => void
  onJumpToSource: (file: string, line: number) => void
  onHtmlSync?: (anchor: HtmlSyncAnchor) => void
  onQuote?: (quote: LatexQuotePayload) => void
  onQuoteSideChat?: (quote: LatexQuotePayload) => void
  onAnnotate?: (req: HtmlAnnotateRequest) => void
  onTranslateRequest?: (req: { text: string; sourceLabel: string }) => void
}

export function HtmlPreviewPane({
  workspace,
  htmlPath,
  htmlExists,
  htmlRev,
  theme,
  translationEnabled,
  synctexKeybinding,
  outline,
  scrollHeading,
  syncToHtml,
  clearTranslateHighlightSeq,
  lang,
  onBuildHtml,
  onJumpToSource,
  onHtmlSync,
  onQuote,
  onQuoteSideChat,
  onAnnotate,
  onTranslateRequest,
}: HtmlPreviewPaneProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const loadedKeyRef = useRef<string>('')
  const iframeSrcRef = useRef<string>('')

  const reloadKey = htmlPath && htmlExists ? `${workspace}::${htmlPath}::${htmlRev}` : ''
  if (!reloadKey) {
    loadedKeyRef.current = ''
    iframeSrcRef.current = ''
  } else if (loadedKeyRef.current !== reloadKey) {
    loadedKeyRef.current = reloadKey
    iframeSrcRef.current = `${API_ROUTES.htmlPreview}?workspace=${encodeURIComponent(workspace)}&file=${encodeURIComponent(htmlPath!)}&theme=${encodeURIComponent(theme)}&translate=${translationEnabled ? '1' : '0'}&synctex=${encodeURIComponent(synctexKeybinding)}&v=${htmlRev}`
  }
  const src = iframeSrcRef.current

  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage({ type: 'dsh-lw-theme', theme }, '*')
  }, [theme])

  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'dsh-lw-translation-mode', enabled: translationEnabled },
      '*',
    )
  }, [translationEnabled])

  useEffect(() => {
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'dsh-lw-synctex-keybinding', keybinding: synctexKeybinding },
      '*',
    )
  }, [synctexKeybinding])

  useEffect(() => {
    if (!scrollHeading?.title) return
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'dsh-lw-scroll-heading', title: scrollHeading.title },
      '*',
    )
  }, [scrollHeading?.seq])

  useEffect(() => {
    if (!syncToHtml) return
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'dsh-lw-sync-to-html', target: syncToHtml },
      '*',
    )
  }, [syncToHtml?.seq])

  useEffect(() => {
    if (!clearTranslateHighlightSeq) return
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'dsh-lw-clear-translate-highlight' },
      '*',
    )
  }, [clearTranslateHighlightSeq])

  useEffect(() => {
    const onMessage = (ev: MessageEvent): void => {
      if (ev.source !== iframeRef.current?.contentWindow) return
      const msg = ev.data as {
        type?: string
        title?: string
        text?: string
        heading?: string
        sourceLabel?: string
        anchor?: HtmlSyncAnchor
      } | null
      if (msg?.type === 'dsh-lw-html-translate-request' && msg.text && onTranslateRequest) {
        onTranslateRequest({
          text: msg.text,
          sourceLabel: msg.sourceLabel || 'HTML',
        })
        return
      }
      if (msg?.type === 'dsh-lw-html-sync-backward' && msg.anchor) {
        if (onHtmlSync) {
          onHtmlSync(msg.anchor)
        } else if (msg.anchor.heading) {
          const hit = findOutlineByTitle(outline, msg.anchor.heading)
          if (hit) onJumpToSource(hit.file, hit.line)
        }
        return
      }
      if (msg?.type === 'dsh-lw-html-heading-click' && msg.title) {
        if (onHtmlSync) {
          onHtmlSync({ tagName: 'H2', heading: msg.title, blockText: msg.title })
        } else {
          const hit = findOutlineByTitle(outline, msg.title)
          if (hit) onJumpToSource(hit.file, hit.line)
        }
        return
      }
      if ((msg?.type === 'dsh-lw-quote' || msg?.type === 'dsh-lw-quote-sidechat') && msg.text) {
        const hit = msg.heading ? findOutlineByTitle(outline, msg.heading) : null
        const payload: LatexQuotePayload = {
          sourceView: 'html',
          workspace,
          file: hit?.file,
          startLine: hit?.line,
          displayName: msg.heading ? `HTML·${msg.heading}` : 'HTML',
          heading: msg.heading || undefined,
          text: msg.text,
        }
        if (msg.type === 'dsh-lw-quote-sidechat') {
          (onQuoteSideChat ?? onQuote)?.(payload)
        } else {
          onQuote?.(payload)
        }
        return
      }
      if (msg?.type === 'dsh-lw-annotate' && msg.text && onAnnotate) {
        const hit = msg.heading ? findOutlineByTitle(outline, msg.heading) : null
        onAnnotate({
          text: msg.text,
          heading: msg.heading || undefined,
          matchedFile: hit?.file,
          matchedLine: hit?.line,
        })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [workspace, outline, onJumpToSource, onHtmlSync, onQuote, onQuoteSideChat, onAnnotate, onTranslateRequest])

  if (!htmlExists || !htmlPath) {
    return (
      <div className="dsh-lw-empty">
        <div>{tText(lang, 'noHtmlYet')}</div>
        <button type="button" className="dsh-lw-btn primary" onClick={onBuildHtml}>
          {tText(lang, 'buildHtml')}
        </button>
      </div>
    )
  }

  return (
    <div className="dsh-lw-iframe-wrap">
      <iframe
        ref={iframeRef}
        className="dsh-lw-iframe"
        src={src}
        title="LaTeX HTML Preview"
        onLoad={() => {
          const cw = iframeRef.current?.contentWindow
          if (!cw) return
          cw.postMessage({ type: 'dsh-lw-theme', theme }, '*')
          cw.postMessage({ type: 'dsh-lw-translation-mode', enabled: translationEnabled }, '*')
          cw.postMessage({ type: 'dsh-lw-synctex-keybinding', keybinding: synctexKeybinding }, '*')
        }}
      />
    </div>
  )
}

function findOutlineByTitle(nodes: OutlineNode[], title: string): OutlineNode | null {
  const needle = title.trim().toLowerCase()
  for (const node of nodes) {
    if (node.label.toLowerCase().includes(needle) || needle.includes(node.label.toLowerCase())) {
      return node
    }
    const child = findOutlineByTitle(node.children, title)
    if (child) return child
  }
  return null
}
