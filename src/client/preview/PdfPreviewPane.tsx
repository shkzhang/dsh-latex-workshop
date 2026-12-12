/**
 * PDF.js live preview pane with:
 * - Persisted PDF zoom scale & page layout state (scrollMode / spreadMode / rotation / fitMode) across sessions
 * - Default Fit Page (`page-fit`) + zero initial blank + ResizeObserver auto-refit (only in fit modes)
 * - Quick Fit Page / Fit Width floating toggle pill
 * - Scroll-preserving hot reload on pdfRev bump
 * - Light / Dark / Sepia theme sync
 * - Live SyncTeX keybinding updates (`ctrl-click` / `double-click`) + forward highlight & backward 3-way sync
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

export interface PersistedPdfViewState {
  fitMode: PdfFitMode
  scaleValue: string
  scrollMode?: number | null
  spreadMode?: number | null
  rotation?: number | null
}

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

const PDF_STATE_PREFIX = 'dsh-latex-workshop:pdf-view-state:v1:'
const PDF_STATE_GLOBAL_KEY = `${PDF_STATE_PREFIX}__last__`

function pdfStateStorageKey(workspace: string): string {
  return `${PDF_STATE_PREFIX}${workspace.replace(/\/+$/, '')}`
}

export function loadPersistedPdfViewState(workspace: string): PersistedPdfViewState {
  const fallback: PersistedPdfViewState = { fitMode: 'page-fit', scaleValue: 'page-fit' }
  if (typeof localStorage === 'undefined') return fallback
  for (const key of [pdfStateStorageKey(workspace), PDF_STATE_GLOBAL_KEY]) {
    try {
      const raw = localStorage.getItem(key)
      if (!raw) continue
      const parsed = JSON.parse(raw) as Partial<PersistedPdfViewState>
      const fitMode: PdfFitMode =
        parsed.fitMode === 'page-width' || parsed.fitMode === 'manual' || parsed.fitMode === 'page-fit'
          ? parsed.fitMode
          : 'page-fit'
      const scaleValue = typeof parsed.scaleValue === 'string' && parsed.scaleValue.trim()
        ? parsed.scaleValue.trim()
        : (fitMode === 'manual' ? 'page-fit' : fitMode)
      const scrollMode = typeof parsed.scrollMode === 'number' && Number.isInteger(parsed.scrollMode) && parsed.scrollMode >= 0 && parsed.scrollMode <= 3
        ? parsed.scrollMode
        : null
      const spreadMode = typeof parsed.spreadMode === 'number' && Number.isInteger(parsed.spreadMode) && parsed.spreadMode >= 0 && parsed.spreadMode <= 2
        ? parsed.spreadMode
        : null
      const rotation = typeof parsed.rotation === 'number' && Number.isInteger(parsed.rotation) && parsed.rotation % 90 === 0
        ? ((parsed.rotation % 360) + 360) % 360
        : null
      return { fitMode, scaleValue, scrollMode, spreadMode, rotation }
    } catch {
      // Ignore malformed persisted state.
    }
  }
  return fallback
}

export function savePersistedPdfViewState(workspace: string, state: PersistedPdfViewState): void {
  if (typeof localStorage === 'undefined') return
  try {
    const payload = JSON.stringify(state)
    localStorage.setItem(pdfStateStorageKey(workspace), payload)
    localStorage.setItem(PDF_STATE_GLOBAL_KEY, payload)
  } catch {
    // Ignore storage quota errors.
  }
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
  const savedStateRef = useRef<PersistedPdfViewState>(loadPersistedPdfViewState(workspace))
  const [fitMode, setFitMode] = useState<PdfFitMode>(() => savedStateRef.current.fitMode)

  const pdfStreamUrl = pdfPath
    ? `${API_ROUTES.pdfStream}?workspace=${encodeURIComponent(workspace)}&file=${encodeURIComponent(pdfPath)}&v=${pdfRev}`
    : ''

  const buildViewerSrc = (): string => {
    if (!pdfPath || !pdfExists) return ''
    const saved = loadPersistedPdfViewState(workspace)
    savedStateRef.current = saved
    const qs = new URLSearchParams({
      pdfUrl: pdfStreamUrl,
      theme,
      translate: translationEnabled ? '1' : '0',
      synctex: synctexKeybinding,
      fit: saved.fitMode,
      scale: saved.scaleValue,
      workspace,
      pdfPath,
    })
    if (saved.scrollMode !== null && saved.scrollMode !== undefined) {
      qs.set('scrollMode', String(saved.scrollMode))
    }
    if (saved.spreadMode !== null && saved.spreadMode !== undefined) {
      qs.set('spreadMode', String(saved.spreadMode))
    }
    if (saved.rotation !== null && saved.rotation !== undefined) {
      qs.set('rotation', String(saved.rotation))
    }
    return `${API_ROUTES.viewerHtml}?${qs.toString()}`
  }

  // Keep iframe mounted for same pdfPath and send reload message so scroll & zoom survive!
  const initialSrcRef = useRef<string>('')
  if (pdfPath && pdfExists && loadedPathRef.current !== pdfPath) {
    loadedPathRef.current = pdfPath
    initialSrcRef.current = buildViewerSrc()
  }

  const applyFit = (mode: 'page-fit' | 'page-width'): void => {
    setFitMode(mode)
    const next: PersistedPdfViewState = {
      ...savedStateRef.current,
      fitMode: mode,
      scaleValue: mode,
    }
    savedStateRef.current = next
    savePersistedPdfViewState(workspace, next)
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
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'dsh-lw-synctex-keybinding', keybinding: synctexKeybinding },
      '*',
    )
  }, [synctexKeybinding])

  useEffect(() => {
    if (!syncForward) return
    iframeRef.current?.contentWindow?.postMessage(
      {
        type: 'dsh-lw-synctex-forward',
        page: syncForward.page,
        x: syncForward.x,
        y: syncForward.y,
        h: syncForward.h,
        v: syncForward.v,
        width: syncForward.width,
        height: syncForward.height,
        boxes: syncForward.boxes,
      },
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
        fitMode?: PdfFitMode
        scaleValue?: string
        scrollMode?: number | null
        spreadMode?: number | null
        rotation?: number | null
      } | null
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'dsh-lw-pdf-fit-changed' && msg.mode) {
        setFitMode(msg.mode)
        return
      }
      if (msg.type === 'dsh-lw-pdf-view-state-changed') {
        const nextFit: PdfFitMode =
          msg.fitMode === 'page-width' || msg.fitMode === 'manual' || msg.fitMode === 'page-fit'
            ? msg.fitMode
            : savedStateRef.current.fitMode
        const next: PersistedPdfViewState = {
          fitMode: nextFit,
          scaleValue: typeof msg.scaleValue === 'string' && msg.scaleValue.trim()
            ? msg.scaleValue.trim()
            : savedStateRef.current.scaleValue,
          scrollMode: msg.scrollMode !== undefined ? msg.scrollMode : savedStateRef.current.scrollMode,
          spreadMode: msg.spreadMode !== undefined ? msg.spreadMode : savedStateRef.current.spreadMode,
          rotation: msg.rotation !== undefined ? msg.rotation : savedStateRef.current.rotation,
        }
        savedStateRef.current = next
        setFitMode(nextFit)
        savePersistedPdfViewState(workspace, next)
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
        src={initialSrcRef.current || buildViewerSrc()}
        title="LaTeX PDF Preview"
      />
    </div>
  )
}
