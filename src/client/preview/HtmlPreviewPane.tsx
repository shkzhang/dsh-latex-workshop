/**
 * HTML5 live preview pane (Pandoc / make4ht output):
 * - Auto-refreshes when htmlRev bumps
 * - Supports Light / Dark / Sepia theme & live dual-language HTML translation
 * - Clicks on section headings jump back to the matching Outline/TeX file line
 */
import { useEffect, useRef } from 'react'
import { API_ROUTES } from '../../shared/routes.js'
import type { OutlineNode, PreviewTheme } from '../../shared/types.js'
import { tText, type PluginLang } from '../i18n.js'

export interface HtmlPreviewPaneProps {
  workspace: string
  htmlPath?: string
  htmlExists: boolean
  htmlRev: number
  theme: PreviewTheme
  translationEnabled: boolean
  outline: OutlineNode[]
  scrollHeading?: { title: string; seq: number } | null
  lang: PluginLang
  onBuildHtml: () => void
  onJumpToSource: (file: string, line: number) => void
}

export function HtmlPreviewPane({
  workspace,
  htmlPath,
  htmlExists,
  htmlRev,
  theme,
  translationEnabled,
  outline,
  scrollHeading,
  lang,
  onBuildHtml,
  onJumpToSource,
}: HtmlPreviewPaneProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)

  const src = htmlPath && htmlExists
    ? `${API_ROUTES.htmlPreview}?workspace=${encodeURIComponent(workspace)}&file=${encodeURIComponent(htmlPath)}&theme=${encodeURIComponent(theme)}&translate=${translationEnabled ? '1' : '0'}&v=${htmlRev}`
    : ''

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
    if (!scrollHeading?.title) return
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'dsh-lw-scroll-heading', title: scrollHeading.title },
      '*',
    )
  }, [scrollHeading?.seq])

  useEffect(() => {
    const onMessage = (ev: MessageEvent): void => {
      if (ev.source !== iframeRef.current?.contentWindow) return
      const msg = ev.data as { type?: string; title?: string } | null
      if (msg?.type === 'dsh-lw-html-heading-click' && msg.title) {
        const hit = findOutlineByTitle(outline, msg.title)
        if (hit) onJumpToSource(hit.file, hit.line)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [outline, onJumpToSource])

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
      <div className="dsh-lw-iframe-header">
        <span>HTML · {htmlPath.split('/').pop()}</span>
        <span>{tText(lang, 'htmlHint')}</span>
      </div>
      <iframe
        ref={iframeRef}
        className="dsh-lw-iframe"
        src={src}
        title="LaTeX HTML Preview"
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
