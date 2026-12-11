/**
 * PDF.js live preview pane with:
 * - Scroll-preserving hot reload on pdfRev bump
 * - Light / Dark / Sepia theme sync
 * - SyncTeX forward highlight & backward click-to-source
 * - PDF translation overlay toggle (Alt+Click or Translate Mode)
 */
import { useEffect, useRef } from 'react'
import { API_ROUTES } from '../../shared/routes.js'
import type { PreviewTheme } from '../../shared/types.js'
import type { SyncForwardEvent } from '../api.js'
import { latexApi } from '../api.js'
import { tText, type PluginLang } from '../i18n.js'

export interface PdfPreviewPaneProps {
  workspace: string
  pdfPath?: string
  pdfExists: boolean
  pdfRev: number
  theme: PreviewTheme
  translationEnabled: boolean
  synctexKeybinding: 'ctrl-click' | 'double-click'
  syncForward: SyncForwardEvent | null
  lang: PluginLang
  onBuildPdf: () => void
  onReverseSync: (file: string, line: number, column: number) => void
  onQuote?: (quoteText: string) => void
}

export function PdfPreviewPane({
  workspace,
  pdfPath,
  pdfExists,
  pdfRev,
  theme,
  translationEnabled,
  synctexKeybinding,
  syncForward,
  lang,
  onBuildPdf,
  onReverseSync,
  onQuote,
}: PdfPreviewPaneProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const loadedPathRef = useRef<string | undefined>(undefined)

  const pdfStreamUrl = pdfPath
    ? `${API_ROUTES.pdfStream}?workspace=${encodeURIComponent(workspace)}&file=${encodeURIComponent(pdfPath)}&v=${pdfRev}`
    : ''

  const viewerSrc = pdfPath && pdfExists
    ? `${API_ROUTES.viewerHtml}?pdfUrl=${encodeURIComponent(pdfStreamUrl)}&theme=${encodeURIComponent(theme)}&translate=${translationEnabled ? '1' : '0'}&synctex=${encodeURIComponent(synctexKeybinding)}&workspace=${encodeURIComponent(workspace)}&pdfPath=${encodeURIComponent(pdfPath)}`
    : ''

  // Keep iframe mounted for same pdfPath and send reload message so scroll & zoom survive!
  const initialSrcRef = useRef<string>('')
  if (viewerSrc && loadedPathRef.current !== pdfPath) {
    loadedPathRef.current = pdfPath
    initialSrcRef.current = viewerSrc
  }

  useEffect(() => {
    if (!pdfPath || !pdfExists || pdfRev <= 1) return
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'dsh-lw-reload-pdf', url: pdfStreamUrl },
      '*',
    )
  }, [pdfRev, pdfPath, pdfExists, pdfStreamUrl])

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
    if (!syncForward) return
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'dsh-lw-synctex-forward', page: syncForward.page, x: syncForward.x, y: syncForward.y },
      '*',
    )
  }, [syncForward?.seq])

  useEffect(() => {
    const onMessage = (ev: MessageEvent): void => {
      if (ev.source !== iframeRef.current?.contentWindow) return
      const msg = ev.data as {
        type?: string
        page?: number
        x?: number
        y?: number
        file?: string
        line?: number
        column?: number
        text?: string
      } | null
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'dsh-lw-synctex-backward-resolved' && msg.file && msg.line) {
        onReverseSync(msg.file, msg.line, msg.column ?? 0)
        return
      }
      if (msg.type === 'dsh-lw-synctex-backward' && msg.page !== undefined) {
        void latexApi.synctexBackward(workspace, msg.page, msg.x ?? 0, msg.y ?? 0, pdfPath)
          .then(res => onReverseSync(res.file, res.line, res.column))
          .catch(() => {})
        return
      }
      if (msg.type === 'dsh-lw-quote' && msg.text && onQuote) {
        const pdfName = pdfPath ? pdfPath.split('/').pop() : 'PDF'
        const pageTag = msg.page ? ` 第 ${msg.page} 页` : ''
        const quotedLines = msg.text.trim().split(/\r?\n/).map(l => `> ${l}`).join('\n')
        onQuote(`引用 PDF 预览 (\`${pdfName}\`${pageTag})：\n${quotedLines}`)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [workspace, pdfPath, onReverseSync, onQuote])

  if (!pdfExists || !pdfPath) {
    return (
      <div className="dsh-lw-empty">
        <div>{tText(lang, 'noPdfYet')}</div>
        <button type="button" className="dsh-lw-btn primary" onClick={onBuildPdf}>
          {tText(lang, 'buildPdf')}
        </button>
      </div>
    )
  }

  return (
    <div className="dsh-lw-iframe-wrap">
      <iframe
        ref={iframeRef}
        className="dsh-lw-iframe"
        src={initialSrcRef.current || viewerSrc}
        title="LaTeX PDF Preview"
      />
    </div>
  )
}
