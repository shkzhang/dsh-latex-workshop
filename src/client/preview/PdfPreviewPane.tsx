/**
 * PDF.js live preview pane with:
 * - Default Fit Page (`page-fit`) + zero initial blank + ResizeObserver auto-refit
 * - Quick Fit Page / Fit Width floating toggle pill
 * - Scroll-preserving hot reload on pdfRev bump
 * - Light / Dark / Sepia theme sync
 * - SyncTeX forward highlight & backward click-to-source
 * - PDF selection Quote-to-Composer (DSH native ReferenceChip) & Add-Annotation actions
 */
import { useEffect, useRef, useState } from 'react'
import { API_ROUTES } from '../../shared/routes.js'
import type { PreviewTheme } from '../../shared/types.js'
import type { SyncForwardEvent } from '../api.js'
import { latexApi } from '../api.js'
import { tText, type PluginLang } from '../i18n.js'
import type { LatexQuotePayload } from '../quote-bridge.js'

export type PdfFitMode = 'page-fit' | 'page-width' | 'manual'

export interface PdfAnnotateRequest {
  text: string
  page?: number
  x?: number
  y?: number
}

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
  onQuote?: (quote: LatexQuotePayload) => void
  onAnnotate?: (req: PdfAnnotateRequest) => void
}

function FitPageIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M2.75 6V3.75A1 1 0 0 1 3.75 2.75H6M12 2.75h2.25a1 1 0 0 1 1 1V6M15.25 12v2.25a1 1 0 0 1-1 1H12M6 15.25H3.75a1 1 0 0 1-1-1V12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="6" y="6" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

function FitWidthIcon({ active }: { active: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M3.25 10.5V4.25a1 1 0 0 1 1-1h9.5a1 1 0 0 1 1 1v6.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M3.5 13.5h11M5.5 11.5l-2 2 2 2M12.5 11.5l2 2-2 2"
        stroke={active ? 'var(--lw-accent, #4d6bfe)' : 'currentColor'}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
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
  onAnnotate,
}: PdfPreviewPaneProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const loadedPathRef = useRef<string | undefined>(undefined)
  const [fitMode, setFitMode] = useState<PdfFitMode>('page-fit')

  const pdfStreamUrl = pdfPath
    ? `${API_ROUTES.pdfStream}?workspace=${encodeURIComponent(workspace)}&file=${encodeURIComponent(pdfPath)}&v=${pdfRev}`
    : ''

  const viewerSrc = pdfPath && pdfExists
    ? `${API_ROUTES.viewerHtml}?pdfUrl=${encodeURIComponent(pdfStreamUrl)}&theme=${encodeURIComponent(theme)}&translate=${translationEnabled ? '1' : '0'}&synctex=${encodeURIComponent(synctexKeybinding)}&fit=page-fit&workspace=${encodeURIComponent(workspace)}&pdfPath=${encodeURIComponent(pdfPath)}`
    : ''

  // Keep iframe mounted for same pdfPath and send reload message so scroll & zoom survive!
  const initialSrcRef = useRef<string>('')
  if (viewerSrc && loadedPathRef.current !== pdfPath) {
    loadedPathRef.current = pdfPath
    initialSrcRef.current = viewerSrc
  }

  const applyFit = (mode: 'page-fit' | 'page-width'): void => {
    setFitMode(mode)
    iframeRef.current?.contentWindow?.postMessage({ type: 'dsh-lw-pdf-fit', mode }, '*')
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
        mode?: PdfFitMode
      } | null
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'dsh-lw-pdf-fit-changed' && msg.mode) {
        setFitMode(msg.mode)
        return
      }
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
        const pdfName = pdfPath ? (pdfPath.split('/').pop() ?? 'PDF') : 'PDF'
        onQuote({
          sourceView: 'pdf',
          workspace,
          file: pdfPath,
          displayName: pdfName,
          page: msg.page || undefined,
          text: msg.text,
        })
        return
      }
      if (msg.type === 'dsh-lw-annotate' && msg.text && onAnnotate) {
        onAnnotate({
          text: msg.text,
          page: msg.page || undefined,
          x: msg.x,
          y: msg.y,
        })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [workspace, pdfPath, onReverseSync, onQuote, onAnnotate])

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
      <div className="dsh-lw-pdf-fit-bar" role="group" aria-label={lang === 'zh' ? 'PDF 视图缩放' : 'PDF zoom fit'}>
        <button
          type="button"
          className={`dsh-lw-pdf-fit-btn ${fitMode === 'page-fit' ? 'active' : ''}`}
          title={lang === 'zh' ? '适合页面（默认自适应）' : 'Fit page'}
          aria-pressed={fitMode === 'page-fit'}
          onClick={() => applyFit('page-fit')}
        >
          <FitPageIcon />
        </button>
        <button
          type="button"
          className={`dsh-lw-pdf-fit-btn ${fitMode === 'page-width' ? 'active' : ''}`}
          title={lang === 'zh' ? '适合宽度' : 'Fit width'}
          aria-pressed={fitMode === 'page-width'}
          onClick={() => applyFit('page-width')}
        >
          <FitWidthIcon active={fitMode === 'page-width'} />
        </button>
      </div>
      <iframe
        ref={iframeRef}
        className="dsh-lw-iframe"
        src={initialSrcRef.current || viewerSrc}
        title="LaTeX PDF Preview"
      />
    </div>
  )
}
