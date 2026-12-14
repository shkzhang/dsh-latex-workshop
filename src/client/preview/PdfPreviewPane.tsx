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
import { ChevronDown, ChevronUp, FolderOpen, Minus, Plus, RefreshCw } from 'lucide-react'
import { API_ROUTES } from '../../shared/routes.js'
import type { PreviewTheme, SyncTexBox } from '../../shared/types.js'
import type { SharedPdfSyncState, SyncForwardEvent } from '../api.js'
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
  page?: number | null
  scrollTop?: number | null
}

export interface PdfAnnotateRequest {
  text: string
  page?: number
  x?: number
  y?: number
}

export interface PdfTranslateRequest {
  page: number
  x: number
  y: number
  endPage?: number
  endX?: number
  endY?: number
  selectedText?: string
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
  translateHighlight?: { page: number; boxes?: SyncTexBox[]; seq: number } | null
  clearTranslateHighlightSeq?: number
  sharedPdfState?: SharedPdfSyncState | null
  instanceId?: string
  onPublishPdfState?: (state: Omit<SharedPdfSyncState, 'seq'>) => void
  lang: PluginLang
  onBuildPdf: () => void
  onReverseSync: (file: string, line: number, column: number) => void
  onQuote?: (quote: LatexQuotePayload) => void
  onQuoteSideChat?: (quote: LatexQuotePayload) => void
  onAnnotate?: (req: PdfAnnotateRequest) => void
  onTranslateRequest?: (req: PdfTranslateRequest) => void
  onRevealPdf?: (pdfPath: string) => void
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
      const page = typeof parsed.page === 'number' && Number.isInteger(parsed.page) && parsed.page >= 1
        ? parsed.page
        : null
      const scrollTop = typeof parsed.scrollTop === 'number' && Number.isFinite(parsed.scrollTop) && parsed.scrollTop >= 0
        ? Math.round(parsed.scrollTop)
        : null
      return {
        fitMode,
        scaleValue,
        scrollMode,
        spreadMode,
        rotation,
        ...(page !== null ? { page } : {}),
        ...(scrollTop !== null ? { scrollTop } : {}),
      }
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
  translateHighlight,
  clearTranslateHighlightSeq,
  sharedPdfState,
  instanceId = 'pdf',
  onPublishPdfState,
  lang,
  onBuildPdf,
  onReverseSync,
  onQuote,
  onQuoteSideChat,
  onAnnotate,
  onTranslateRequest,
  onRevealPdf,
}: PdfPreviewPaneProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const loadedPathRef = useRef<string | undefined>(undefined)
  const savedStateRef = useRef<PersistedPdfViewState>(loadPersistedPdfViewState(workspace))
  const [fitMode, setFitMode] = useState<PdfFitMode>(() => savedStateRef.current.fitMode)
  const [currentPage, setCurrentPage] = useState(1)
  const [totalPages, setTotalPages] = useState(0)
  const [pageDraft, setPageDraft] = useState('1')
  const [scalePercent, setScalePercent] = useState(100)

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
      hideToolbar: '1',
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
    if (saved.page !== null && saved.page !== undefined && saved.page >= 1) {
      qs.set('page', String(saved.page))
    }
    if (saved.scrollTop !== null && saved.scrollTop !== undefined && saved.scrollTop > 0) {
      qs.set('scrollTop', String(saved.scrollTop))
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

  const commitPageJump = (rawValue: string): void => {
    const parsed = Number.parseInt(rawValue.trim(), 10)
    if (!Number.isFinite(parsed) || parsed < 1) {
      setPageDraft(String(currentPage))
      return
    }
    const maxP = totalPages > 0 ? totalPages : parsed
    const clamped = Math.max(1, Math.min(maxP, parsed))
    setCurrentPage(clamped)
    setPageDraft(String(clamped))
    iframeRef.current?.contentWindow?.postMessage({ type: 'dsh-lw-pdf-goto-page', page: clamped }, '*')
  }

  const stepPage = (delta: -1 | 1): void => {
    iframeRef.current?.contentWindow?.postMessage({ type: 'dsh-lw-pdf-step-page', delta }, '*')
  }

  const zoomPdf = (action: 'in' | 'out'): void => {
    iframeRef.current?.contentWindow?.postMessage({ type: 'dsh-lw-pdf-zoom', action }, '*')
  }

  const revealPdf = (): void => {
    if (!pdfPath) return
    if (onRevealPdf) {
      onRevealPdf(pdfPath)
    } else {
      void latexApi.revealInFileManager(workspace, pdfPath).catch(() => {})
    }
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
    if (!translateHighlight) return
    iframeRef.current?.contentWindow?.postMessage(
      {
        type: 'dsh-lw-pdf-translate-highlight',
        page: translateHighlight.page,
        boxes: translateHighlight.boxes,
      },
      '*',
    )
  }, [translateHighlight?.seq])

  useEffect(() => {
    if (!clearTranslateHighlightSeq) return
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'dsh-lw-clear-translate-highlight' },
      '*',
    )
  }, [clearTranslateHighlightSeq])

  useEffect(() => {
    if (!sharedPdfState || sharedPdfState.sourceId === instanceId) return
    setFitMode(sharedPdfState.fitMode)
    if (typeof sharedPdfState.page === 'number' && sharedPdfState.page >= 1) {
      setCurrentPage(sharedPdfState.page)
      setPageDraft(String(sharedPdfState.page))
    }
    iframeRef.current?.contentWindow?.postMessage(
      {
        type: 'dsh-lw-pdf-sync-state',
        fitMode: sharedPdfState.fitMode,
        scaleValue: sharedPdfState.scaleValue,
        page: sharedPdfState.page,
        scrollTop: sharedPdfState.scrollTop,
      },
      '*',
    )
  }, [sharedPdfState?.seq, instanceId])

  useEffect(() => {
    const onMessage = (ev: MessageEvent): void => {
      if (ev.source !== iframeRef.current?.contentWindow) return
      const msg = ev.data as {
        type?: string
        page?: number
        endPage?: number
        scrollTop?: number
        x?: number
        y?: number
        endX?: number
        endY?: number
        selectedText?: string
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
        currentPage?: number
        totalPages?: number
        scalePercent?: number
      } | null
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'dsh-lw-pdf-page-info') {
        if (typeof msg.currentPage === 'number' && msg.currentPage >= 1) {
          setCurrentPage(msg.currentPage)
          setPageDraft(String(msg.currentPage))
        }
        if (typeof msg.totalPages === 'number' && msg.totalPages >= 0) {
          setTotalPages(msg.totalPages)
        }
        if (typeof msg.scalePercent === 'number' && msg.scalePercent > 0) {
          setScalePercent(msg.scalePercent)
        }
        return
      }
      if (msg.type === 'dsh-lw-pdf-translate-request' && onTranslateRequest) {
        onTranslateRequest({
          page: msg.page ?? 1,
          x: msg.x ?? 0,
          y: msg.y ?? 0,
          endPage: msg.endPage,
          endX: msg.endX,
          endY: msg.endY,
          selectedText: msg.selectedText ?? '',
        })
        return
      }
      if (msg.type === 'dsh-lw-pdf-reveal') {
        if (pdfPath) {
          if (onRevealPdf) onRevealPdf(pdfPath)
          else void latexApi.revealInFileManager(workspace, pdfPath).catch(() => {})
        }
        return
      }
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
          page: typeof msg.page === 'number' && msg.page >= 1 ? Math.floor(msg.page) : savedStateRef.current.page,
          scrollTop: typeof msg.scrollTop === 'number' && msg.scrollTop >= 0 ? Math.round(msg.scrollTop) : savedStateRef.current.scrollTop,
        }
        savedStateRef.current = next
        setFitMode(nextFit)
        savePersistedPdfViewState(workspace, next)
        onPublishPdfState?.({ ...next, sourceId: instanceId })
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
      if ((msg.type === 'dsh-lw-quote' || msg.type === 'dsh-lw-quote-sidechat') && msg.text) {
        const pdfName = pdfPath ? (pdfPath.split('/').pop() ?? 'PDF') : 'PDF'
        const payload: LatexQuotePayload = {
          sourceView: 'pdf',
          workspace,
          file: pdfPath,
          displayName: pdfName,
          page: msg.page || undefined,
          text: msg.text,
        }
        if (msg.type === 'dsh-lw-quote-sidechat') {
          (onQuoteSideChat ?? onQuote)?.(payload)
        } else {
          onQuote?.(payload)
        }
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
  }, [workspace, pdfPath, onReverseSync, onQuote, onQuoteSideChat, onAnnotate, onRevealPdf])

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

  const isZh = lang === 'zh'
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)
  const revealTitle = isZh
    ? (isMac ? '在 Finder 中显示 PDF' : '在文件管理器中显示 PDF')
    : (isMac ? 'Reveal PDF in Finder' : 'Reveal PDF in File Manager')

  return (
    <div className="dsh-lw-iframe-wrap">
      <div className="dsh-lw-pdf-bar">
        <div className="dsh-lw-pdf-bar-group">
          <button
            type="button"
            className="dsh-lw-pdf-bar-btn"
            onClick={revealPdf}
            title={revealTitle}
          >
            <FolderOpen size={13} />
            <span className="dsh-lw-pdf-bar-label">{isZh ? (isMac ? 'Finder' : '文件目录') : 'Finder'}</span>
          </button>
          <button
            type="button"
            className="dsh-lw-pdf-bar-btn icon"
            onClick={() => {
              iframeRef.current?.contentWindow?.postMessage({ type: 'dsh-lw-reload-pdf', url: pdfStreamUrl }, '*')
            }}
            title={isZh ? '刷新 PDF 预览' : 'Refresh PDF Preview'}
          >
            <RefreshCw size={12} />
          </button>
        </div>

        <div className="dsh-lw-pdf-bar-spacer" />

        {/* Overleaf-style Page Indicator & Jump Controls */}
        <div className="dsh-lw-pdf-page-nav" role="group" aria-label={isZh ? 'PDF 页码跳转' : 'PDF Page Navigation'}>
          <button
            type="button"
            className="dsh-lw-pdf-bar-btn icon"
            disabled={currentPage <= 1}
            onClick={() => stepPage(-1)}
            title={isZh ? '上一页' : 'Previous Page'}
          >
            <ChevronUp size={13} />
          </button>
          <input
            type="text"
            inputMode="numeric"
            className="dsh-lw-pdf-page-input"
            aria-label={isZh ? '当前页码' : 'Current Page'}
            value={pageDraft}
            onChange={ev => setPageDraft(ev.target.value.replace(/[^\d]/g, ''))}
            onKeyDown={ev => {
              if (ev.key === 'Enter') {
                commitPageJump(pageDraft)
                ev.currentTarget.blur()
              } else if (ev.key === 'Escape') {
                setPageDraft(String(currentPage))
                ev.currentTarget.blur()
              }
            }}
            onBlur={() => commitPageJump(pageDraft)}
          />
          <span className="dsh-lw-pdf-page-total">/ {totalPages || '–'}</span>
          <button
            type="button"
            className="dsh-lw-pdf-bar-btn icon"
            disabled={totalPages > 0 && currentPage >= totalPages}
            onClick={() => stepPage(1)}
            title={isZh ? '下一页' : 'Next Page'}
          >
            <ChevronDown size={13} />
          </button>
        </div>

        <span className="dsh-lw-pdf-bar-sep" />

        {/* Zoom & Fit Controls */}
        <div className="dsh-lw-pdf-bar-group" role="group" aria-label={isZh ? 'PDF 缩放控制' : 'PDF Zoom'}>
          <button
            type="button"
            className="dsh-lw-pdf-bar-btn icon"
            onClick={() => zoomPdf('out')}
            title={isZh ? '缩小' : 'Zoom Out'}
          >
            <Minus size={12} />
          </button>
          <span className="dsh-lw-pdf-zoom-pct" title={isZh ? '当前缩放比例' : 'Current Zoom'}>
            {scalePercent}%
          </span>
          <button
            type="button"
            className="dsh-lw-pdf-bar-btn icon"
            onClick={() => zoomPdf('in')}
            title={isZh ? '放大' : 'Zoom In'}
          >
            <Plus size={12} />
          </button>
          <button
            type="button"
            className={`dsh-lw-pdf-bar-btn icon ${fitMode === 'page-fit' ? 'active' : ''}`}
            title={isZh ? '适合整页' : 'Fit Page'}
            aria-pressed={fitMode === 'page-fit'}
            onClick={() => applyFit('page-fit')}
          >
            <FitPageIcon />
          </button>
          <button
            type="button"
            className={`dsh-lw-pdf-bar-btn icon ${fitMode === 'page-width' ? 'active' : ''}`}
            title={isZh ? '适合页宽' : 'Fit Width'}
            aria-pressed={fitMode === 'page-width'}
            onClick={() => applyFit('page-width')}
          >
            <FitWidthIcon active={fitMode === 'page-width'} />
          </button>
        </div>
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
