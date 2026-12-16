/**
 * Serves PDF.js viewer, PDF byte streams (with Range support), HTML5 previews
 * (with injected live reload + bilingual translation + theme CSS), and static assets
 * directly on DSH's same-origin `ctx.webServer`.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { annotateHtmlMathSources } from '../shared/latex-rich-text.js'
import { API_ROUTES, ROUTE_PREFIX } from '../shared/routes.js'

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.eps': 'application/postscript',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.ftl': 'text/plain; charset=utf-8',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.icc': 'application/vnd.iccprofile',
}

export class PreviewServer {
  private readonly viewerDir: string
  private readonly pdfjsDir: string
  private readonly katexDir: string
  private readonly libDir: string

  constructor(pluginRoot: string) {
    this.viewerDir = path.join(pluginRoot, 'assets', 'viewer')
    this.pdfjsDir = path.join(pluginRoot, 'assets', 'pdfjs')
    this.katexDir = path.join(pluginRoot, 'assets', 'katex')
    this.libDir = path.join(pluginRoot, 'lib')
  }

  serveStandaloneHtml(
    res: ServerResponse,
    options: { title?: string; theme?: string; themeTokens?: Record<string, string> } = {},
  ): void {
    const safeTitle = (options.title || 'DSH LaTeX Workshop')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
    const isDark = options.theme === 'dark'
    const darkAttr = isDark ? ' data-ds-dark-theme="true"' : ''
    const scheme = isDark ? 'dark' : 'light'
    const defaultDarkTokens: Record<string, string> = {
      '--dsw-alias-bg-base': '#16181d',
      '--dsw-alias-bg-layer-1': '#1c1f26',
      '--dsw-alias-bg-layer-2': '#252932',
      '--dsw-alias-interactive-bg-hover': 'rgba(255, 255, 255, 0.08)',
      '--dsw-alias-label-primary': '#e4e4e7',
      '--dsw-alias-label-secondary': '#a1a1aa',
      '--dsw-alias-label-tertiary': '#71717a',
      '--dsw-alias-border-l3': 'rgba(255, 255, 255, 0.1)',
      '--dsw-alias-border-l2': 'rgba(255, 255, 255, 0.18)',
      '--dsw-alias-button-primary-fill': '#f9fafb',
      '--dsw-alias-brand-primary': '#f9fafb',
      '--dsw-alias-label-primary-foreground': '#0f1115',
    }
    const defaultLightTokens: Record<string, string> = {
      '--dsw-alias-bg-base': '#ffffff',
      '--dsw-alias-bg-layer-1': '#f8fafc',
      '--dsw-alias-bg-layer-2': '#f1f5f9',
      '--dsw-alias-interactive-bg-hover': 'rgba(15, 23, 42, 0.06)',
      '--dsw-alias-label-primary': '#111827',
      '--dsw-alias-label-secondary': '#4b5563',
      '--dsw-alias-label-tertiary': '#9ca3af',
      '--dsw-alias-border-l3': 'rgba(15, 23, 42, 0.1)',
      '--dsw-alias-border-l2': 'rgba(15, 23, 42, 0.18)',
      '--dsw-alias-button-primary-fill': '#0f1115',
      '--dsw-alias-brand-primary': '#0f1115',
      '--dsw-alias-label-primary-foreground': '#ffffff',
    }
    const mergedTokens: Record<string, string> = {
      ...(isDark ? defaultDarkTokens : defaultLightTokens),
      ...(options.themeTokens ?? {}),
    }
    const tokenCssLines = Object.entries(mergedTokens)
      .filter(([k, v]) => /^--[a-zA-Z0-9_-]+$/.test(k) && typeof v === 'string' && v.trim() && !/[;{}]/.test(v))
      .map(([k, v]) => `      ${k}: ${v.trim()};`)
      .join('\n')
    const bgColor = mergedTokens['--dsw-alias-bg-base'] || (isDark ? '#16181d' : '#ffffff')
    const fgColor = mergedTokens['--dsw-alias-label-primary'] || (isDark ? '#e4e4e7' : '#111827')
    const html = `<!doctype html>
<html lang="zh-CN" data-theme="${scheme}" style="color-scheme: ${scheme};"${darkAttr}>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle}</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%230b1220'/%3E%3Crect x='9' y='11' width='22' height='26' rx='5' fill='%234f46e5'/%3E%3Crect x='33' y='11' width='22' height='26' rx='5' fill='%2310b981'/%3E%3Crect x='21' y='31' width='22' height='22' rx='5' fill='%2338bdf8'/%3E%3C/svg%3E" />
  <style id="dsh-standalone-theme-vars">
    :root {
${tokenCssLines}
    }
    html, body, #dsh-latex-standalone-root {
      margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden;
      background: var(--dsw-alias-bg-base, ${bgColor}); color: var(--dsw-alias-label-primary, ${fgColor});
    }
  </style>
</head>
<body data-theme="${scheme}"${darkAttr}>
  <div id="dsh-latex-standalone-root"></div>
  <script src="${API_ROUTES.standaloneRuntimeJs}"></script>
  <script src="${API_ROUTES.standaloneClientJs}"></script>
</body>
</html>`
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(html)
  }

  serveStandaloneBundle(kind: 'runtime' | 'client', res: ServerResponse): void {
    const fileName = kind === 'runtime' ? 'standalone-runtime.js' : 'client.js'
    const fullPath = path.join(this.libDir, fileName)
    if (!fs.existsSync(fullPath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(`${fileName} not found. Run pnpm run build first.`)
      return
    }
    const stat = fs.statSync(fullPath)
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Content-Length': String(stat.size),
      'Cache-Control': 'no-store',
    })
    pipeFileStream(res, fullPath)
  }

  servePdfStream(req: IncomingMessage, res: ServerResponse, filePath: string): void {
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('PDF not found')
      return
    }
    const stat = fs.statSync(filePath)
    const range = req.headers.range
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (m) {
        const start = m[1] ? parseInt(m[1], 10) : 0
        const end = m[2] ? parseInt(m[2], 10) : stat.size - 1
        if (start >= stat.size || end >= stat.size || start > end) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` })
          res.end()
          return
        }
        res.writeHead(206, {
          'Content-Type': 'application/pdf',
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(end - start + 1),
          'Cache-Control': 'no-store',
        })
        pipeFileStream(res, filePath, { start, end })
        return
      }
    }
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(stat.size),
      'Cache-Control': 'no-store',
    })
    pipeFileStream(res, filePath)
  }

  serveWorkspaceAsset(req: IncomingMessage, res: ServerResponse, filePath: string): void {
    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Asset not found')
      return
    }
    const ext = path.extname(filePath).toLowerCase()
    if (ext === '.pdf') {
      this.servePdfStream(req, res, filePath)
      return
    }
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'Content-Length': String(stat.size),
      'Cache-Control': 'no-store',
    })
    pipeFileStream(res, filePath)
  }

  serveViewerAsset(reqPath: string, res: ServerResponse): boolean {
    // 1. DSH custom bridge script replacing LaTeX-Workshop's VS Code viewer script
    if (reqPath === `${ROUTE_PREFIX}/viewer/out/viewer/latexworkshop.js`) {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' })
      res.end(buildPdfViewerBridgeScript())
      return true
    }

    // 2. Modified viewer.html with DSH-safe CSP and paths
    if (reqPath === API_ROUTES.viewerHtml) {
      const rawHtmlPath = path.join(this.viewerDir, 'viewer.html')
      if (!fs.existsSync(rawHtmlPath)) {
        res.writeHead(404)
        res.end('PDF.js viewer.html missing')
        return true
      }
      let html = fs.readFileSync(rawHtmlPath, 'utf-8')
      // Allow same-origin PDF.js worker, wasm, inline styles, and API calls under both dsh-app:// and http(s)://
      html = html.replace(
        /<meta http-equiv="Content-Security-Policy"[^>]*>/i,
        `<meta http-equiv="Content-Security-Policy" content="default-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' data: blob:; worker-src 'self' blob:; img-src 'self' data: blob:; connect-src 'self' ws: wss: http: https: data: blob:;">`,
      )
      // LaTeX-Workshop's patched viewer.mjs reads global `viewerTrim` inside #setScale() for page-fit/page-width/auto!
      html = html.replace(
        /<script src="build\/pdf\.mjs"/i,
        `<script defer src="${API_ROUTES.katexAssets}/katex.min.js"></script>\n<script>window.viewerTrim = 0;</script>\n<script src="build/pdf.mjs"`,
      )
      // Load KaTeX CSS after viewer.css & latexworkshop.css so KaTeX rules win cascade order
      if (html.includes('</head>')) {
        html = html.replace('</head>', () => `<link rel="stylesheet" href="${API_ROUTES.katexAssets}/katex.min.css">\n</head>`)
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' })
      res.end(html)
      return true
    }

    // 3. PDF.js build / cmaps / standard_fonts / wasm requested relative to /viewer/
    const relFromViewer = reqPath.startsWith(`${ROUTE_PREFIX}/viewer/`)
      ? reqPath.slice(`${ROUTE_PREFIX}/viewer/`.length)
      : null
    if (relFromViewer) {
      if (
        relFromViewer.startsWith('build/') ||
        relFromViewer.startsWith('cmaps/') ||
        relFromViewer.startsWith('standard_fonts/') ||
        relFromViewer.startsWith('wasm/')
      ) {
        return this.serveStaticFrom(this.pdfjsDir, relFromViewer, res)
      }
      return this.serveStaticFrom(this.viewerDir, relFromViewer, res)
    }

    const relFromPdfjs = reqPath.startsWith(`${ROUTE_PREFIX}/pdfjs/`)
      ? reqPath.slice(`${ROUTE_PREFIX}/pdfjs/`.length)
      : null
    if (relFromPdfjs) {
      return this.serveStaticFrom(this.pdfjsDir, relFromPdfjs, res)
    }

    // Also serve ../cmaps/, ../standard_fonts/, ../wasm/ relative to /viewer/viewer.html
    // so PDF.js default relative URLs always resolve cleanly even before bridge overrides.
    const relFromRoot = reqPath.startsWith(`${ROUTE_PREFIX}/`)
      ? reqPath.slice(`${ROUTE_PREFIX}/`.length)
      : null
    if (
      relFromRoot &&
      (relFromRoot.startsWith('cmaps/') ||
        relFromRoot.startsWith('standard_fonts/') ||
        relFromRoot.startsWith('wasm/'))
    ) {
      return this.serveStaticFrom(this.pdfjsDir, relFromRoot, res)
    }

    const relFromKatex = reqPath.startsWith(`${API_ROUTES.katexAssets}/`)
      ? reqPath.slice(`${API_ROUTES.katexAssets}/`.length)
      : null
    if (relFromKatex) {
      return this.serveStaticFrom(this.katexDir, relFromKatex, res)
    }

    return false
  }

  serveHtmlPreview(
    res: ServerResponse,
    options: {
      htmlPath: string
      workspace: string
      rootDir: string
      theme: string
      translationEnabled: boolean
      synctexKeybinding?: 'ctrl-click' | 'double-click'
    },
  ): void {
    if (!fs.existsSync(options.htmlPath)) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<!doctype html><html><body style="font-family:system-ui;padding:24px;color:#64748b;">HTML output not found yet. Click <b>Build HTML</b> to generate preview.</body></html>`)
      return
    }

    const htmlDir = path.dirname(options.htmlPath)
    let html = fs.readFileSync(options.htmlPath, 'utf-8')

    // Rewrite relative src/href on images/stylesheets to go through htmlAsset endpoint
    const assetBase = `${API_ROUTES.htmlAsset}?dir=${encodeURIComponent(htmlDir)}&root=${encodeURIComponent(options.rootDir)}&file=`
    html = html.replace(
      /(<(?:img|source|embed)\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi,
      (match, prefix: string, quote: string, url: string) => {
        if (/^(https?:|data:|blob:|\/dsh-latex-workshop\/)/i.test(url)) return match
        return `${prefix}${quote}${assetBase}${encodeURIComponent(url)}${quote}`
      },
    )

    // Stamp original TeX source on Pandoc <span class="math ..."> nodes before MathJax runs
    // so HTML bilingual translation can preserve & render math losslessly (even offline).
    html = annotateHtmlMathSources(html)

    const injectedHead = buildHtmlPreviewHead(
      options.theme,
      options.translationEnabled,
      options.workspace,
      options.synctexKeybinding ?? 'ctrl-click',
    )
    if (html.includes('</head>')) {
      html = html.replace('</head>', () => `${injectedHead}\n</head>`)
    } else {
      html = `${injectedHead}\n${html}`
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(html)
  }

  serveHtmlAsset(
    res: ServerResponse,
    query: URLSearchParams,
  ): void {
    const fileParam = query.get('file') ?? ''
    const dirParam = query.get('dir') ?? ''
    const rootParam = query.get('root') ?? ''
    if (!fileParam) {
      res.writeHead(400)
      res.end('Missing file parameter')
      return
    }
    const cleanFile = fileParam.split(/[?#]/)[0] ?? fileParam
    const candidates = [
      dirParam ? path.resolve(dirParam, cleanFile) : null,
      rootParam ? path.resolve(rootParam, cleanFile) : null,
    ].filter((c): c is string => Boolean(c))

    // Enforce containment within dirParam or rootParam
    const found = candidates.find(candidate => {
      const allowed = [dirParam, rootParam].filter(Boolean).some(base => {
        const rel = path.relative(path.resolve(base), candidate)
        return !rel.startsWith('..') && !path.isAbsolute(rel)
      })
      return allowed && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
    })

    if (!found) {
      res.writeHead(404)
      res.end('Asset not found')
      return
    }
    const ext = path.extname(found).toLowerCase()
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    })
    pipeFileStream(res, found)
  }

  private serveStaticFrom(baseDir: string, relPath: string, res: ServerResponse): boolean {
    const safeRel = path.posix.normalize('/' + relPath).slice(1)
    const full = path.resolve(baseDir, safeRel)
    const check = path.relative(path.resolve(baseDir), full)
    if (check.startsWith('..') || path.isAbsolute(check)) {
      res.writeHead(403)
      res.end('Forbidden')
      return true
    }
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      res.writeHead(404)
      res.end('Not found')
      return true
    }
    const ext = path.extname(full).toLowerCase()
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'Cache-Control': 'public, max-age=300',
    })
    pipeFileStream(res, full)
    return true
  }
}

function pipeFileStream(
  res: ServerResponse,
  filePath: string,
  range?: { start: number; end: number },
): void {
  const stream = range ? fs.createReadStream(filePath, range) : fs.createReadStream(filePath)
  const cleanup = (): void => {
    if (!stream.destroyed) stream.destroy()
  }
  res.once('close', cleanup)
  res.once('error', cleanup)
  stream.once('error', () => {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
    }
    if (!res.writableEnded) res.end()
    cleanup()
  })
  stream.pipe(res)
}

/**
 * Injected ES module replacing `out/viewer/latexworkshop.js` inside PDF.js viewer.html.
 * Connects PDF.js to the parent DSH React pane via window.postMessage:
 * - Preserves scroll position & zoom on live PDF reload
 * - Applies light / dark / sepia theme
 * - Renders pulsing SyncTeX forward highlight boxes
 * - Handles Ctrl/Cmd+Click & Double-Click backward SyncTeX
 * - Provides interactive PDF Translation Overlay popup (Alt+Click or toggle mode)
 */
export function buildPdfViewerBridgeScript(): string {
  return `
import '../../viewer.mjs';

if (typeof window.viewerTrim !== 'number') window.viewerTrim = 0;

const params = new URLSearchParams(window.location.search);
let currentPdfUrl = params.get('pdfUrl') || params.get('file') || '';
let currentTheme = params.get('theme') || 'normal';
let translationMode = params.get('translate') === '1';
let synctexKeybinding = params.get('synctex') || 'ctrl-click';
let currentFitMode = params.get('fit') || 'page-fit';
let currentScaleValue = params.get('scale') || (currentFitMode === 'page-width' ? 'page-width' : 'page-fit');
const parsedScrollMode = params.has('scrollMode') ? Number(params.get('scrollMode')) : NaN;
const parsedSpreadMode = params.has('spreadMode') ? Number(params.get('spreadMode')) : NaN;
const parsedRotation = params.has('rotation') ? Number(params.get('rotation')) : NaN;
const parsedInitPage = params.has('page') ? Number(params.get('page')) : NaN;
const parsedInitScrollTop = params.has('scrollTop') ? Number(params.get('scrollTop')) : NaN;
let currentScrollMode = Number.isInteger(parsedScrollMode) && parsedScrollMode >= 0 && parsedScrollMode <= 3 ? parsedScrollMode : null;
let currentSpreadMode = Number.isInteger(parsedSpreadMode) && parsedSpreadMode >= 0 && parsedSpreadMode <= 2 ? parsedSpreadMode : null;
let currentRotation = Number.isInteger(parsedRotation) && parsedRotation % 90 === 0 ? ((parsedRotation % 360) + 360) % 360 : null;
let pendingRestorePage = Number.isInteger(parsedInitPage) && parsedInitPage >= 1 ? parsedInitPage : null;
let pendingRestoreScrollTop = Number.isFinite(parsedInitScrollTop) && parsedInitScrollTop > 0 ? Math.round(parsedInitScrollTop) : null;
let settingScaleProgrammatically = false;
let suppressSelectionBarUntil = 0;
let scrollEmitTimer = null;
const workspace = params.get('workspace') || '';
const pdfFilePath = params.get('pdfPath') || '';
const hideBuiltinToolbar = params.get('hideToolbar') === '1';
const isModalPreview = params.get('modal') === '1';
let translateCardPinned = false;

function emitPdfViewState() {
  const app = window.PDFViewerApplication;
  const container = document.getElementById('viewerContainer');
  const page = app && app.pdfViewer ? Number(app.page || app.pdfViewer.currentPageNumber || 1) : 1;
  const scrollTop = container ? Math.max(0, Math.round(container.scrollTop)) : 0;
  window.parent.postMessage({
    type: 'dsh-lw-pdf-view-state-changed',
    fitMode: currentFitMode,
    scaleValue: currentScaleValue,
    scrollMode: currentScrollMode,
    spreadMode: currentSpreadMode,
    rotation: currentRotation,
    page: Math.max(1, page),
    scrollTop,
  }, '*');
}

function emitPdfPageInfo(app) {
  const targetApp = app || window.PDFViewerApplication;
  if (!targetApp || !targetApp.pdfViewer) return;
  const totalPages = Number(targetApp.pagesCount || targetApp.pdfViewer.pagesCount || 0);
  const currentPage = Number(targetApp.page || targetApp.pdfViewer.currentPageNumber || 1);
  const rawScale = Number(targetApp.pdfViewer.currentScale || 1);
  const scalePercent = Number.isFinite(rawScale) && rawScale > 0 ? Math.round(rawScale * 100) : 100;
  window.parent.postMessage({
    type: 'dsh-lw-pdf-page-info',
    currentPage: Math.max(1, currentPage),
    totalPages: Math.max(0, totalPages),
    scalePercent,
  }, '*');
}

function applyLayoutModes(app) {
  if (!app || !app.pdfViewer) return;
  settingScaleProgrammatically = true;
  try {
    if (currentScrollMode !== null && app.pdfViewer.scrollMode !== currentScrollMode) {
      app.pdfViewer.scrollMode = currentScrollMode;
    }
    if (currentSpreadMode !== null && app.pdfViewer.spreadMode !== currentSpreadMode) {
      app.pdfViewer.spreadMode = currentSpreadMode;
    }
    if (currentRotation !== null && app.pdfViewer.pagesRotation !== currentRotation) {
      app.pdfViewer.pagesRotation = currentRotation;
    }
  } catch (err) {
    console.warn('[dsh-latex-workshop] Failed to apply saved PDF layout mode:', err);
  }
  setTimeout(() => { settingScaleProgrammatically = false; }, 160);
}

if (window.PDFViewerApplicationOptions) {
  window.PDFViewerApplicationOptions.set('defaultUrl', '');
  window.PDFViewerApplicationOptions.set('workerSrc', './build/pdf.worker.mjs');
  window.PDFViewerApplicationOptions.set('cMapUrl', './cmaps/');
  window.PDFViewerApplicationOptions.set('cMapPacked', true);
  window.PDFViewerApplicationOptions.set('standardFontDataUrl', './standard_fonts/');
  window.PDFViewerApplicationOptions.set('wasmUrl', './wasm/');
  window.PDFViewerApplicationOptions.set('useSystemFonts', true);
}

function applyFitAndPaint(app, mode, forceRender, explicitScaleValue) {
  if (!app || !app.pdfViewer) return false;
  if (typeof window.viewerTrim !== 'number') window.viewerTrim = 0;
  const container = document.getElementById('viewerContainer');
  if (!container || container.clientWidth < 20 || container.clientHeight < 20) return false;
  const targetScale = explicitScaleValue
    || ((mode === 'page-fit' || mode === 'page-width') ? mode : '');
  if (targetScale) {
    settingScaleProgrammatically = true;
    try {
      app.pdfViewer.currentScaleValue = targetScale;
      const scaleSelect = document.getElementById('scaleSelect');
      if (scaleSelect && Array.from(scaleSelect.options).some(o => o.value === targetScale) && scaleSelect.value !== targetScale) {
        scaleSelect.value = targetScale;
      }
    } catch (err) {
      console.warn('[dsh-latex-workshop] Failed to apply PDF scale:', targetScale, err);
    }
    setTimeout(() => { settingScaleProgrammatically = false; }, 160);
  }
  try { app.pdfViewer.update(); } catch { /* ignore */ }
  if (forceRender && typeof app.forceRendering === 'function') {
    try { app.forceRendering(); } catch { /* ignore */ }
  }
  return true;
}

function scheduleInitialPaint(app) {
  applyLayoutModes(app);
  const targetScale = (currentFitMode === 'page-fit' || currentFitMode === 'page-width')
    ? currentFitMode
    : currentScaleValue;
  const kick = (attempt) => {
    const ok = applyFitAndPaint(app, currentFitMode, true, targetScale);
    const container = document.getElementById('viewerContainer');
    if (ok && (pendingRestorePage !== null || pendingRestoreScrollTop !== null)) {
      settingScaleProgrammatically = true;
      try {
        const total = Number(app.pagesCount || app.pdfViewer?.pagesCount || 0);
        if (pendingRestorePage !== null && total > 0) {
          app.page = Math.max(1, Math.min(total, pendingRestorePage));
        }
        if (container && pendingRestoreScrollTop !== null) {
          container.scrollTop = pendingRestoreScrollTop;
        }
      } catch { /* ignore */ }
      if (attempt >= 2) {
        pendingRestorePage = null;
        pendingRestoreScrollTop = null;
      }
      setTimeout(() => { settingScaleProgrammatically = false; }, 160);
    }
    if (container && ok) {
      container.dispatchEvent(new Event('scroll'));
    }
    if (attempt < 5) {
      setTimeout(() => kick(attempt + 1), attempt === 0 ? 40 : 120);
    }
  };
  requestAnimationFrame(() => kick(0));
}

async function openPdfSource(app, url) {
  if (!app || !url) return;
  const openOpts = {
    cMapUrl: './cmaps/',
    cMapPacked: true,
    standardFontDataUrl: './standard_fonts/',
    wasmUrl: './wasm/',
    useSystemFonts: true,
  };
  try {
    const resp = await fetch(url, { cache: 'no-store' });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const buf = await resp.arrayBuffer();
    await app.open({ ...openOpts, data: new Uint8Array(buf), originalUrl: url });
  } catch (err) {
    console.warn('[dsh-latex-workshop] PDF ArrayBuffer open failed, falling back to URL:', err);
    await app.open({ ...openOpts, url });
  }
}

function resolveEffectiveTheme(theme) {
  const t = theme || 'auto';
  if (t === 'auto') {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'normal';
  }
  return t;
}

function applyTheme(theme) {
  currentTheme = resolveEffectiveTheme(theme);
  const viewer = document.getElementById('viewer');
  const outer = document.getElementById('outerContainer');
  if (!viewer || !outer) return;
  viewer.style.filter = '';
  outer.style.background = '';
  if (currentTheme === 'dark') {
    viewer.style.filter = 'invert(0.88) hue-rotate(180deg) contrast(0.95)';
    outer.style.background = '#18181b';
    document.documentElement.style.setProperty('--body-bg-color', '#18181b');
    document.documentElement.dataset.dshPdfTheme = 'dark';
  } else if (currentTheme === 'sepia') {
    viewer.style.filter = 'sepia(0.28) contrast(0.96)';
    outer.style.background = '#f4ecd8';
    document.documentElement.style.setProperty('--body-bg-color', '#f4ecd8');
    document.documentElement.dataset.dshPdfTheme = 'sepia';
  } else {
    const lightBg = isModalPreview ? '#f6f7f9' : '#f1f5f9';
    outer.style.background = lightBg;
    document.documentElement.style.setProperty('--body-bg-color', lightBg);
    document.documentElement.dataset.dshPdfTheme = 'normal';
  }
}

function injectOverlayStyles() {
  if (document.getElementById('dsh-lw-pdf-style')) return;
  const style = document.createElement('style');
  style.id = 'dsh-lw-pdf-style';
  style.textContent = \`
    .dsh-synctex-box {
      position: absolute;
      border: 2px solid #f59e0b;
      background: rgba(245, 158, 11, 0.22);
      border-radius: 4px;
      pointer-events: none;
      z-index: 40;
      animation: dshSyncPulse 1.8s ease-out forwards;
    }
    .dsh-pdf-tr-source-box {
      position: absolute;
      pointer-events: none;
      z-index: 35;
      border-radius: 3px;
      background: rgba(245, 158, 11, 0.24);
      outline: 1.5px solid rgba(245, 158, 11, 0.85);
      box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.14);
    }
    body.dsh-pdf-tr-mode-active .page {
      cursor: pointer;
    }
    :root {
      --body-bg-color: \${isModalPreview ? '#f6f7f9' : '#f1f5f9'};
    }
    html, body, #outerContainer, #mainContainer, #viewerContainer {
      background-color: var(--body-bg-color) !important;
    }
    \${isModalPreview ? '#viewer { min-height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 14px 0; box-sizing: border-box; } .pdfViewer .page { border: none !important; margin: 4px auto !important; box-shadow: 0 2px 14px rgba(15, 23, 42, 0.12) !important; background: #ffffff; }' : '.pdfViewer .page { border: 1px solid rgba(15, 23, 42, 0.08) !important; box-shadow: 0 2px 10px rgba(15, 23, 42, 0.08); }'}
    \${hideBuiltinToolbar ? ':root { --toolbar-height: 0px !important; } .toolbar { display: none !important; } #viewerContainer { inset: 0 !important; }' : ''}
    @keyframes dshSyncPulse {
      0% { opacity: 1; transform: scale(1.03); }
      75% { opacity: 0.85; transform: scale(1); }
      100% { opacity: 0; }
    }
    #dsh-pdf-translate-card {
      position: fixed;
      right: 18px;
      bottom: 18px;
      max-width: 440px;
      max-height: 50vh;
      overflow: auto;
      z-index: 9999;
      background: #ffffff;
      color: #18181b;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.22);
      padding: 12px 14px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px;
      line-height: 1.55;
      display: none;
    }
    #dsh-pdf-translate-card .hdr {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 8px;
      font-weight: 600;
      font-size: 12px;
      color: #334155;
      border-bottom: 1px solid #e2e8f0;
      padding-bottom: 6px;
    }
    #dsh-pdf-translate-card button {
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      color: #334155;
      border-radius: 5px;
      padding: 2px 8px;
      font-size: 11px;
      cursor: pointer;
    }
    #dsh-pdf-translate-card button.pinned {
      background: rgba(76, 110, 245, 0.14);
      border-color: #4c6ef5;
      color: #3b5bdb;
      font-weight: 600;
    }
    #dsh-pdf-translate-card .dsh-pdf-tr-math {
      background: #f1f5f9;
      padding: 1px 4px;
      border-radius: 3px;
      font-family: ui-monospace, SFMono-Regular, monospace;
      font-size: 12px;
    }
    #dsh-pdf-translate-card .dsh-pdf-tr-math.katex-rendered {
      background: transparent;
      padding: 0;
      border-radius: 0;
      font-family: inherit;
      font-size: 1em;
      color: inherit;
    }
    #dsh-pdf-translate-card .dsh-pdf-tr-math.display.katex-rendered {
      display: block;
      margin: 6px 0;
      overflow-x: auto;
      overflow-y: hidden;
    }
    #dsh-pdf-translate-card .dsh-pdf-tr-code {
      background: #f1f5f9;
      padding: 1px 4px;
      border-radius: 3px;
      font-family: ui-monospace, SFMono-Regular, monospace;
      font-size: 12px;
    }
    #dsh-pdf-translate-card .dsh-pdf-tr-ref {
      color: #2563eb;
      font-weight: 500;
    }
    #dsh-pdf-translate-card .dsh-pdf-tr-p {
      margin: 0 0 8px;
    }
    #dsh-pdf-translate-card .dsh-pdf-tr-p:last-child {
      margin-bottom: 0;
    }
    #dsh-pdf-translate-card .dsh-pdf-tr-heading {
      font-weight: 650;
    }
    #dsh-pdf-translate-card .dsh-pdf-tr-raw {
      white-space: pre-wrap;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
      line-height: 1.55;
    }
    #dsh-pdf-translate-card .dsh-pdf-tr-loading {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      color: #64748b;
    }
    #dsh-pdf-translate-card .dsh-pdf-tr-spinner {
      width: 13px;
      height: 13px;
      border-radius: 50%;
      border: 2px solid rgba(96, 165, 250, 0.28);
      border-top-color: #3b82f6;
      animation: dshPdfTrSpin 0.75s linear infinite;
      flex: none;
    }
    @keyframes dshPdfTrSpin {
      to { transform: rotate(360deg); }
    }
    html[data-dsh-pdf-theme="dark"] #dsh-pdf-translate-card {
      background: #1f2128;
      color: #f4f4f5;
      border-color: rgba(148, 163, 184, 0.28);
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.48);
    }
    html[data-dsh-pdf-theme="dark"] #dsh-pdf-translate-card .hdr {
      color: #cbd5e1;
      border-bottom-color: rgba(148, 163, 184, 0.2);
    }
    html[data-dsh-pdf-theme="dark"] #dsh-pdf-translate-card button {
      background: #2b2e38;
      color: #e2e8f0;
      border-color: rgba(148, 163, 184, 0.28);
    }
    html[data-dsh-pdf-theme="dark"] #dsh-pdf-translate-card button.pinned {
      background: rgba(99, 102, 241, 0.24);
      border-color: #818cf8;
      color: #c7d2fe;
    }
    html[data-dsh-pdf-theme="dark"] #dsh-pdf-translate-card .dsh-pdf-tr-math {
      background: #2b2e38;
      color: #fcd34d;
    }
    html[data-dsh-pdf-theme="dark"] #dsh-pdf-translate-card .dsh-pdf-tr-math.katex-rendered {
      background: transparent;
      color: inherit;
    }
    html[data-dsh-pdf-theme="dark"] #dsh-pdf-translate-card .dsh-pdf-tr-code {
      background: #2b2e38;
      color: #e2e8f0;
    }
    /* Ultra-thin borderless theme-aware scrollbars inside PDF.js viewer */
    ::-webkit-scrollbar { width: 5px; height: 5px; }
    ::-webkit-scrollbar-track { background: transparent; border: none; }
    ::-webkit-scrollbar-thumb { background: rgba(148, 163, 184, 0.28); border-radius: 999px; border: none; }
    ::-webkit-scrollbar-thumb:hover { background: rgba(148, 163, 184, 0.5); }
    ::-webkit-scrollbar-corner { background: transparent; }
    #dsh-pdf-action-bar {
      position: fixed;
      z-index: 10000;
      display: none;
      align-items: center;
      gap: 2px;
      height: 30px;
      padding: 2px;
      border: 0.5px solid rgba(148, 163, 184, 0.35);
      border-radius: 999px;
      background: rgba(24, 24, 27, 0.94);
      color: #f4f4f5;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
      backdrop-filter: blur(10px);
    }
    #dsh-pdf-action-bar button {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 24px;
      padding: 0 10px;
      border: none;
      border-radius: 999px;
      background: transparent;
      color: #f4f4f5;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
    }
    #dsh-pdf-action-bar button:hover { background: #4c6ef5; color: #fff; }
    #dsh-pdf-action-bar .sep { width: 1px; height: 14px; background: rgba(148, 163, 184, 0.28); }
    .dsh-lw-iframe-ctx {
      position: fixed;
      z-index: 10050;
      min-width: 176px;
      padding: 5px;
      border-radius: 10px;
      border: 1px solid rgba(148, 163, 184, 0.28);
      background: rgba(24, 24, 27, 0.96);
      color: #f4f4f5;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.36);
      backdrop-filter: blur(12px);
      display: none;
      flex-direction: column;
      gap: 2px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 12px;
    }
    .dsh-lw-iframe-ctx button {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      width: 100%;
      padding: 5px 10px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
      white-space: nowrap;
    }
    .dsh-lw-iframe-ctx button:hover:not(:disabled) { background: rgba(76, 110, 245, 0.86); color: #fff; }
    .dsh-lw-iframe-ctx button:disabled { opacity: 0.42; cursor: not-allowed; }
    .dsh-lw-iframe-ctx .sep { height: 1px; background: rgba(148, 163, 184, 0.2); margin: 3px 6px; }
  \`;
  document.head.appendChild(style);
  const card = document.createElement('div');
  card.id = 'dsh-pdf-translate-card';
  document.body.appendChild(card);
  const actionBar = document.createElement('div');
  actionBar.id = 'dsh-pdf-action-bar';
  const quoteBtn = document.createElement('button');
  quoteBtn.type = 'button';
  quoteBtn.textContent = '引用到对话';
  const sep0 = document.createElement('span');
  sep0.className = 'sep';
  const sideQuoteBtn = document.createElement('button');
  sideQuoteBtn.type = 'button';
  sideQuoteBtn.textContent = '引用到侧边聊天';
  const sep1 = document.createElement('span');
  sep1.className = 'sep';
  const noteBtn = document.createElement('button');
  noteBtn.type = 'button';
  noteBtn.textContent = '添加备注';
  const sep2 = document.createElement('span');
  sep2.className = 'sep';
  const trBtn = document.createElement('button');
  trBtn.type = 'button';
  trBtn.textContent = '翻译';
  actionBar.append(quoteBtn, sep0, sideQuoteBtn, sep1, noteBtn, sep2, trBtn);
  document.body.appendChild(actionBar);
  let lastQuote = { text: '', page: 0, x: 0, y: 0, endPage: 0, endX: 0, endY: 0 };
  let lastSelectionTranslateAt = 0;
  const clearPdfTranslateSourceHighlights = () => {
    document.querySelectorAll('.dsh-pdf-tr-source-box').forEach(el => el.remove());
  };
  const highlightPdfClientRects = (pageEl, rects) => {
    clearPdfTranslateSourceHighlights();
    if (!pageEl || !rects || rects.length === 0) return;
    const pRect = pageEl.getBoundingClientRect();
    for (const r of rects) {
      if (!r || r.width < 2 || r.height < 2) continue;
      const box = document.createElement('div');
      box.className = 'dsh-pdf-tr-source-box';
      box.style.left = Math.max(0, r.left - pRect.left - 1) + 'px';
      box.style.top = Math.max(0, r.top - pRect.top - 1) + 'px';
      box.style.width = Math.max(8, r.width + 2) + 'px';
      box.style.height = Math.max(10, r.height + 2) + 'px';
      pageEl.appendChild(box);
    }
  };
  window.__dshClearPdfTranslateHighlights = clearPdfTranslateSourceHighlights;
  window.__dshHighlightPdfClientRects = highlightPdfClientRects;
  const convertClientPointToPdf = (clientX, clientY, fallbackPageEl) => {
    const hit = document.elementFromPoint ? document.elementFromPoint(clientX, clientY) : null;
    const pageEl = (hit && hit.closest ? hit.closest('.page') : null) || fallbackPageEl;
    if (!pageEl) return null;
    const page = parseInt(pageEl.getAttribute('data-page-number') || '0', 10);
    if (!page) return null;
    const app = window.PDFViewerApplication;
    const pageView = app && app.pdfViewer && app.pdfViewer.getPageView(page - 1);
    if (!pageView || !pageView.viewport) return null;
    const pRect = pageEl.getBoundingClientRect();
    const pt = pageView.viewport.convertToPdfPoint(clientX - pRect.left, clientY - pRect.top);
    const ph = pageView.viewport.viewBox[3] - pageView.viewport.viewBox[1];
    return { page, x: pt[0], y: ph - pt[1] };
  };
  const hideActions = () => { actionBar.style.display = 'none'; };
  document.addEventListener('mouseup', () => {
    setTimeout(() => {
      if (Date.now() < suppressSelectionBarUntil) { hideActions(); return; }
      const sel = window.getSelection ? window.getSelection() : null;
      const text = sel ? sel.toString().trim() : '';
      const minLen = translationMode ? 1 : 2;
      if (!sel || sel.rangeCount === 0 || text.length < minLen) { hideActions(); return; }
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) { hideActions(); return; }
      const node = sel.anchorNode && sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
      const pageEl = node && node.closest ? node.closest('.page') : null;
      const fallbackPage = pageEl ? parseInt(pageEl.getAttribute('data-page-number') || '0', 10) : 0;
      const clientRects = Array.from(range.getClientRects ? range.getClientRects() : [])
        .filter(r => r && r.width > 1 && r.height > 1);
      const firstRect = clientRects[0] || rect;
      const lastRect = clientRects[clientRects.length - 1] || rect;
      const startPt = convertClientPointToPdf(firstRect.left + Math.min(8, firstRect.width / 2), firstRect.top + firstRect.height / 2, pageEl)
        || convertClientPointToPdf(rect.left + rect.width / 2, rect.top + rect.height / 2, pageEl);
      const endPt = convertClientPointToPdf(lastRect.right - Math.min(8, lastRect.width / 2), lastRect.top + lastRect.height / 2, pageEl)
        || startPt;
      const page = startPt ? startPt.page : fallbackPage;
      const pdfX = startPt ? startPt.x : 0;
      const pdfY = startPt ? startPt.y : 0;
      const endPage = endPt ? endPt.page : page;
      const endX = endPt ? endPt.x : pdfX;
      const endY = endPt ? endPt.y : pdfY;
      lastQuote = { text, page, x: pdfX, y: pdfY, endPage, endX, endY };
      if (translationMode && pageEl) {
        lastSelectionTranslateAt = Date.now();
        highlightPdfClientRects(pageEl, clientRects.length > 0 ? clientRects : [rect]);
        void triggerPdfTranslate({
          page: page || 1,
          x: pdfX,
          y: pdfY,
          endPage: endPage || page || 1,
          endX,
          endY,
        }, text);
      }
      if (text.length >= 2) {
        actionBar.style.left = Math.max(8, Math.min(window.innerWidth - 360, rect.left + rect.width / 2 - 170)) + 'px';
        actionBar.style.top = Math.max(8, rect.top - 38) + 'px';
        actionBar.style.display = 'inline-flex';
      } else {
        hideActions();
      }
    }, 10);
  });
  window.__dshGetLastPdfSelTranslateAt = () => lastSelectionTranslateAt;
  document.addEventListener('mousedown', ev => {
    if (!actionBar.contains(ev.target)) hideActions();
  });
  quoteBtn.addEventListener('mousedown', ev => {
    ev.preventDefault();
    if (lastQuote.text) {
      window.parent.postMessage({ type: 'dsh-lw-quote', source: 'pdf', text: lastQuote.text, page: lastQuote.page }, '*');
    }
    hideActions();
  });
  sideQuoteBtn.addEventListener('mousedown', ev => {
    ev.preventDefault();
    if (lastQuote.text) {
      window.parent.postMessage({ type: 'dsh-lw-quote-sidechat', source: 'pdf', text: lastQuote.text, page: lastQuote.page }, '*');
    }
    hideActions();
  });
  noteBtn.addEventListener('mousedown', ev => {
    ev.preventDefault();
    if (lastQuote.text) {
      window.parent.postMessage({ type: 'dsh-lw-annotate', source: 'pdf', text: lastQuote.text, page: lastQuote.page, x: lastQuote.x, y: lastQuote.y }, '*');
    }
    hideActions();
  });
  trBtn.addEventListener('mousedown', ev => {
    ev.preventDefault();
    if (lastQuote.text) {
      const sel = window.getSelection ? window.getSelection() : null;
      if (sel && sel.rangeCount > 0) {
        const r = sel.getRangeAt(0);
        const node = sel.anchorNode && sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
        const pageEl = node && node.closest ? node.closest('.page') : null;
        const rects = Array.from(r.getClientRects ? r.getClientRects() : []).filter(b => b && b.width > 1 && b.height > 1);
        if (pageEl && rects.length > 0 && window.__dshHighlightPdfClientRects) {
          window.__dshHighlightPdfClientRects(pageEl, rects);
        }
      }
      void triggerPdfTranslate({
        page: lastQuote.page || 1,
        x: lastQuote.x,
        y: lastQuote.y,
        endPage: lastQuote.endPage || lastQuote.page || 1,
        endX: lastQuote.endX,
        endY: lastQuote.endY,
      }, lastQuote.text);
    }
    hideActions();
  });
}

function renderKatexInPdfCard(container, attempt) {
  if (!container) return;
  const nodes = container.querySelectorAll('.dsh-pdf-tr-math[data-tex]');
  if (nodes.length === 0) return;
  if (!window.katex || typeof window.katex.render !== 'function') {
    if ((attempt || 0) < 12) {
      setTimeout(() => renderKatexInPdfCard(container, (attempt || 0) + 1), 120);
    }
    return;
  }
  nodes.forEach(node => {
    const tex = node.getAttribute('data-tex') || '';
    if (!tex) return;
    const displayMode = node.getAttribute('data-display') === '1';
    try {
      window.katex.render(tex, node, {
        displayMode,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
        maxExpand: 1000,
        output: 'htmlAndMathml',
      });
      node.classList.add('katex-rendered');
    } catch {
      // Keep fallback raw LaTeX text if KaTeX cannot render a custom macro.
    }
  });
}

function showTranslationCard(html, meta, opts) {
  const card = document.getElementById('dsh-pdf-translate-card');
  if (!card) return;
  const rawLatex = opts && typeof opts.rawLatex === 'string' ? opts.rawLatex : '';
  const copyText = opts && typeof opts.copyText === 'string' ? opts.copyText : rawLatex;
  let showRaw = false;
  card.style.display = 'block';
  card.innerHTML = \`
    <div class="hdr">
      <span>PDF 翻译浮层 · \${meta || ''}</span>
      <span style="display:inline-flex;align-items:center;gap:4px;">
        \${rawLatex ? '<button id="dsh-tr-mode" type="button">源码</button>' : ''}
        \${copyText ? '<button id="dsh-tr-copy" type="button">复制</button>' : ''}
        <button id="dsh-tr-jump" type="button">跳至源码</button>
        <button id="dsh-tr-pin" type="button" class="\${translateCardPinned ? 'pinned' : ''}" title="\${translateCardPinned ? '已固定（点击取消固定）' : '固定翻译窗（点击外部不关闭）'}">\${translateCardPinned ? '已固定' : '固定'}</button>
        <button id="dsh-tr-close" type="button">关闭</button>
      </span>
    </div>
    <div class="body">\${html}</div>
  \`;
  const bodyEl = card.querySelector('.body');
  renderKatexInPdfCard(bodyEl, 0);
  const modeBtn = card.querySelector('#dsh-tr-mode');
  if (modeBtn && bodyEl && rawLatex) {
    modeBtn.onclick = () => {
      showRaw = !showRaw;
      modeBtn.textContent = showRaw ? '渲染' : '源码';
      if (showRaw) {
        bodyEl.innerHTML = '';
        const pre = document.createElement('div');
        pre.className = 'dsh-pdf-tr-raw';
        pre.textContent = rawLatex;
        bodyEl.appendChild(pre);
      } else {
        bodyEl.innerHTML = html;
        renderKatexInPdfCard(bodyEl, 0);
      }
    };
  }
  const copyBtn = card.querySelector('#dsh-tr-copy');
  if (copyBtn && copyText) {
    copyBtn.onclick = () => {
      void navigator.clipboard?.writeText(copyText).catch(() => {});
      copyBtn.textContent = '已复制';
      setTimeout(() => { copyBtn.textContent = '复制'; }, 1200);
    };
  }
  const pinBtn = card.querySelector('#dsh-tr-pin');
  if (pinBtn) {
    pinBtn.onclick = () => {
      translateCardPinned = !translateCardPinned;
      pinBtn.classList.toggle('pinned', translateCardPinned);
      pinBtn.textContent = translateCardPinned ? '已固定' : '固定';
      pinBtn.title = translateCardPinned ? '已固定（点击取消固定）' : '固定翻译窗（点击外部不关闭）';
    };
  }
  const closeBtn = card.querySelector('#dsh-tr-close');
  if (closeBtn) closeBtn.onclick = () => { card.style.display = 'none'; };
}

function getPdfCoordsFromEvent(ev) {
  const pageEl = ev.target && ev.target.closest ? ev.target.closest('.page') : null;
  if (!pageEl) return null;
  const pageNum = parseInt(pageEl.getAttribute('data-page-number') || '0', 10);
  if (!pageNum) return null;
  const app = window.PDFViewerApplication;
  const pageView = app && app.pdfViewer && app.pdfViewer.getPageView(pageNum - 1);
  if (!pageView || !pageView.viewport) return null;
  const rect = pageEl.getBoundingClientRect();
  const px = ev.clientX - rect.left;
  const py = ev.clientY - rect.top;
  const pdfPoint = pageView.viewport.convertToPdfPoint(px, py);
  const pageHeight = pageView.viewport.viewBox[3] - pageView.viewport.viewBox[1];
  // SyncTeX uses top-left origin in TeX points
  return { page: pageNum, x: pdfPoint[0], y: pageHeight - pdfPoint[1] };
}

async function triggerPdfTranslate(coords, selectedText) {
  if (!workspace || !pdfFilePath) return;
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({
      type: 'dsh-lw-pdf-translate-request',
      page: coords.page,
      x: coords.x,
      y: coords.y,
      endPage: coords.endPage,
      endX: coords.endX,
      endY: coords.endY,
      selectedText: selectedText || '',
    }, '*');
    return;
  }
  showTranslationCard('<div class="dsh-pdf-tr-loading"><span class="dsh-pdf-tr-spinner"></span><span>正在通过 SyncTeX 定位并翻译当前内容…</span></div>', '加载中');
  try {
    const resp = await fetch('${API_ROUTES.translatePdf}', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace,
        pdfFile: pdfFilePath,
        page: coords.page,
        x: coords.x,
        y: coords.y,
        endPage: coords.endPage,
        endX: coords.endX,
        endY: coords.endY,
        selectedText: selectedText || '',
      }),
    });
    const data = await resp.json();
    if (!resp.ok || data.error) {
      showTranslationCard('<span style="color:#dc2626">' + (data.error || '翻译失败') + '</span>', '失败');
      return;
    }
    const meta = (data.engine || '') + (data.fallback ? ' (回退)' : '') + ' · L' + data.startLine + '-' + data.endLine;
    showTranslationCard(data.translationHtml || data.translationText || '', meta, {
      rawLatex: data.translatedLatex || data.translationText || '',
      copyText: data.translationText || data.translatedLatex || '',
    });
    const jumpBtn = document.getElementById('dsh-tr-jump');
    if (jumpBtn) {
      jumpBtn.onclick = () => {
        window.parent.postMessage({
          type: 'dsh-lw-synctex-backward-resolved',
          file: data.sourceFile,
          line: data.startLine,
          column: 0,
        }, '*');
      };
    }
  } catch (err) {
    showTranslationCard('<span style="color:#dc2626">' + String(err) + '</span>', '错误');
  }
}

function handlePdfTranslateHighlight(msg) {
  const app = window.PDFViewerApplication;
  if (!app || !app.pdfViewer) return;
  const pageNum = Math.max(1, Number(msg.page || 1));
  const pageView = app.pdfViewer.getPageView(pageNum - 1);
  if (!pageView || !pageView.div || !pageView.viewport) return;
  if (window.__dshClearPdfTranslateHighlights) window.__dshClearPdfTranslateHighlights();
  const rawBoxes = Array.isArray(msg.boxes) ? msg.boxes : [];
  if (rawBoxes.length === 0 || typeof pageView.viewport.convertToViewportRectangle !== 'function') return;

  const viewBox = pageView.viewport.viewBox || [0, 0, 612, 792];
  const vx0 = Number(viewBox[0] || 0);
  const vy1 = Number(viewBox[3] || 792);
  const canvasWrap = pageView.div.querySelector('.canvasWrapper');
  const offsetX = canvasWrap ? canvasWrap.offsetLeft : 0;
  const offsetY = canvasWrap ? canvasWrap.offsetTop : 0;
  const domW = Math.max(40, (canvasWrap && canvasWrap.clientWidth) || pageView.div.clientWidth || 600);
  const domH = Math.max(40, (canvasWrap && canvasWrap.clientHeight) || pageView.div.clientHeight || 800);
  const vpW = Number(pageView.viewport.width || domW);
  const vpH = Number(pageView.viewport.height || domH);
  const scaleX = vpW > 0 ? domW / vpW : 1;
  const scaleY = vpH > 0 ? domH / vpH : 1;
  const pageW = Math.max(40, pageView.div.clientWidth || domW);
  const pageH = Math.max(40, pageView.div.clientHeight || domH);

  const rects = [];
  for (const b of rawBoxes) {
    const bw = Number(b.width || 0);
    const bh = Math.max(7, Number(b.height || 10));
    if (bw <= 0 && bh <= 0) continue;
    const pdfLeft = vx0 + Number(b.h || 0);
    const pdfRight = pdfLeft + Math.max(12, bw);
    const descender = Math.min(3.2, bh * 0.28);
    const pdfBottom = vy1 - (Number(b.v || 0) + descender);
    const pdfTop = vy1 - (Number(b.v || 0) - bh);
    const [rx1, ry1, rx2, ry2] = pageView.viewport.convertToViewportRectangle([pdfLeft, pdfBottom, pdfRight, pdfTop]);
    const l = offsetX + Math.min(rx1, rx2) * scaleX;
    const t = offsetY + Math.min(ry1, ry2) * scaleY;
    const w = Math.abs(rx2 - rx1) * scaleX;
    const h = Math.abs(ry2 - ry1) * scaleY;
    if (w >= 2 && h >= 2) rects.push({ l, t, r: l + w, b: t + h, h });
  }
  rects.sort((a, b) => (Math.abs(a.l - b.l) > 40 ? a.l - b.l : a.t - b.t));
  const merged = [];
  for (const rect of rects) {
    let hit = null;
    for (const g of merged) {
      const horizOverlap = Math.min(g.r, rect.r) - Math.max(g.l, rect.l);
      const sameCol = horizOverlap > 0 && Math.abs(g.l - rect.l) < 48 && Math.abs(g.r - rect.r) < 64;
      const vGap = rect.t - g.b;
      if (sameCol && vGap >= -g.lastH && vGap <= Math.max(18, g.lastH * 1.9)) {
        hit = g;
        break;
      }
    }
    if (hit) {
      hit.l = Math.min(hit.l, rect.l);
      hit.t = Math.min(hit.t, rect.t);
      hit.r = Math.max(hit.r, rect.r);
      hit.b = Math.max(hit.b, rect.b);
      hit.lastH = rect.h;
    } else {
      merged.push({ l: rect.l, t: rect.t, r: rect.r, b: rect.b, lastH: rect.h });
    }
  }
  for (const g of merged) {
    const clampedLeft = Math.max(2, Math.min(pageW - 14, g.l - 2));
    const clampedTop = Math.max(2, Math.min(pageH - 12, g.t - 1));
    const clampedWidth = Math.max(12, Math.min(pageW - clampedLeft - 2, (g.r - g.l) + 4));
    const clampedHeight = Math.max(12, Math.min(pageH - clampedTop - 2, (g.b - g.t) + 2));
    const box = document.createElement('div');
    box.className = 'dsh-pdf-tr-source-box';
    box.style.left = clampedLeft + 'px';
    box.style.top = clampedTop + 'px';
    box.style.width = clampedWidth + 'px';
    box.style.height = clampedHeight + 'px';
    pageView.div.appendChild(box);
  }
}

function handleSyncHighlight(msg) {
  const app = window.PDFViewerApplication;
  if (!app || !app.pdfViewer) return;
  const pageNum = Math.max(1, Number(msg.page || 1));
  app.pdfViewer.currentPageNumber = pageNum;
  setTimeout(() => {
    const pageView = app.pdfViewer.getPageView(pageNum - 1);
    if (!pageView || !pageView.div || !pageView.viewport) return;
    pageView.div.querySelectorAll('.dsh-synctex-box').forEach(el => el.remove());

    const viewBox = pageView.viewport.viewBox || [0, 0, 612, 792];
    const vx0 = Number(viewBox[0] || 0);
    const vy1 = Number(viewBox[3] || 792);
    const canvasWrap = pageView.div.querySelector('.canvasWrapper');
    const offsetX = canvasWrap ? canvasWrap.offsetLeft : 0;
    const offsetY = canvasWrap ? canvasWrap.offsetTop : 0;
    const domW = Math.max(40, (canvasWrap && canvasWrap.clientWidth) || pageView.div.clientWidth || 600);
    const domH = Math.max(40, (canvasWrap && canvasWrap.clientHeight) || pageView.div.clientHeight || 800);
    const vpW = Number(pageView.viewport.width || domW);
    const vpH = Number(pageView.viewport.height || domH);
    const scaleX = vpW > 0 ? domW / vpW : 1;
    const scaleY = vpH > 0 ? domH / vpH : 1;
    const pageW = Math.max(40, pageView.div.clientWidth || domW);
    const pageH = Math.max(40, pageView.div.clientHeight || domH);

    const rawBoxes = Array.isArray(msg.boxes) && msg.boxes.length > 0
      ? msg.boxes
      : (typeof msg.h === 'number' && typeof msg.v === 'number' && Number(msg.width || 0) > 0)
        ? [{ page: pageNum, h: msg.h, v: msg.v, width: Number(msg.width), height: Number(msg.height || 12) }]
        : [];

    const created = [];
    const appendBox = (left, top, width, height) => {
      const clampedLeft = Math.max(2, Math.min(pageW - 14, left));
      const clampedTop = Math.max(2, Math.min(pageH - 12, top));
      const clampedWidth = Math.max(12, Math.min(pageW - clampedLeft - 2, width));
      const clampedHeight = Math.max(12, Math.min(pageH - clampedTop - 2, height));
      const box = document.createElement('div');
      box.className = 'dsh-synctex-box';
      box.style.left = clampedLeft + 'px';
      box.style.top = clampedTop + 'px';
      box.style.width = clampedWidth + 'px';
      box.style.height = clampedHeight + 'px';
      pageView.div.appendChild(box);
      created.push(box);
    };

    if (rawBoxes.length > 0 && typeof pageView.viewport.convertToViewportRectangle === 'function') {
      const rects = [];
      for (const b of rawBoxes) {
        const bw = Number(b.width || 0);
        const bh = Math.max(7, Number(b.height || 10));
        if (bw <= 0 && bh <= 0) continue;
        const pdfLeft = vx0 + Number(b.h || 0);
        const pdfRight = pdfLeft + Math.max(12, bw);
        // SyncTeX v is baseline from top of page; H is ascender above baseline; add ~2.5pt descender padding
        const descender = Math.min(3.2, bh * 0.28);
        const pdfBottom = vy1 - (Number(b.v || 0) + descender);
        const pdfTop = vy1 - (Number(b.v || 0) - bh);
        const [rx1, ry1, rx2, ry2] = pageView.viewport.convertToViewportRectangle([pdfLeft, pdfBottom, pdfRight, pdfTop]);
        const l = offsetX + Math.min(rx1, rx2) * scaleX;
        const t = offsetY + Math.min(ry1, ry2) * scaleY;
        const w = Math.abs(rx2 - rx1) * scaleX;
        const h = Math.abs(ry2 - ry1) * scaleY;
        if (w >= 2 && h >= 2) rects.push({ l, t, r: l + w, b: t + h, h });
      }
      // Sort top-to-bottom within each column and merge contiguous line boxes into crisp block highlights
      rects.sort((a, b) => (Math.abs(a.l - b.l) > 40 ? a.l - b.l : a.t - b.t));
      const merged = [];
      for (const rect of rects) {
        let hit = null;
        for (const g of merged) {
          const horizOverlap = Math.min(g.r, rect.r) - Math.max(g.l, rect.l);
          const sameCol = horizOverlap > 0 && Math.abs(g.l - rect.l) < 42 && Math.abs(g.r - rect.r) < 56;
          const vGap = rect.t - g.b;
          if (sameCol && vGap >= -g.lastH && vGap <= Math.max(16, g.lastH * 1.75)) {
            hit = g;
            break;
          }
        }
        if (hit) {
          hit.l = Math.min(hit.l, rect.l);
          hit.t = Math.min(hit.t, rect.t);
          hit.r = Math.max(hit.r, rect.r);
          hit.b = Math.max(hit.b, rect.b);
          hit.lastH = rect.h;
        } else {
          merged.push({ l: rect.l, t: rect.t, r: rect.r, b: rect.b, lastH: rect.h });
        }
      }
      for (const g of merged) {
        appendBox(g.l - 2, g.t - 1, (g.r - g.l) + 4, (g.b - g.t) + 2);
      }
    } else {
      const pdfX = vx0 + Number(msg.h ?? msg.x ?? 72);
      const pdfY = vy1 - Number(msg.v ?? msg.y ?? 100);
      const [vx, vy] = pageView.viewport.convertToViewportPoint(pdfX, pdfY);
      const boxW = Math.min(180, Math.max(80, domW * 0.24));
      appendBox(offsetX + vx * scaleX - 4, offsetY + vy * scaleY - 12, boxW, 20);
    }

    if (created[0]) {
      created[0].scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
    setTimeout(() => created.forEach(el => el.remove()), 2200);
  }, 160);
}

async function reloadPdfPreserveScroll(newUrl) {
  const app = window.PDFViewerApplication;
  if (!app) return;
  const container = document.getElementById('viewerContainer');
  const prevTop = container ? container.scrollTop : 0;
  const prevLeft = container ? container.scrollLeft : 0;
  const prevScale = (currentFitMode === 'page-fit' || currentFitMode === 'page-width')
    ? currentFitMode
    : (app.pdfViewer ? app.pdfViewer.currentScaleValue : currentScaleValue || 'page-fit');
  const prevScrollMode = app.pdfViewer ? app.pdfViewer.scrollMode : currentScrollMode;
  const prevSpreadMode = app.pdfViewer ? app.pdfViewer.spreadMode : currentSpreadMode;
  const prevRotation = app.pdfViewer ? app.pdfViewer.pagesRotation : currentRotation;
  currentPdfUrl = newUrl || currentPdfUrl;
  const restore = () => {
    if (app.pdfViewer) {
      settingScaleProgrammatically = true;
      try {
        if (prevScrollMode !== null && prevScrollMode !== undefined) app.pdfViewer.scrollMode = prevScrollMode;
        if (prevSpreadMode !== null && prevSpreadMode !== undefined) app.pdfViewer.spreadMode = prevSpreadMode;
        if (prevRotation !== null && prevRotation !== undefined) app.pdfViewer.pagesRotation = prevRotation;
        if (prevScale) app.pdfViewer.currentScaleValue = prevScale;
      } catch { /* ignore */ }
      setTimeout(() => { settingScaleProgrammatically = false; }, 160);
    }
    if (container) {
      container.scrollTop = prevTop;
      container.scrollLeft = prevLeft;
    }
    applyTheme(currentTheme);
    try { app.pdfViewer.update(); } catch { /* ignore */ }
    if (typeof app.forceRendering === 'function') {
      try { app.forceRendering(); } catch { /* ignore */ }
    }
  };
  app.eventBus.on('pagesinit', restore, { once: true });
  await openPdfSource(app, currentPdfUrl);
}

function bootViewerBridge() {
  injectOverlayStyles();
  document.addEventListener('mousedown', ev => {
    const card = document.getElementById('dsh-pdf-translate-card');
    if (!card || card.style.display === 'none' || translateCardPinned) return;
    const target = ev.target;
    if (target instanceof Node && card.contains(target)) return;
    const actionBar = document.getElementById('dsh-pdf-action-bar');
    if (actionBar && target instanceof Node && actionBar.contains(target)) return;
    const ctxMenu = document.querySelector('.dsh-lw-iframe-ctx');
    if (ctxMenu && target instanceof Node && ctxMenu.contains(target)) return;
    card.style.display = 'none';
  }, true);
  const waitApp = setInterval(() => {
    const app = window.PDFViewerApplication;
    if (!app || !app.initializedPromise) return;
    clearInterval(waitApp);
    app.initializedPromise.then(() => {
      applyTheme(currentTheme);
      app.eventBus.on('pagesinit', () => {
        applyTheme(currentTheme);
        scheduleInitialPaint(app);
        emitPdfPageInfo(app);
      });
      app.eventBus.on('pagesloaded', () => {
        emitPdfPageInfo(app);
      });
      app.eventBus.on('pagechanging', () => {
        emitPdfPageInfo(app);
        if (!settingScaleProgrammatically) {
          emitPdfViewState();
        }
      });
      const vcForScroll = document.getElementById('viewerContainer');
      if (vcForScroll) {
        vcForScroll.addEventListener('scroll', () => {
          if (settingScaleProgrammatically) return;
          if (scrollEmitTimer) clearTimeout(scrollEmitTimer);
          scrollEmitTimer = setTimeout(() => {
            scrollEmitTimer = null;
            if (!settingScaleProgrammatically) emitPdfViewState();
          }, 260);
        }, { passive: true });
      }
      app.eventBus.on('scalechanging', ev => {
        emitPdfPageInfo(app);
        if (settingScaleProgrammatically) return;
        const preset = ev && ev.presetValue;
        const nextMode = (preset === 'page-fit' || preset === 'page-width') ? preset : 'manual';
        const nextScale = (typeof preset === 'string' && preset)
          ? preset
          : (typeof ev?.scale === 'number' && Number.isFinite(ev.scale) && ev.scale > 0
            ? String(Number(ev.scale.toFixed(4)))
            : currentScaleValue);
        const changed = nextMode !== currentFitMode || nextScale !== currentScaleValue;
        currentFitMode = nextMode;
        currentScaleValue = nextScale;
        if (changed) {
          window.parent.postMessage({ type: 'dsh-lw-pdf-fit-changed', mode: currentFitMode }, '*');
          emitPdfViewState();
        }
      });
      app.eventBus.on('scrollmodechanged', ev => {
        if (settingScaleProgrammatically) return;
        if (typeof ev?.mode === 'number' && ev.mode !== currentScrollMode) {
          currentScrollMode = ev.mode;
          emitPdfViewState();
        }
      });
      app.eventBus.on('spreadmodechanged', ev => {
        if (settingScaleProgrammatically) return;
        if (typeof ev?.mode === 'number' && ev.mode !== currentSpreadMode) {
          currentSpreadMode = ev.mode;
          emitPdfViewState();
        }
      });
      app.eventBus.on('rotationchanging', ev => {
        if (settingScaleProgrammatically) return;
        if (typeof ev?.pagesRotation === 'number' && ev.pagesRotation !== currentRotation) {
          currentRotation = ev.pagesRotation;
          emitPdfViewState();
        }
      });
      const container = document.getElementById('viewerContainer');
      if (container && typeof ResizeObserver !== 'undefined') {
        let resizeRaf = 0;
        const ro = new ResizeObserver(() => {
          if (resizeRaf) cancelAnimationFrame(resizeRaf);
          resizeRaf = requestAnimationFrame(() => {
            resizeRaf = 0;
            if (currentFitMode === 'page-fit' || currentFitMode === 'page-width') {
              applyFitAndPaint(app, currentFitMode, true);
            }
          });
        });
        ro.observe(container);
      }
      if (currentPdfUrl) {
        void openPdfSource(app, currentPdfUrl).then(() => {
          scheduleInitialPaint(app);
        }).catch(err => {
          console.error('[dsh-latex-workshop] Failed to open PDF:', err);
        });
      }
      const viewerEl = document.getElementById('viewer');
      if (viewerEl) {
        viewerEl.addEventListener('click', ev => {
          const coords = getPdfCoordsFromEvent(ev);
          if (!coords) return;
          if (ev.altKey || translationMode) {
            const lastSelAt = window.__dshGetLastPdfSelTranslateAt ? window.__dshGetLastPdfSelTranslateAt() : 0;
            if (Date.now() - lastSelAt < 260) return;
            const sel = (window.getSelection ? window.getSelection().toString() : '').trim();
            if (!sel) {
              const pageEl = ev.target && ev.target.closest ? ev.target.closest('.page') : null;
              const targetSpan = ev.target && ev.target.closest ? ev.target.closest('.textLayer span') : null;
              if (pageEl && targetSpan && window.__dshHighlightPdfClientRects) {
                const r = targetSpan.getBoundingClientRect();
                if (r.width > 2 && r.height > 2) window.__dshHighlightPdfClientRects(pageEl, [r]);
              }
            }
            void triggerPdfTranslate(coords, sel);
            return;
          }
          if (synctexKeybinding === 'ctrl-click' && (ev.ctrlKey || ev.metaKey)) {
            window.parent.postMessage({ type: 'dsh-lw-synctex-backward', ...coords }, '*');
          }
        });
        viewerEl.addEventListener('dblclick', ev => {
          const coords = getPdfCoordsFromEvent(ev);
          if (!coords) return;
          if (synctexKeybinding === 'double-click') {
            suppressSelectionBarUntil = Date.now() + 280;
            const bar = document.getElementById('dsh-pdf-action-bar');
            if (bar) bar.style.display = 'none';
            window.parent.postMessage({ type: 'dsh-lw-synctex-backward', ...coords }, '*');
          }
        });

        // Native-feeling PDF Preview Context Menu
        const pdfCtx = document.createElement('div');
        pdfCtx.className = 'dsh-lw-iframe-ctx';
        document.body.appendChild(pdfCtx);
        const hidePdfCtx = () => { pdfCtx.style.display = 'none'; };
        document.addEventListener('mousedown', ev => { if (!pdfCtx.contains(ev.target)) hidePdfCtx(); });
        document.addEventListener('keydown', ev => { if (ev.key === 'Escape') hidePdfCtx(); });
        window.addEventListener('blur', hidePdfCtx);
        viewerEl.addEventListener('contextmenu', ev => {
          ev.preventDefault();
          const coords = getPdfCoordsFromEvent(ev);
          const selText = (window.getSelection ? window.getSelection().toString() : '').trim();
          const addBtn = (label, fn, disabled) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = label;
            if (disabled) b.disabled = true;
            b.onclick = () => { hidePdfCtx(); fn(); };
            pdfCtx.appendChild(b);
          };
          const addSep = () => {
            const s = document.createElement('div');
            s.className = 'sep';
            pdfCtx.appendChild(s);
          };
          pdfCtx.innerHTML = '';
          addBtn('同步到 LaTeX 源码 (SyncTeX)', () => {
            if (coords) window.parent.postMessage({ type: 'dsh-lw-synctex-backward', ...coords }, '*');
          }, !coords);
          addBtn('复制选中内容', () => {
            if (selText) void navigator.clipboard?.writeText(selText).catch(() => {});
          }, !selText);
          addBtn(selText ? '翻译选中内容' : '翻译当前段落', () => {
            if (coords) void triggerPdfTranslate(coords, selText);
          }, !coords);
          addBtn('引用到对话', () => {
            if (selText) {
              window.parent.postMessage({ type: 'dsh-lw-quote', source: 'pdf', text: selText, page: coords ? coords.page : 1 }, '*');
            }
          }, !selText);
          addBtn('引用到侧边聊天', () => {
            if (selText) {
              window.parent.postMessage({ type: 'dsh-lw-quote-sidechat', source: 'pdf', text: selText, page: coords ? coords.page : 1 }, '*');
            }
          }, !selText);
          addBtn('添加备注', () => {
            if (selText) {
              window.parent.postMessage({
                type: 'dsh-lw-annotate',
                source: 'pdf',
                text: selText,
                page: coords ? coords.page : 1,
                x: coords ? coords.x : 0,
                y: coords ? coords.y : 0,
              }, '*');
            }
          }, !selText);
          addSep();
          addBtn('适应整页', () => {
            currentFitMode = 'page-fit';
            currentScaleValue = 'page-fit';
            applyFitAndPaint(app, 'page-fit', true, 'page-fit');
            window.parent.postMessage({ type: 'dsh-lw-pdf-fit-changed', mode: 'page-fit' }, '*');
            emitPdfViewState();
            emitPdfPageInfo(app);
          });
          addBtn('适应页宽', () => {
            currentFitMode = 'page-width';
            currentScaleValue = 'page-width';
            applyFitAndPaint(app, 'page-width', true, 'page-width');
            window.parent.postMessage({ type: 'dsh-lw-pdf-fit-changed', mode: 'page-width' }, '*');
            emitPdfViewState();
            emitPdfPageInfo(app);
          });
          addBtn('放大', () => { try { app.zoomIn(); emitPdfPageInfo(app); } catch {} });
          addBtn('缩小', () => { try { app.zoomOut(); emitPdfPageInfo(app); } catch {} });
          addSep();
          addBtn('在 Finder 中显示 PDF', () => {
            window.parent.postMessage({ type: 'dsh-lw-pdf-reveal' }, '*');
          });
          addBtn('刷新 PDF', () => { void reloadPdfPreserveScroll(currentPdfUrl); });
          pdfCtx.style.display = 'flex';
          const rect = pdfCtx.getBoundingClientRect();
          pdfCtx.style.left = Math.max(8, Math.min(ev.clientX, window.innerWidth - rect.width - 8)) + 'px';
          pdfCtx.style.top = Math.max(8, Math.min(ev.clientY, window.innerHeight - rect.height - 8)) + 'px';
        });
      }
    });
  }, 50);
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', bootViewerBridge, { once: true });
} else {
  bootViewerBridge();
}

window.addEventListener('message', ev => {
  const msg = ev.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'dsh-lw-reload-pdf') {
    void reloadPdfPreserveScroll(msg.url);
  } else if (msg.type === 'dsh-lw-theme') {
    applyTheme(msg.theme);
  } else if (msg.type === 'dsh-lw-translation-mode') {
    translationMode = Boolean(msg.enabled);
    document.body.classList.toggle('dsh-pdf-tr-mode-active', translationMode);
    if (!translationMode) {
      const card = document.getElementById('dsh-pdf-translate-card');
      if (card) card.style.display = 'none';
      if (window.__dshClearPdfTranslateHighlights) window.__dshClearPdfTranslateHighlights();
    }
  } else if (msg.type === 'dsh-lw-pdf-translate-highlight') {
    handlePdfTranslateHighlight(msg);
  } else if (msg.type === 'dsh-lw-clear-translate-highlight') {
    if (window.__dshClearPdfTranslateHighlights) window.__dshClearPdfTranslateHighlights();
  } else if (msg.type === 'dsh-lw-synctex-keybinding') {
    synctexKeybinding = msg.keybinding === 'double-click' ? 'double-click' : 'ctrl-click';
  } else if (msg.type === 'dsh-lw-synctex-forward') {
    handleSyncHighlight(msg);
  } else if (msg.type === 'dsh-lw-pdf-fit') {
    const mode = msg.mode === 'page-width' ? 'page-width' : 'page-fit';
    currentFitMode = mode;
    currentScaleValue = mode;
    applyFitAndPaint(window.PDFViewerApplication, mode, true, mode);
    window.parent.postMessage({ type: 'dsh-lw-pdf-fit-changed', mode: currentFitMode }, '*');
    emitPdfViewState();
    emitPdfPageInfo(window.PDFViewerApplication);
  } else if (msg.type === 'dsh-lw-pdf-goto-page') {
    const app = window.PDFViewerApplication;
    if (app && app.pdfViewer) {
      const total = Number(app.pagesCount || app.pdfViewer.pagesCount || 1);
      const target = Math.max(1, Math.min(total, Math.floor(Number(msg.page || 1))));
      app.page = target;
      emitPdfPageInfo(app);
    }
  } else if (msg.type === 'dsh-lw-pdf-step-page') {
    const app = window.PDFViewerApplication;
    if (app && app.pdfViewer) {
      const total = Number(app.pagesCount || app.pdfViewer.pagesCount || 1);
      const cur = Number(app.page || app.pdfViewer.currentPageNumber || 1);
      const delta = Number(msg.delta || 0);
      const target = Math.max(1, Math.min(total, cur + delta));
      app.page = target;
      emitPdfPageInfo(app);
    }
  } else if (msg.type === 'dsh-lw-pdf-sync-state') {
    const app = window.PDFViewerApplication;
    const container = document.getElementById('viewerContainer');
    if (app && app.pdfViewer) {
      settingScaleProgrammatically = true;
      try {
        if (typeof msg.fitMode === 'string') currentFitMode = msg.fitMode;
        if (typeof msg.scaleValue === 'string' && msg.scaleValue) {
          currentScaleValue = msg.scaleValue;
          if (app.pdfViewer.currentScaleValue !== msg.scaleValue) {
            app.pdfViewer.currentScaleValue = msg.scaleValue;
          }
        }
        if (typeof msg.page === 'number' && msg.page >= 1) {
          const total = Number(app.pagesCount || app.pdfViewer.pagesCount || 1);
          const clamped = Math.max(1, Math.min(total, Math.floor(msg.page)));
          if (app.page !== clamped) app.page = clamped;
        }
        if (container && typeof msg.scrollTop === 'number' && Math.abs(container.scrollTop - msg.scrollTop) > 12) {
          container.scrollTop = msg.scrollTop;
        }
        emitPdfPageInfo(app);
      } catch { /* ignore */ }
      setTimeout(() => { settingScaleProgrammatically = false; }, 180);
    }
  } else if (msg.type === 'dsh-lw-pdf-zoom') {
    const app = window.PDFViewerApplication;
    if (app) {
      try {
        if (msg.action === 'in') app.zoomIn();
        else if (msg.action === 'out') app.zoomOut();
        emitPdfPageInfo(app);
      } catch { /* ignore */ }
    }
  }
});
`
}

export function buildHtmlPreviewHead(
  theme: string,
  translationEnabled: boolean,
  workspace: string,
  synctexKeybinding: 'ctrl-click' | 'double-click' = 'ctrl-click',
): string {
  return `
<link rel="stylesheet" href="${API_ROUTES.katexAssets}/katex.min.css">
<script defer src="${API_ROUTES.katexAssets}/katex.min.js"></script>
<style id="dsh-lw-html-theme">
  :root {
    --dsh-bg: #ffffff;
    --dsh-fg: #1e293b;
    --dsh-muted: #64748b;
    --dsh-border: #e2e8f0;
    --dsh-tr-bg: #f8fafc;
    --dsh-tr-border: #3b82f6;
  }
  body.dsh-theme-dark {
    color-scheme: dark;
    --dsh-bg: #18181b;
    --dsh-fg: #e4e4e7;
    --dsh-muted: #a1a1aa;
    --dsh-border: #27272a;
    --dsh-tr-bg: #27272a;
    --dsh-tr-border: #60a5fa;
  }
  html.dsh-theme-dark {
    color-scheme: dark;
    background: #18181b;
  }
  body.dsh-theme-sepia {
    --dsh-bg: #f8f2e4;
    --dsh-fg: #3c2f23;
    --dsh-muted: #786652;
    --dsh-border: #e4d8be;
    --dsh-tr-bg: #efe6d2;
    --dsh-tr-border: #b45309;
  }
  body {
    background: var(--dsh-bg);
    color: var(--dsh-fg);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Noto Serif SC", Georgia, serif;
    max-width: 820px;
    margin: 0 auto;
    padding: 24px 28px 64px;
    line-height: 1.72;
  }
  img, figure { max-width: 100%; height: auto; }
  figure { margin: 20px auto; text-align: center; }
  figcaption { color: var(--dsh-muted); font-size: 0.9em; margin-top: 8px; }
  pre, code { background: var(--dsh-tr-bg); border-radius: 4px; padding: 2px 5px; }
  table { border-collapse: collapse; width: 100%; margin: 16px 0; }
  th, td { border: 1px solid var(--dsh-border); padding: 6px 10px; }
  .dsh-tr-block {
    margin: 6px 0 14px;
    padding: 8px 12px;
    background: var(--dsh-tr-bg);
    border-left: 3px solid var(--dsh-tr-border);
    border-radius: 0 6px 6px 0;
    font-size: 0.94em;
    color: var(--dsh-fg);
  }
  .dsh-tr-block.dsh-tr-ready {
    animation: dshTrFadeIn 220ms ease-out;
  }
  body.dsh-html-tr-mode-active h1,
  body.dsh-html-tr-mode-active h2,
  body.dsh-html-tr-mode-active h3,
  body.dsh-html-tr-mode-active h4,
  body.dsh-html-tr-mode-active h5,
  body.dsh-html-tr-mode-active h6,
  body.dsh-html-tr-mode-active p,
  body.dsh-html-tr-mode-active li,
  body.dsh-html-tr-mode-active figcaption,
  body.dsh-html-tr-mode-active blockquote,
  body.dsh-html-tr-mode-active td,
  body.dsh-html-tr-mode-active th {
    cursor: pointer;
  }
  .dsh-html-tr-source-highlight {
    background: rgba(245, 158, 11, 0.16) !important;
    outline: 1.5px solid rgba(245, 158, 11, 0.8);
    outline-offset: 3px;
    border-radius: 5px;
    transition: background 0.18s ease, outline-color 0.18s ease;
  }
  .dsh-html-tr-sel-box {
    position: absolute;
    pointer-events: none;
    z-index: 40;
    border-radius: 3px;
    background: rgba(245, 158, 11, 0.28);
    outline: 1.5px solid rgba(245, 158, 11, 0.85);
  }
  @keyframes dshTrFadeIn {
    from { opacity: 0.45; transform: translateY(-2px); }
    to { opacity: 1; transform: translateY(0); }
  }
  .dsh-tr-block.dsh-tr-loading {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 9px 12px;
    border-left-style: dashed;
    border-left-color: var(--dsh-tr-border);
    opacity: 0.92;
  }
  .dsh-tr-loading-hdr {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 12px;
    color: var(--dsh-muted);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }
  .dsh-tr-spinner {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 2px solid color-mix(in srgb, var(--dsh-tr-border) 28%, transparent);
    border-top-color: var(--dsh-tr-border);
    animation: dshTrSpin 0.75s linear infinite;
    flex: none;
  }
  .dsh-tr-skeleton-line {
    height: 10px;
    border-radius: 999px;
    background: linear-gradient(
      90deg,
      color-mix(in srgb, var(--dsh-muted) 16%, transparent) 25%,
      color-mix(in srgb, var(--dsh-tr-border) 26%, transparent) 50%,
      color-mix(in srgb, var(--dsh-muted) 16%, transparent) 75%
    );
    background-size: 220% 100%;
    animation: dshTrShimmer 1.35s ease-in-out infinite;
  }
  @keyframes dshTrSpin {
    to { transform: rotate(360deg); }
  }
  @keyframes dshTrShimmer {
    0% { background-position: 120% 0; }
    100% { background-position: -120% 0; }
  }
  .dsh-tr-block .dsh-tr-math-display,
  .dsh-tr-block .katex-display,
  .dsh-tr-block mjx-container[display="true"] {
    display: block;
    max-width: 100%;
    overflow-x: auto;
    overflow-y: hidden;
    margin: 6px 0;
  }
  .dsh-tr-block .katex {
    font-size: 1.02em;
  }
  .dsh-tr-block a {
    color: var(--dsh-tr-border);
    text-decoration: none;
  }
  .dsh-tr-block a:hover {
    text-decoration: underline;
  }
  .dsh-tr-badge {
    font-size: 10px;
    color: var(--dsh-muted);
    margin-left: 6px;
  }
  h1, h2, h3, h4 { cursor: pointer; }
  /* Ultra-thin borderless theme-aware scrollbars */
  ::-webkit-scrollbar { width: 5px; height: 5px; }
  ::-webkit-scrollbar-track { background: transparent; border: none; }
  ::-webkit-scrollbar-thumb { background: rgba(148, 163, 184, 0.28); border-radius: 999px; border: none; }
  ::-webkit-scrollbar-thumb:hover { background: rgba(148, 163, 184, 0.5); }
  ::-webkit-scrollbar-corner { background: transparent; }
  #dsh-html-action-bar {
    position: fixed;
    z-index: 10000;
    display: none;
    align-items: center;
    gap: 2px;
    height: 30px;
    padding: 2px;
    border: 0.5px solid rgba(148, 163, 184, 0.35);
    border-radius: 999px;
    background: rgba(24, 24, 27, 0.94);
    color: #f4f4f5;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28);
    backdrop-filter: blur(10px);
  }
  #dsh-html-action-bar button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 10px;
    border: none;
    border-radius: 999px;
    background: transparent;
    color: #f4f4f5;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }
  #dsh-html-action-bar button:hover { background: #4c6ef5; color: #fff; }
  #dsh-html-action-bar .sep { width: 1px; height: 14px; background: rgba(148, 163, 184, 0.28); }
  #dsh-html-ctx-menu {
    position: fixed;
    z-index: 10050;
    min-width: 176px;
    padding: 5px;
    border-radius: 10px;
    border: 1px solid rgba(148, 163, 184, 0.28);
    background: rgba(24, 24, 27, 0.96);
    color: #f4f4f5;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.34);
    backdrop-filter: blur(12px);
    display: none;
    flex-direction: column;
    gap: 2px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 12px;
  }
  #dsh-html-ctx-menu button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 5px 10px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
    white-space: nowrap;
  }
  #dsh-html-ctx-menu button:hover:not(:disabled) { background: rgba(76, 110, 245, 0.86); color: #fff; }
  #dsh-html-ctx-menu button:disabled { opacity: 0.42; cursor: not-allowed; }
  #dsh-html-ctx-menu .sep { height: 1px; background: rgba(148, 163, 184, 0.2); margin: 3px 6px; }
  .dsh-lw-html-sync-flash {
    border-radius: 6px;
    animation: dshLwHtmlSyncPulse 1.5s ease-out;
  }
  @keyframes dshLwHtmlSyncPulse {
    0% { background: rgba(76, 110, 245, 0.28); box-shadow: 0 0 0 3px rgba(76, 110, 245, 0.32); }
    45% { background: rgba(76, 110, 245, 0.16); box-shadow: 0 0 0 2px rgba(76, 110, 245, 0.2); }
    100% { background: transparent; box-shadow: 0 0 0 0 transparent; }
  }
</style>
<script>
(function() {
  const WORKSPACE = ${JSON.stringify(workspace)};
  let translating = false;
  let translationRunId = 0;
  let translationActive = ${JSON.stringify(translationEnabled)};
  let translationPending = [];
  const translationInFlight = new Set();
  const translationControllers = new Set();
  let urgentBatchCount = 0;
  let viewportReprioritizeTimer = null;
  let synctexKeybinding = ${JSON.stringify(synctexKeybinding)};
  let suppressSelectionBarUntil = 0;

  function normSync(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFKC')
      .replace(/[^\\p{L}\\p{N}\\s]+/gu, ' ')
      .replace(/\\s+/g, ' ')
      .trim();
  }

  function cleanElementText(el) {
    if (!el) return '';
    const clone = el.cloneNode(true);
    if (clone.querySelectorAll) {
      clone.querySelectorAll('.dsh-tr-block, .dsh-tr-badge').forEach(n => n.remove());
    }
    return (clone.textContent || '').replace(/\\s+/g, ' ').trim();
  }

  function scoreSyncText(queryRaw, candidateRaw) {
    const q = normSync(queryRaw);
    const c = normSync(candidateRaw);
    if (!q || !c) return 0;
    if (q === c) return 1.0;
    const qc = q.replace(/\\s+/g, '');
    const cc = c.replace(/\\s+/g, '');
    const shorter = qc.length <= cc.length ? qc : cc;
    const longer = qc.length > cc.length ? qc : cc;
    if (shorter.length >= 8 && longer.includes(shorter)) {
      return 0.86 + 0.12 * (shorter.length / Math.max(1, longer.length));
    }
    const qw = new Set(q.split(' ').filter(w => w.length >= 2));
    const cw = new Set(c.split(' ').filter(w => w.length >= 2));
    let wCommon = 0;
    qw.forEach(w => { if (cw.has(w)) wCommon++; });
    const wDice = (qw.size + cw.size) ? (2 * wCommon) / (qw.size + cw.size) : 0;
    const wContain = qw.size >= 3 ? wCommon / qw.size : 0;

    const toBi = (s) => {
      const set = new Set();
      if (s.length < 2) { if (s) set.add(s); return set; }
      for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
      return set;
    };
    const qb = toBi(qc);
    const cb = toBi(cc);
    let bCommon = 0;
    qb.forEach(b => { if (cb.has(b)) bCommon++; });
    const bDice = (qb.size + cb.size) ? (2 * bCommon) / (qb.size + cb.size) : 0;
    const bContain = qb.size >= 6 ? bCommon / qb.size : 0;

    return Math.min(0.85, Math.max(wDice * 0.65 + bDice * 0.35, wContain * 0.78, bContain * 0.74));
  }

  function flashSyncedElement(el) {
    if (!el || typeof el.scrollIntoView !== 'function') return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('dsh-lw-html-sync-flash');
    void el.offsetWidth;
    el.classList.add('dsh-lw-html-sync-flash');
    setTimeout(() => { el.classList.remove('dsh-lw-html-sync-flash'); }, 1550);
  }

  function findHeadingElement(title) {
    if (!title) return null;
    const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'));
    let best = null;
    let bestScore = 0;
    for (const h of headings) {
      const s = scoreSyncText(title, cleanElementText(h));
      if (s > bestScore) {
        bestScore = s;
        best = h;
      }
    }
    return bestScore >= 0.45 ? best : null;
  }

  function collectBlocksInSection(headingEl) {
    const allBlocks = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, figcaption, td, th, blockquote, pre, dt, dd'))
      .filter(el => !el.classList.contains('dsh-tr-block') && !el.closest('.dsh-tr-block'));
    if (!headingEl) return allBlocks;
    const idx = allBlocks.indexOf(headingEl);
    if (idx < 0) return allBlocks;
    const level = parseInt(headingEl.tagName.slice(1), 10) || 6;
    const scoped = [headingEl];
    for (let i = idx + 1; i < allBlocks.length; i++) {
      const el = allBlocks[i];
      if (/^H[1-6]$/.test(el.tagName)) {
        const nextLevel = parseInt(el.tagName.slice(1), 10) || 6;
        if (nextLevel <= level) break;
      }
      scoped.push(el);
    }
    return scoped;
  }

  function syncHtmlToTarget(target) {
    if (!target || typeof target !== 'object') return;
    // 1. Exact ID / label match
    if (target.label) {
      const byId = document.getElementById(target.label);
      if (byId) { flashSyncedElement(byId); return; }
      const normLbl = String(target.label).toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (normLbl.length >= 4) {
        const loose = Array.from(document.querySelectorAll('[id]')).find(
          el => String(el.id || '').toLowerCase().replace(/[^a-z0-9]+/g, '') === normLbl,
        );
        if (loose) { flashSyncedElement(loose); return; }
      }
    }

    const headingEl = target.heading ? findHeadingElement(target.heading) : null;
    // 2. Direct heading line
    if (target.isHeading && headingEl) {
      flashSyncedElement(headingEl);
      return;
    }

    // 3. Best matching block in section scope, then full document
    const queries = [];
    if (target.lineText && String(target.lineText).trim().length >= 4) queries.push(String(target.lineText).trim());
    if (target.paragraphText && String(target.paragraphText).trim().length >= 4 && target.paragraphText !== target.lineText) {
      queries.push(String(target.paragraphText).trim());
    }

    const pickBest = (elements) => {
      let best = null;
      let bestScore = 0;
      for (const el of elements) {
        const txt = cleanElementText(el);
        if (txt.length < 3) continue;
        let score = 0;
        for (let i = 0; i < queries.length; i++) {
          const w = i === 0 ? 1.0 : 0.94;
          const s = scoreSyncText(queries[i], txt) * w;
          if (s > score) score = s;
        }
        if (score > bestScore) {
          bestScore = score;
          best = el;
        }
      }
      return best ? { el: best, score: bestScore } : null;
    };

    if (queries.length > 0) {
      if (headingEl) {
        const scopedHit = pickBest(collectBlocksInSection(headingEl));
        if (scopedHit && scopedHit.score >= 0.34) {
          flashSyncedElement(scopedHit.el);
          return;
        }
      }
      const globalHit = pickBest(collectBlocksInSection(null));
      if (globalHit && globalHit.score >= 0.4) {
        flashSyncedElement(globalHit.el);
        return;
      }
    }

    // 4. Fallback to heading or proportional scroll
    if (headingEl) {
      flashSyncedElement(headingEl);
      return;
    }
    if (typeof target.lineRatio === 'number' && Number.isFinite(target.lineRatio)) {
      const ratio = Math.max(0, Math.min(1, target.lineRatio));
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      window.scrollTo({ top: Math.round(maxScroll * ratio), behavior: 'smooth' });
    }
  }

  function extractSentenceAtClick(ev, blockEl) {
    try {
      let node = null;
      let offset = 0;
      if (document.caretPositionFromPoint) {
        const pos = document.caretPositionFromPoint(ev.clientX, ev.clientY);
        if (pos) { node = pos.offsetNode; offset = pos.offset; }
      } else if (document.caretRangeFromPoint) {
        const range = document.caretRangeFromPoint(ev.clientX, ev.clientY);
        if (range) { node = range.startContainer; offset = range.startOffset; }
      }
      if (node && node.nodeType === 3 && node.textContent && (!blockEl || blockEl.contains(node))) {
        const full = node.textContent;
        const left = full.slice(0, offset);
        const right = full.slice(offset);
        const lBoundary = Math.max(left.lastIndexOf('.'), left.lastIndexOf('!'), left.lastIndexOf('?'), left.lastIndexOf('。'), left.lastIndexOf('！'), left.lastIndexOf('？'));
        const rMatch = /[.!?。！？]/.exec(right);
        const start = lBoundary >= 0 ? lBoundary + 1 : Math.max(0, offset - 70);
        const end = rMatch ? offset + rMatch.index + 1 : Math.min(full.length, offset + 90);
        const sentence = full.slice(start, end).replace(/\\s+/g, ' ').trim();
        if (sentence.length >= 6) return sentence.slice(0, 220);
      }
    } catch { /* ignore */ }
    return '';
  }

  function applyTheme(t) {
    let name = t || 'auto';
    if (name === 'auto') {
      name = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'normal';
    }
    document.documentElement.classList.remove('dsh-theme-normal', 'dsh-theme-dark', 'dsh-theme-sepia');
    document.documentElement.classList.add('dsh-theme-' + name);
    document.body.classList.remove('dsh-theme-normal', 'dsh-theme-dark', 'dsh-theme-sepia');
    document.body.classList.add('dsh-theme-' + name);
  }

  function stripMathDelims(raw) {
    const t = String(raw || '').trim();
    if (t.startsWith('$$') && t.endsWith('$$') && t.length >= 4) return { tex: t.slice(2, -2).trim(), display: true };
    if (t.startsWith('\\\\[') && t.endsWith('\\\\]') && t.length >= 4) return { tex: t.slice(2, -2).trim(), display: true };
    if (t.startsWith('\\\\(') && t.endsWith('\\\\)') && t.length >= 4) return { tex: t.slice(2, -2).trim(), display: false };
    if (t.startsWith('$') && t.endsWith('$') && t.length >= 2) return { tex: t.slice(1, -1).trim(), display: false };
    return { tex: t, display: false };
  }

  function isMathElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    if (tag === 'mjx-container' || tag === 'math') return true;
    if (tag === 'script' && /^math\\/tex/i.test(el.getAttribute('type') || '')) return true;
    if (el.classList && (
      el.classList.contains('math') ||
      el.classList.contains('MathJax') ||
      el.classList.contains('MathJax_Display') ||
      el.classList.contains('katex') ||
      el.classList.contains('katex-display')
    )) return true;
    return false;
  }

  function isPreservedInlineElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    if (tag === 'code') return true;
    if (tag === 'a' && (el.hasAttribute('data-reference') || el.hasAttribute('data-reference-type') || el.classList.contains('citation'))) return true;
    if (el.classList && el.classList.contains('citation')) return true;
    return false;
  }

  function extractTexFromMathElement(el) {
    let tex = el.getAttribute && el.getAttribute('data-dsh-tex') ? el.getAttribute('data-dsh-tex') : '';
    let display = Boolean(
      (el.classList && (el.classList.contains('display') || el.classList.contains('MathJax_Display') || el.classList.contains('katex-display'))) ||
      el.getAttribute('display') === 'true' ||
      el.getAttribute('display') === 'block' ||
      (el.tagName && el.tagName.toLowerCase() === 'script' && /mode\\s*=\\s*display/i.test(el.getAttribute('type') || ''))
    );
    if (!tex && el.querySelector) {
      const ann = el.querySelector('annotation[encoding="application/x-tex"]');
      if (ann && ann.textContent) tex = ann.textContent.trim();
    }
    if (!tex && el.querySelector) {
      const sc = el.querySelector('script[type^="math/tex"]');
      if (sc && sc.textContent) {
        tex = sc.textContent.trim();
        if (/mode\\s*=\\s*display/i.test(sc.getAttribute('type') || '')) display = true;
      }
    }
    if (!tex && window.MathJax && window.MathJax.startup && window.MathJax.startup.document && typeof window.MathJax.startup.document.getMathItemsWithin === 'function') {
      try {
        const items = window.MathJax.startup.document.getMathItemsWithin(el);
        if (items && items.length > 0 && items[0].math) {
          tex = String(items[0].math).trim();
          if (typeof items[0].display === 'boolean') display = items[0].display;
        }
      } catch {
        // Ignore MathJax lookup errors.
      }
    }
    if (!tex) {
      const raw = (el.textContent || '').trim();
      if (/^(?:\\$|\\\\\\(|\\\\\\[)/.test(raw)) {
        const parsed = stripMathDelims(raw);
        tex = parsed.tex;
        display = display || parsed.display;
      }
    }
    return { tex, display };
  }

  function hasRenderedMathVisual(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    if (tag === 'mjx-container') return true;
    if (el.classList && (el.classList.contains('katex') || el.classList.contains('MathJax'))) return true;
    return Boolean(el.querySelector && el.querySelector('mjx-container, .katex, .MathJax, svg'));
  }

  function stripCloneIds(node) {
    if (!node || node.nodeType !== 1) return node;
    if (node.hasAttribute && node.hasAttribute('id')) node.removeAttribute('id');
    if (node.querySelectorAll) {
      node.querySelectorAll('[id]').forEach(child => child.removeAttribute('id'));
    }
    return node;
  }

  function extractTranslatablePayload(el) {
    const placeholders = [];
    let out = '';

    function protectTextNode(rawText) {
      const re = /\\$\\$([\\s\\S]+?)\\$\\$|\\\\\\[([\\s\\S]+?)\\\\\\]|\\\\\\(([\\s\\S]+?)\\\\\\)|(?<!\\\\)\\$(?!\\s|\\$)([^$\\n]+?)(?<!\\s)\\$(?!\\d|\\$)/g;
      let last = 0;
      let m;
      while ((m = re.exec(rawText)) !== null) {
        if (m.index > last) out += rawText.slice(last, m.index);
        const raw = m[0];
        const parsed = stripMathDelims(raw);
        const idx = placeholders.length;
        placeholders.push({ kind: 'math', tex: parsed.tex, display: parsed.display, sourceNode: null });
        out += '[[M' + idx + ']]';
        last = m.index + raw.length;
      }
      if (last < rawText.length) out += rawText.slice(last);
    }

    function walk(node) {
      if (!node) return;
      if (node.nodeType === 3) {
        protectTextNode(node.nodeValue || '');
        return;
      }
      if (node.nodeType !== 1) return;
      if (node.classList && (node.classList.contains('dsh-tr-block') || node.classList.contains('dsh-tr-badge'))) return;
      if (isMathElement(node)) {
        const info = extractTexFromMathElement(node);
        const idx = placeholders.length;
        placeholders.push({
          kind: 'math',
          tex: info.tex,
          display: info.display,
          sourceNode: node,
        });
        out += '[[M' + idx + ']]';
        return;
      }
      if (isPreservedInlineElement(node)) {
        const idx = placeholders.length;
        placeholders.push({ kind: 'node', sourceNode: node });
        out += '[[R' + idx + ']]';
        return;
      }
      const tag = node.tagName ? node.tagName.toLowerCase() : '';
      if (tag === 'script' || tag === 'style') return;
      for (const child of Array.from(node.childNodes)) {
        walk(child);
      }
    }

    walk(el);
    const text = out.replace(/\\s+/g, ' ').trim();
    const proseOnly = text.replace(/\\[\\[[MR]\\d+\\]\\]/g, '').replace(/[\\s\\d.,;:!?()\\[\\]{}+\\-*/=<>|]+/g, '');
    return { text, placeholders, hasProse: proseOnly.length > 2 };
  }

  function renderMathSpan(tex, display) {
    const span = document.createElement('span');
    span.className = display ? 'dsh-tr-math-display' : 'dsh-tr-math-inline';
    if (window.katex && typeof window.katex.render === 'function' && tex) {
      try {
        window.katex.render(tex, span, {
          displayMode: Boolean(display),
          throwOnError: false,
          strict: 'ignore',
          trust: false,
          maxExpand: 1000,
          output: 'htmlAndMathml',
        });
        return { node: span, needsMathJax: false };
      } catch {
        // Fall through to MathJax / raw text.
      }
    }
    span.className = display ? 'math display' : 'math inline';
    span.textContent = display ? '\\\\[' + tex + '\\\\]' : '\\\\(' + tex + '\\\\)';
    return { node: span, needsMathJax: true };
  }

  function appendTextWithInlineMath(container, segment) {
    if (!segment) return false;
    let needsMathJax = false;
    const re = /\\$\\$([\\s\\S]+?)\\$\\$|\\\\\\[([\\s\\S]+?)\\\\\\]|\\\\\\(([\\s\\S]+?)\\\\\\)|(?<!\\\\)\\$(?!\\s|\\$)([^$\\n]+?)(?<!\\s)\\$(?!\\d|\\$)/g;
    let last = 0;
    let m;
    while ((m = re.exec(segment)) !== null) {
      if (m.index > last) container.appendChild(document.createTextNode(segment.slice(last, m.index)));
      const parsed = stripMathDelims(m[0]);
      const rendered = renderMathSpan(parsed.tex, parsed.display);
      container.appendChild(rendered.node);
      if (rendered.needsMathJax) needsMathJax = true;
      last = m.index + m[0].length;
    }
    if (last < segment.length) {
      container.appendChild(document.createTextNode(segment.slice(last)));
    }
    return needsMathJax;
  }

  function renderTranslatedIntoBlock(box, translatedText, placeholders) {
    let needsMathJax = false;
    const tokenRe = /(?:\\[\\s*\\[|【\\s*【|\\[\\s*【|【\\s*\\[)\\s*([MRmr])\\s*_?\\s*(\\d+)\\s*(?:\\]\\s*\\]|】\\s*】|】\\s*\\]|\\]\\s*】)/g;
    let last = 0;
    let m;
    while ((m = tokenRe.exec(translatedText)) !== null) {
      if (m.index > last) {
        if (appendTextWithInlineMath(box, translatedText.slice(last, m.index))) needsMathJax = true;
      }
      const idx = parseInt(m[2], 10);
      const ph = idx >= 0 && idx < placeholders.length ? placeholders[idx] : null;
      if (!ph) {
        box.appendChild(document.createTextNode(m[0]));
      } else if (ph.kind === 'node' && ph.sourceNode) {
        box.appendChild(stripCloneIds(ph.sourceNode.cloneNode(true)));
      } else if (ph.kind === 'math') {
        if (ph.sourceNode && hasRenderedMathVisual(ph.sourceNode)) {
          box.appendChild(stripCloneIds(ph.sourceNode.cloneNode(true)));
        } else if (ph.tex) {
          const rendered = renderMathSpan(ph.tex, ph.display);
          box.appendChild(rendered.node);
          if (rendered.needsMathJax) needsMathJax = true;
        } else if (ph.sourceNode) {
          box.appendChild(stripCloneIds(ph.sourceNode.cloneNode(true)));
          needsMathJax = true;
        }
      }
      last = m.index + m[0].length;
    }
    if (last < translatedText.length) {
      if (appendTextWithInlineMath(box, translatedText.slice(last))) needsMathJax = true;
    }
    if (needsMathJax && window.MathJax && typeof window.MathJax.typesetPromise === 'function') {
      void window.MathJax.typesetPromise([box]).catch(() => {});
    }
  }

  async function waitForMathReady() {
    const waiters = [];
    if (window.MathJax && window.MathJax.startup && window.MathJax.startup.promise) {
      waiters.push(window.MathJax.startup.promise.catch(() => {}));
    }
    if (waiters.length === 0) return;
    await Promise.race([
      Promise.all(waiters),
      new Promise(resolve => setTimeout(resolve, 1500)),
    ]);
  }

  function createTranslationLoadingBlock(el) {
    const box = document.createElement('div');
    box.className = 'dsh-tr-block dsh-tr-loading';
    box.setAttribute('aria-busy', 'true');
    const hdr = document.createElement('div');
    hdr.className = 'dsh-tr-loading-hdr';
    const spinner = document.createElement('span');
    spinner.className = 'dsh-tr-spinner';
    const label = document.createElement('span');
    label.textContent = '正在翻译…';
    hdr.append(spinner, label);
    box.appendChild(hdr);
    const len = (el.textContent || '').trim().length;
    const lineCount = len > 240 ? 3 : len > 90 ? 2 : 1;
    const widths = ['92%', '84%', '62%'];
    for (let i = 0; i < lineCount; i++) {
      const bar = document.createElement('div');
      bar.className = 'dsh-tr-skeleton-line';
      bar.style.width = widths[i] || '70%';
      box.appendChild(bar);
    }
    return box;
  }

  function pickNextTranslationBatch(batchSize, viewportOnly) {
    const vh = window.innerHeight || 800;
    const inView = [];
    const below = [];
    const above = [];
    for (const item of translationPending) {
      if (item.done || translationInFlight.has(item)) continue;
      if (!item.el || !item.el.isConnected || item.el.dataset.dshTranslated) {
        item.done = true;
        continue;
      }
      const rect = item.el.getBoundingClientRect ? item.el.getBoundingClientRect() : null;
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        below.push({ item, dist: Number.MAX_SAFE_INTEGER });
      } else if (rect.bottom > 0 && rect.top < vh) {
        inView.push({ item, dist: rect.top });
      } else if (rect.top >= vh) {
        below.push({ item, dist: rect.top });
      } else {
        above.push({ item, dist: Math.abs(rect.bottom) });
      }
    }
    inView.sort((a, b) => a.dist - b.dist);
    if (inView.length > 0) {
      return inView.slice(0, batchSize).map(x => x.item);
    }
    if (viewportOnly) return [];
    below.sort((a, b) => a.dist - b.dist);
    above.sort((a, b) => a.dist - b.dist);
    return [...below, ...above].slice(0, batchSize).map(x => x.item);
  }

  function mutatePreservingScrollAbove(el, fn) {
    const rectBefore = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    const isAbove = Boolean(rectBefore && rectBefore.bottom < 0);
    const prevHeight = isAbove ? document.documentElement.scrollHeight : 0;
    const res = fn();
    if (isAbove) {
      const delta = document.documentElement.scrollHeight - prevHeight;
      if (delta !== 0) window.scrollBy(0, delta);
    }
    return res;
  }

  function removeLoadingPlaceholders() {
    document.querySelectorAll('.dsh-tr-block.dsh-tr-loading').forEach(el => el.remove());
  }

  async function translateBatch(batch, runId) {
    if (!batch.length || !translationActive || runId !== translationRunId) return false;
    batch.forEach(item => translationInFlight.add(item));
    const parts = batch.map(item => item.payload.text);
    const placeholders = batch.map(item => {
      const nextEl = item.el.nextElementSibling;
      if (nextEl && nextEl.classList.contains('dsh-tr-loading')) {
        return nextEl;
      }
      return mutatePreservingScrollAbove(item.el, () => {
        const ph = createTranslationLoadingBlock(item.el);
        item.el.insertAdjacentElement('afterend', ph);
        return ph;
      });
    });
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (controller) translationControllers.add(controller);
    try {
      const resp = await fetch('${API_ROUTES.translate}', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parts, workspace: WORKSPACE }),
        signal: controller ? controller.signal : undefined,
      });
      if (!translationActive || runId !== translationRunId || !resp.ok) {
        placeholders.forEach(ph => ph && ph.remove());
        return false;
      }
      const data = await resp.json();
      if (!translationActive || runId !== translationRunId) {
        placeholders.forEach(ph => ph && ph.remove());
        return false;
      }
      const translated = data.translatedParts || [];
      batch.forEach((item, idx) => {
        const box = placeholders[idx];
        const text = translated[idx];
        item.done = true;
        if (!text || text === parts[idx]) {
          if (box && box.isConnected) {
            mutatePreservingScrollAbove(item.el, () => box.remove());
          }
          return;
        }
        item.el.dataset.dshTranslated = '1';
        mutatePreservingScrollAbove(item.el, () => {
          const targetBox = box && box.isConnected ? box : document.createElement('div');
          targetBox.className = 'dsh-tr-block dsh-tr-ready';
          targetBox.removeAttribute('aria-busy');
          targetBox.innerHTML = '';
          renderTranslatedIntoBlock(targetBox, text, item.payload.placeholders);
          if (data.fallback) {
            const b = document.createElement('span');
            b.className = 'dsh-tr-badge';
            b.textContent = '[fallback]';
            targetBox.appendChild(b);
          }
          if (!targetBox.isConnected) {
            item.el.insertAdjacentElement('afterend', targetBox);
          }
        });
      });
      return true;
    } catch (err) {
      placeholders.forEach(ph => ph && ph.remove());
      if (err && err.name === 'AbortError') return false;
      console.warn('[dsh-latex-workshop] HTML translation batch error:', err);
      return false;
    } finally {
      if (controller) translationControllers.delete(controller);
      batch.forEach(item => translationInFlight.delete(item));
    }
  }

  async function triggerViewportPriorityBatch(runId) {
    if (!translationActive || !translating || runId !== translationRunId || urgentBatchCount > 0) return;
    const urgentBatch = pickNextTranslationBatch(4, true);
    if (urgentBatch.length === 0) return;
    urgentBatchCount++;
    try {
      const ok = await translateBatch(urgentBatch, runId);
      if (!ok && translationActive && runId === translationRunId) {
        urgentBatch.forEach(item => { item.done = true; });
      }
    } finally {
      urgentBatchCount--;
      if (translationActive && translating && runId === translationRunId) {
        const moreVisible = pickNextTranslationBatch(1, true);
        if (moreVisible.length > 0) {
          void triggerViewportPriorityBatch(runId);
        }
      }
    }
  }

  function scheduleViewportReprioritize() {
    if (!translationActive || !translating) return;
    if (viewportReprioritizeTimer !== null) clearTimeout(viewportReprioritizeTimer);
    viewportReprioritizeTimer = setTimeout(() => {
      viewportReprioritizeTimer = null;
      if (translationActive && translating) {
        void triggerViewportPriorityBatch(translationRunId);
      }
    }, 120);
  }

  async function runTranslation() {
    if (translating || !translationActive) return;
    const runId = ++translationRunId;
    translating = true;
    try {
      await waitForMathReady();
      if (!translationActive || runId !== translationRunId) return;
      const rawTargets = Array.from(document.querySelectorAll('h1, h2, h3, h4, p, li, figcaption'))
        .filter(el => !el.classList.contains('dsh-tr-block') && !el.dataset.dshTranslated && el.textContent && el.textContent.trim().length > 3);
      translationPending = rawTargets
        .map(el => ({ el, payload: extractTranslatablePayload(el), done: false }))
        .filter(item => item.payload.hasProse);
      const batchSize = 4;
      let consecutiveFailures = 0;
      while (translationActive && runId === translationRunId) {
        const batch = pickNextTranslationBatch(batchSize, false);
        if (batch.length === 0) {
          if (translationInFlight.size > 0) {
            await new Promise(resolve => setTimeout(resolve, 120));
            continue;
          }
          break;
        }
        const ok = await translateBatch(batch, runId);
        if (!ok) {
          if (!translationActive || runId !== translationRunId) break;
          batch.forEach(item => { item.done = true; });
          consecutiveFailures++;
          if (consecutiveFailures >= 3) {
            // Avoid tight retry loop on repeated server/network failures
            break;
          }
          continue;
        }
        consecutiveFailures = 0;
      }
    } catch (e) {
      console.warn('[dsh-latex-workshop] HTML translation error:', e);
    } finally {
      if (runId === translationRunId) {
        removeLoadingPlaceholders();
        translating = false;
      }
    }
  }

  function clearTranslation() {
    translationRunId++;
    translating = false;
    urgentBatchCount = 0;
    if (viewportReprioritizeTimer !== null) {
      clearTimeout(viewportReprioritizeTimer);
      viewportReprioritizeTimer = null;
    }
    translationControllers.forEach(c => { try { c.abort(); } catch {} });
    translationControllers.clear();
    translationInFlight.clear();
    translationPending = [];
    document.querySelectorAll('.dsh-tr-block').forEach(el => el.remove());
    document.querySelectorAll('[data-dsh-translated]').forEach(el => { delete el.dataset.dshTranslated; });
  }

  window.addEventListener('scroll', scheduleViewportReprioritize, { passive: true });
  window.addEventListener('resize', scheduleViewportReprioritize, { passive: true });

  window.addEventListener('DOMContentLoaded', () => {
    applyTheme(${JSON.stringify(theme)});
    document.body.classList.toggle('dsh-html-tr-mode-active', translationActive);
    if (translationActive) void runTranslation();
    let lastHtmlSelTranslateAt = 0;
    const clearHtmlTranslateHighlights = () => {
      document.querySelectorAll('.dsh-html-tr-source-highlight').forEach(el => el.classList.remove('dsh-html-tr-source-highlight'));
      document.querySelectorAll('.dsh-html-tr-sel-box').forEach(el => el.remove());
    };
    const highlightHtmlRangeRects = (range) => {
      clearHtmlTranslateHighlights();
      if (!range || typeof range.getClientRects !== 'function') return;
      const rects = Array.from(range.getClientRects()).filter(r => r && r.width > 1 && r.height > 1);
      for (const r of rects) {
        const box = document.createElement('div');
        box.className = 'dsh-html-tr-sel-box';
        box.style.left = (r.left + window.scrollX - 1) + 'px';
        box.style.top = (r.top + window.scrollY - 1) + 'px';
        box.style.width = (r.width + 2) + 'px';
        box.style.height = (r.height + 2) + 'px';
        document.body.appendChild(box);
      }
    };
    const extractLatexSourceFromFragment = (root) => {
      const clone = root.cloneNode(true);
      if (clone.querySelectorAll) {
        clone.querySelectorAll('.dsh-tr-block, .dsh-tr-badge').forEach(n => n.remove());
        clone.querySelectorAll('.katex-display, mjx-container[display="true"], .math.display').forEach(node => {
          const ann = node.querySelector && node.querySelector('annotation[encoding="application/x-tex"]');
          const tex = ann ? ann.textContent.trim() : '';
          if (tex) node.replaceWith(document.createTextNode(' $$' + tex + '$$ '));
        });
        clone.querySelectorAll('.katex, mjx-container, .math.inline').forEach(node => {
          const ann = node.querySelector && node.querySelector('annotation[encoding="application/x-tex"]');
          const tex = ann ? ann.textContent.trim() : '';
          if (tex) node.replaceWith(document.createTextNode(' $' + tex + '$ '));
        });
      }
      return (clone.textContent || '').replace(/\\s+/g, ' ').trim();
    };
    const requestHtmlBlockTranslate = (text, heading, kindLabel) => {
      const cleaned = String(text || '').trim();
      if (!cleaned) return;
      const sourceLabel = heading ? ('HTML · ' + heading) : (kindLabel || 'HTML');
      window.parent.postMessage({
        type: 'dsh-lw-html-translate-request',
        text: cleaned,
        sourceLabel,
      }, '*');
    };
    window.__dshClearHtmlTranslateHighlights = clearHtmlTranslateHighlights;
    const actionBar = document.createElement('div');
    actionBar.id = 'dsh-html-action-bar';
    const quoteBtn = document.createElement('button');
    quoteBtn.type = 'button';
    quoteBtn.textContent = '引用到对话';
    const sep0 = document.createElement('span');
    sep0.className = 'sep';
    const sideQuoteBtn = document.createElement('button');
    sideQuoteBtn.type = 'button';
    sideQuoteBtn.textContent = '引用到侧边聊天';
    const sep = document.createElement('span');
    sep.className = 'sep';
    const noteBtn = document.createElement('button');
    noteBtn.type = 'button';
    noteBtn.textContent = '添加备注';
    const sepTr = document.createElement('span');
    sepTr.className = 'sep';
    const trBtn = document.createElement('button');
    trBtn.type = 'button';
    trBtn.textContent = '翻译';
    actionBar.append(quoteBtn, sep0, sideQuoteBtn, sep, noteBtn, sepTr, trBtn);
    document.body.appendChild(actionBar);
    let lastQuote = { text: '', heading: '', latexText: '' };
    const hideActions = () => { actionBar.style.display = 'none'; };
    const nearestHeading = (node) => {
      let el = node && node.nodeType === 1 ? node : node?.parentElement;
      if (el && /^H[1-6]$/.test(el.tagName)) return cleanElementText(el);
      const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6'));
      let best = '';
      for (const h of headings) {
        if (!el) break;
        const rel = h.compareDocumentPosition(el);
        if (rel & Node.DOCUMENT_POSITION_FOLLOWING) {
          best = cleanElementText(h);
        } else {
          break;
        }
      }
      return best;
    };
    const emitHtmlSyncAnchor = (ev) => {
      let el = ev.target && ev.target.closest
        ? ev.target.closest('.dsh-tr-block, h1, h2, h3, h4, h5, h6, p, li, figcaption, td, th, blockquote, pre, dt, dd')
        : null;
      if (el && el.classList.contains('dsh-tr-block')) {
        let prev = el.previousElementSibling;
        while (prev && prev.classList.contains('dsh-tr-block')) {
          prev = prev.previousElementSibling;
        }
        if (prev) el = prev;
      }
      if (!el) return false;
      const blockText = cleanElementText(el).slice(0, 380);
      const clickedSentence = el.contains(ev.target) ? extractSentenceAtClick(ev, el) : '';
      const idEl = el.id ? el : (el.closest ? el.closest('[id]') : null);
      const rect = el.getBoundingClientRect();
      const docHeight = Math.max(1, document.documentElement.scrollHeight);
      const docRatio = Math.max(0, Math.min(1, (window.scrollY + rect.top) / docHeight));
      const anchor = {
        tagName: el.tagName,
        elementId: idEl ? idEl.id : undefined,
        heading: nearestHeading(el) || undefined,
        clickedSentence: clickedSentence || undefined,
        blockText: blockText || undefined,
        docRatio,
      };
      window.parent.postMessage({ type: 'dsh-lw-html-sync-backward', anchor }, '*');
      return true;
    };
    document.addEventListener('mouseup', () => {
      setTimeout(() => {
        if (Date.now() < suppressSelectionBarUntil) { hideActions(); return; }
        const sel = window.getSelection ? window.getSelection() : null;
        const text = sel ? sel.toString().trim() : '';
        const minLen = translationActive ? 1 : 2;
        if (!sel || sel.rangeCount === 0 || text.length < minLen) { hideActions(); return; }
        const range = sel.getRangeAt(0);
        const rect = range.getBoundingClientRect();
        if (!rect || (rect.width === 0 && rect.height === 0)) { hideActions(); return; }
        const heading = nearestHeading(sel.anchorNode);
        let latexText = text;
        try {
          const frag = range.cloneContents();
          const wrap = document.createElement('div');
          wrap.appendChild(frag);
          const extracted = extractLatexSourceFromFragment(wrap);
          if (extracted) latexText = extracted;
        } catch { /* fallback to plain selection text */ }
        lastQuote = { text, heading, latexText };
        if (translationActive) {
          lastHtmlSelTranslateAt = Date.now();
          highlightHtmlRangeRects(range);
          requestHtmlBlockTranslate(latexText, heading, 'HTML 选区');
        }
        if (text.length >= 2) {
          actionBar.style.left = Math.max(8, Math.min(window.innerWidth - 360, rect.left + rect.width / 2 - 170)) + 'px';
          actionBar.style.top = Math.max(8, rect.top - 38) + 'px';
          actionBar.style.display = 'inline-flex';
        } else {
          hideActions();
        }
      }, 10);
    });
    document.addEventListener('mousedown', ev => {
      if (!actionBar.contains(ev.target)) hideActions();
    });
    quoteBtn.addEventListener('mousedown', ev => {
      ev.preventDefault();
      if (lastQuote.text) {
        window.parent.postMessage({ type: 'dsh-lw-quote', source: 'html', text: lastQuote.text, heading: lastQuote.heading }, '*');
      }
      hideActions();
    });
    sideQuoteBtn.addEventListener('mousedown', ev => {
      ev.preventDefault();
      if (lastQuote.text) {
        window.parent.postMessage({ type: 'dsh-lw-quote-sidechat', source: 'html', text: lastQuote.text, heading: lastQuote.heading }, '*');
      }
      hideActions();
    });
    noteBtn.addEventListener('mousedown', ev => {
      ev.preventDefault();
      if (lastQuote.text) {
        window.parent.postMessage({ type: 'dsh-lw-annotate', source: 'html', text: lastQuote.text, heading: lastQuote.heading }, '*');
      }
      hideActions();
    });
    trBtn.addEventListener('mousedown', ev => {
      ev.preventDefault();
      if (lastQuote.text) {
        const sel = window.getSelection ? window.getSelection() : null;
        if (sel && sel.rangeCount > 0) highlightHtmlRangeRects(sel.getRangeAt(0));
        requestHtmlBlockTranslate(lastQuote.latexText || lastQuote.text, lastQuote.heading, 'HTML 选区');
      }
      hideActions();
    });
    document.body.addEventListener('click', ev => {
      if (actionBar.contains(ev.target)) return;
      if (synctexKeybinding === 'ctrl-click' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        emitHtmlSyncAnchor(ev);
        return;
      }
      if (translationActive) {
        if (Date.now() - lastHtmlSelTranslateAt < 260) return;
        const sel = window.getSelection ? window.getSelection() : null;
        if (sel && sel.toString().trim().length > 0) return;
        let blockEl = ev.target && ev.target.closest
          ? ev.target.closest('h1, h2, h3, h4, h5, h6, p, li, figcaption, blockquote, td, th, dd, dt')
          : null;
        if (blockEl && blockEl.classList.contains('dsh-tr-block')) {
          blockEl = blockEl.previousElementSibling;
        }
        if (blockEl) {
          clearHtmlTranslateHighlights();
          blockEl.classList.add('dsh-html-tr-source-highlight');
          const extracted = extractLatexSourceFromFragment(blockEl);
          if (extracted) {
            requestHtmlBlockTranslate(extracted, nearestHeading(blockEl), 'HTML 段落');
            return;
          }
        }
      }
      const heading = ev.target && ev.target.closest ? ev.target.closest('h1, h2, h3, h4') : null;
      if (heading && !ev.ctrlKey && !ev.metaKey && synctexKeybinding !== 'double-click') {
        window.parent.postMessage({ type: 'dsh-lw-html-heading-click', title: cleanElementText(heading) }, '*');
      }
    });
    document.body.addEventListener('dblclick', ev => {
      if (actionBar.contains(ev.target)) return;
      if (synctexKeybinding === 'double-click') {
        suppressSelectionBarUntil = Date.now() + 280;
        hideActions();
        emitHtmlSyncAnchor(ev);
      }
    });

    // Native-feeling HTML Preview Context Menu
    const htmlCtx = document.createElement('div');
    htmlCtx.id = 'dsh-html-ctx-menu';
    document.body.appendChild(htmlCtx);
    const hideHtmlCtx = () => { htmlCtx.style.display = 'none'; };
    document.addEventListener('mousedown', ev => { if (!htmlCtx.contains(ev.target)) hideHtmlCtx(); });
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape') hideHtmlCtx(); });
    window.addEventListener('blur', hideHtmlCtx);
    document.body.addEventListener('contextmenu', ev => {
      ev.preventDefault();
      hideActions();
      const sel = window.getSelection ? window.getSelection() : null;
      const selText = sel ? sel.toString().trim() : '';
      const heading = nearestHeading(sel && sel.rangeCount > 0 ? sel.anchorNode : ev.target);
      htmlCtx.innerHTML = '';
      const addBtn = (label, fn, disabled) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        if (disabled) b.disabled = true;
        b.onclick = () => { hideHtmlCtx(); fn(); };
        htmlCtx.appendChild(b);
      };
      const addSep = () => {
        const s = document.createElement('div');
        s.className = 'sep';
        htmlCtx.appendChild(s);
      };
      addBtn('同步到 LaTeX / PDF', () => { emitHtmlSyncAnchor(ev); });
      addBtn(selText ? '翻译选中内容' : '翻译当前段落', () => {
        if (selText) {
          if (sel && sel.rangeCount > 0) highlightHtmlRangeRects(sel.getRangeAt(0));
          requestHtmlBlockTranslate(selText, heading, 'HTML 选区');
        } else {
          const blockEl = ev.target && ev.target.closest
            ? ev.target.closest('h1, h2, h3, h4, h5, h6, p, li, figcaption, blockquote, td, th, dd, dt')
            : null;
          if (blockEl) {
            clearHtmlTranslateHighlights();
            blockEl.classList.add('dsh-html-tr-source-highlight');
            requestHtmlBlockTranslate(extractLatexSourceFromFragment(blockEl), heading, 'HTML 段落');
          }
        }
      });
      addBtn('复制选中内容', () => {
        if (selText) void navigator.clipboard?.writeText(selText).catch(() => {});
      }, !selText);
      addBtn('引用到对话', () => {
        if (selText) window.parent.postMessage({ type: 'dsh-lw-quote', source: 'html', text: selText, heading }, '*');
      }, !selText);
      addBtn('引用到侧边聊天', () => {
        if (selText) window.parent.postMessage({ type: 'dsh-lw-quote-sidechat', source: 'html', text: selText, heading }, '*');
      }, !selText);
      addBtn('添加备注', () => {
        if (selText) window.parent.postMessage({ type: 'dsh-lw-annotate', source: 'html', text: selText, heading }, '*');
      }, !selText);
      addSep();
      const hasInline = document.querySelectorAll('.dsh-tr-block').length > 0;
      addBtn(hasInline ? '清除整页内嵌翻译' : '整页内嵌双语翻译', () => {
        if (hasInline) {
          clearTranslation();
        } else {
          translationActive = true;
          void runTranslation();
        }
      });
      addBtn('刷新 HTML 预览', () => { window.location.reload(); });
      htmlCtx.style.display = 'flex';
      const rect = htmlCtx.getBoundingClientRect();
      htmlCtx.style.left = Math.max(8, Math.min(ev.clientX, window.innerWidth - rect.width - 8)) + 'px';
      htmlCtx.style.top = Math.max(8, Math.min(ev.clientY, window.innerHeight - rect.height - 8)) + 'px';
    });
  });

  window.addEventListener('message', ev => {
    const msg = ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'dsh-lw-theme') {
      applyTheme(msg.theme);
    } else if (msg.type === 'dsh-lw-translation-mode') {
      translationActive = Boolean(msg.enabled);
      document.body.classList.toggle('dsh-html-tr-mode-active', translationActive);
      if (translationActive) {
        void runTranslation();
      } else {
        clearTranslation();
        if (window.__dshClearHtmlTranslateHighlights) window.__dshClearHtmlTranslateHighlights();
      }
    } else if (msg.type === 'dsh-lw-clear-translate-highlight') {
      if (window.__dshClearHtmlTranslateHighlights) window.__dshClearHtmlTranslateHighlights();
    } else if (msg.type === 'dsh-lw-synctex-keybinding') {
      synctexKeybinding = msg.keybinding === 'double-click' ? 'double-click' : 'ctrl-click';
    } else if (msg.type === 'dsh-lw-sync-to-html' && msg.target) {
      syncHtmlToTarget(msg.target);
      scheduleViewportReprioritize();
    } else if (msg.type === 'dsh-lw-scroll-heading' && msg.title) {
      const match = findHeadingElement(msg.title);
      if (match) {
        flashSyncedElement(match);
        scheduleViewportReprioritize();
      }
    }
  });
})();
</script>`
}
