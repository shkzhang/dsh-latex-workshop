/**
 * Serves PDF.js viewer, PDF byte streams (with Range support), HTML5 previews
 * (with injected live reload + bilingual translation + theme CSS), and static assets
 * directly on DSH's same-origin `ctx.webServer`.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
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
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.ftl': 'text/plain; charset=utf-8',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

export class PreviewServer {
  private readonly viewerDir: string
  private readonly pdfjsDir: string

  constructor(pluginRoot: string) {
    this.viewerDir = path.join(pluginRoot, 'assets', 'viewer')
    this.pdfjsDir = path.join(pluginRoot, 'assets', 'pdfjs')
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
        `<script>window.viewerTrim = 0;</script>\n<script src="build/pdf.mjs"`,
      )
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

    const injectedHead = buildHtmlPreviewHead(options.theme, options.translationEnabled, options.workspace)
    if (html.includes('</head>')) {
      html = html.replace('</head>', `${injectedHead}\n</head>`)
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
function buildPdfViewerBridgeScript(): string {
  return `
import '../../viewer.mjs';

if (typeof window.viewerTrim !== 'number') window.viewerTrim = 0;

const params = new URLSearchParams(window.location.search);
let currentPdfUrl = params.get('pdfUrl') || params.get('file') || '';
let currentTheme = params.get('theme') || 'normal';
let translationMode = params.get('translate') === '1';
let synctexKeybinding = params.get('synctex') || 'ctrl-click';
let currentFitMode = params.get('fit') || 'page-fit';
let settingScaleProgrammatically = false;
const workspace = params.get('workspace') || '';
const pdfFilePath = params.get('pdfPath') || '';

if (window.PDFViewerApplicationOptions) {
  window.PDFViewerApplicationOptions.set('defaultUrl', '');
  window.PDFViewerApplicationOptions.set('workerSrc', './build/pdf.worker.mjs');
}

function applyFitAndPaint(app, mode, forceRender) {
  if (!app || !app.pdfViewer) return false;
  if (typeof window.viewerTrim !== 'number') window.viewerTrim = 0;
  const container = document.getElementById('viewerContainer');
  if (!container || container.clientWidth < 20 || container.clientHeight < 20) return false;
  if (mode === 'page-fit' || mode === 'page-width') {
    settingScaleProgrammatically = true;
    try {
      app.pdfViewer.currentScaleValue = mode;
      const scaleSelect = document.getElementById('scaleSelect');
      if (scaleSelect && scaleSelect.value !== mode) {
        scaleSelect.value = mode;
      }
    } catch (err) {
      console.warn('[dsh-latex-workshop] Failed to apply PDF fit mode:', mode, err);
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
  const kick = (attempt) => {
    const ok = applyFitAndPaint(app, currentFitMode, true);
    const container = document.getElementById('viewerContainer');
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
  try {
    const resp = await fetch(url, { cache: 'no-store' });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const buf = await resp.arrayBuffer();
    await app.open({ data: new Uint8Array(buf), originalUrl: url });
  } catch (err) {
    console.warn('[dsh-latex-workshop] PDF ArrayBuffer open failed, falling back to URL:', err);
    await app.open({ url });
  }
}

function applyTheme(theme) {
  currentTheme = theme || 'normal';
  const viewer = document.getElementById('viewer');
  const outer = document.getElementById('outerContainer');
  if (!viewer || !outer) return;
  viewer.style.filter = '';
  outer.style.background = '';
  if (currentTheme === 'dark') {
    viewer.style.filter = 'invert(0.88) hue-rotate(180deg) contrast(0.95)';
    outer.style.background = '#18181b';
    document.documentElement.dataset.dshPdfTheme = 'dark';
  } else if (currentTheme === 'sepia') {
    viewer.style.filter = 'sepia(0.28) contrast(0.96)';
    outer.style.background = '#f4ecd8';
    document.documentElement.dataset.dshPdfTheme = 'sepia';
  } else {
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
    #dsh-pdf-translate-card .dsh-pdf-tr-math {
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
    html[data-dsh-pdf-theme="dark"] #dsh-pdf-translate-card .dsh-pdf-tr-math {
      background: #2b2e38;
      color: #fcd34d;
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
  actionBar.append(quoteBtn, sep1, noteBtn, sep2, trBtn);
  document.body.appendChild(actionBar);
  let lastQuote = { text: '', page: 0, x: 0, y: 0 };
  const hideActions = () => { actionBar.style.display = 'none'; };
  document.addEventListener('mouseup', () => {
    setTimeout(() => {
      const sel = window.getSelection ? window.getSelection() : null;
      const text = sel ? sel.toString().trim() : '';
      if (!sel || sel.rangeCount === 0 || text.length < 2) { hideActions(); return; }
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) { hideActions(); return; }
      const node = sel.anchorNode && sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
      const pageEl = node && node.closest ? node.closest('.page') : null;
      const page = pageEl ? parseInt(pageEl.getAttribute('data-page-number') || '0', 10) : 0;
      let pdfX = 0, pdfY = 0;
      if (pageEl && page) {
        const app = window.PDFViewerApplication;
        const pageView = app && app.pdfViewer && app.pdfViewer.getPageView(page - 1);
        if (pageView && pageView.viewport) {
          const pRect = pageEl.getBoundingClientRect();
          const pt = pageView.viewport.convertToPdfPoint(rect.left + rect.width / 2 - pRect.left, rect.top + rect.height / 2 - pRect.top);
          const ph = pageView.viewport.viewBox[3] - pageView.viewport.viewBox[1];
          pdfX = pt[0];
          pdfY = ph - pt[1];
        }
      }
      lastQuote = { text, page, x: pdfX, y: pdfY };
      actionBar.style.left = Math.max(8, Math.min(window.innerWidth - 246, rect.left + rect.width / 2 - 114)) + 'px';
      actionBar.style.top = Math.max(8, rect.top - 38) + 'px';
      actionBar.style.display = 'inline-flex';
    }, 10);
  });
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
      void triggerPdfTranslate({ page: lastQuote.page || 1, x: lastQuote.x, y: lastQuote.y }, lastQuote.text);
    }
    hideActions();
  });
}

function showTranslationCard(html, meta) {
  const card = document.getElementById('dsh-pdf-translate-card');
  if (!card) return;
  card.style.display = 'block';
  card.innerHTML = \`
    <div class="hdr">
      <span>PDF 翻译浮层 · \${meta || ''}</span>
      <span>
        <button id="dsh-tr-jump" type="button">跳至源码</button>
        <button id="dsh-tr-close" type="button">关闭</button>
      </span>
    </div>
    <div class="body">\${html}</div>
  \`;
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
  showTranslationCard('<span style="color:#64748b">正在通过 SyncTeX 定位并翻译当前段落…</span>', '加载中');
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
        selectedText: selectedText || '',
      }),
    });
    const data = await resp.json();
    if (!resp.ok || data.error) {
      showTranslationCard('<span style="color:#dc2626">' + (data.error || '翻译失败') + '</span>', '失败');
      return;
    }
    const meta = (data.engine || '') + (data.fallback ? ' (回退)' : '') + ' · L' + data.startLine + '-' + data.endLine;
    showTranslationCard(data.translationHtml || data.translationText || '', meta);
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

function handleSyncHighlight(msg) {
  const app = window.PDFViewerApplication;
  if (!app || !app.pdfViewer) return;
  const pageNum = Math.max(1, Number(msg.page || 1));
  app.pdfViewer.currentPageNumber = pageNum;
  setTimeout(() => {
    const pageView = app.pdfViewer.getPageView(pageNum - 1);
    if (!pageView || !pageView.div || !pageView.viewport) return;
    const pageHeight = pageView.viewport.viewBox[3] - pageView.viewport.viewBox[1];
    const pdfX = Number(msg.x || 72);
    const pdfY = pageHeight - Number(msg.y || 100);
    const [vx, vy] = pageView.viewport.convertToViewportPoint(pdfX, pdfY);
    const box = document.createElement('div');
    box.className = 'dsh-synctex-box';
    box.style.left = Math.max(4, vx - 12) + 'px';
    box.style.top = Math.max(4, vy - 12) + 'px';
    box.style.width = '220px';
    box.style.height = '26px';
    pageView.div.appendChild(box);
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => box.remove(), 2000);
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
    : (app.pdfViewer ? app.pdfViewer.currentScaleValue : 'page-fit');
  currentPdfUrl = newUrl || currentPdfUrl;
  const restore = () => {
    if (app.pdfViewer && prevScale) {
      settingScaleProgrammatically = true;
      try { app.pdfViewer.currentScaleValue = prevScale; } catch { /* ignore */ }
      setTimeout(() => { settingScaleProgrammatically = false; }, 140);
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
  const waitApp = setInterval(() => {
    const app = window.PDFViewerApplication;
    if (!app || !app.initializedPromise) return;
    clearInterval(waitApp);
    app.initializedPromise.then(() => {
      applyTheme(currentTheme);
      app.eventBus.on('pagesinit', () => {
        applyTheme(currentTheme);
        scheduleInitialPaint(app);
      });
      app.eventBus.on('scalechanging', ev => {
        if (settingScaleProgrammatically) return;
        const preset = ev && ev.presetValue;
        const nextMode = (preset === 'page-fit' || preset === 'page-width') ? preset : 'manual';
        if (nextMode !== currentFitMode) {
          currentFitMode = nextMode;
          window.parent.postMessage({ type: 'dsh-lw-pdf-fit-changed', mode: currentFitMode }, '*');
        }
      });
      const container = document.getElementById('viewerContainer');
      if (container && typeof ResizeObserver !== 'undefined') {
        let resizeRaf = 0;
        const ro = new ResizeObserver(() => {
          if (resizeRaf) cancelAnimationFrame(resizeRaf);
          resizeRaf = requestAnimationFrame(() => {
            resizeRaf = 0;
            applyFitAndPaint(app, currentFitMode, true);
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
            const sel = window.getSelection ? window.getSelection().toString() : '';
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
            window.parent.postMessage({ type: 'dsh-lw-synctex-backward', ...coords }, '*');
          }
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
    if (!translationMode) {
      const card = document.getElementById('dsh-pdf-translate-card');
      if (card) card.style.display = 'none';
    }
  } else if (msg.type === 'dsh-lw-synctex-forward') {
    handleSyncHighlight(msg);
  } else if (msg.type === 'dsh-lw-pdf-fit') {
    const mode = msg.mode === 'page-width' ? 'page-width' : 'page-fit';
    currentFitMode = mode;
    applyFitAndPaint(window.PDFViewerApplication, mode, true);
    window.parent.postMessage({ type: 'dsh-lw-pdf-fit-changed', mode: currentFitMode }, '*');
  }
});
`
}

function buildHtmlPreviewHead(theme: string, translationEnabled: boolean, workspace: string): string {
  return `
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
</style>
<script>
(function() {
  const WORKSPACE = ${JSON.stringify(workspace)};
  let translating = false;
  let translationActive = ${JSON.stringify(translationEnabled)};

  function applyTheme(t) {
    const name = t || 'normal';
    document.documentElement.classList.remove('dsh-theme-normal', 'dsh-theme-dark', 'dsh-theme-sepia');
    document.documentElement.classList.add('dsh-theme-' + name);
    document.body.classList.remove('dsh-theme-normal', 'dsh-theme-dark', 'dsh-theme-sepia');
    document.body.classList.add('dsh-theme-' + name);
  }

  async function runTranslation() {
    if (translating || !translationActive) return;
    translating = true;
    try {
      const targets = Array.from(document.querySelectorAll('h1, h2, h3, h4, p, li, figcaption'))
        .filter(el => !el.classList.contains('dsh-tr-block') && !el.dataset.dshTranslated && el.textContent && el.textContent.trim().length > 3);
      const batchSize = 6;
      for (let i = 0; i < targets.length; i += batchSize) {
        if (!translationActive) break;
        const batch = targets.slice(i, i + batchSize);
        const parts = batch.map(el => el.textContent.trim());
        const resp = await fetch('${API_ROUTES.translate}', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ parts, workspace: WORKSPACE }),
        });
        if (!resp.ok) break;
        const data = await resp.json();
        const translated = data.translatedParts || [];
        batch.forEach((el, idx) => {
          const text = translated[idx];
          if (!text || text === parts[idx]) return;
          el.dataset.dshTranslated = '1';
          const box = document.createElement('div');
          box.className = 'dsh-tr-block';
          box.textContent = text;
          if (data.fallback) {
            const b = document.createElement('span');
            b.className = 'dsh-tr-badge';
            b.textContent = '[fallback]';
            box.appendChild(b);
          }
          el.insertAdjacentElement('afterend', box);
        });
      }
    } catch (e) {
      console.warn('[dsh-latex-workshop] HTML translation error:', e);
    } finally {
      translating = false;
    }
  }

  function clearTranslation() {
    document.querySelectorAll('.dsh-tr-block').forEach(el => el.remove());
    document.querySelectorAll('[data-dsh-translated]').forEach(el => { delete el.dataset.dshTranslated; });
  }

  window.addEventListener('DOMContentLoaded', () => {
    applyTheme(${JSON.stringify(theme)});
    if (translationActive) void runTranslation();
    const actionBar = document.createElement('div');
    actionBar.id = 'dsh-html-action-bar';
    const quoteBtn = document.createElement('button');
    quoteBtn.type = 'button';
    quoteBtn.textContent = '引用到对话';
    const sep = document.createElement('span');
    sep.className = 'sep';
    const noteBtn = document.createElement('button');
    noteBtn.type = 'button';
    noteBtn.textContent = '添加备注';
    actionBar.append(quoteBtn, sep, noteBtn);
    document.body.appendChild(actionBar);
    let lastQuote = { text: '', heading: '' };
    const hideActions = () => { actionBar.style.display = 'none'; };
    const nearestHeading = (node) => {
      let el = node && node.nodeType === 1 ? node : node?.parentElement;
      while (el && el !== document.body) {
        let prev = el.previousElementSibling;
        while (prev) {
          if (/^H[1-4]$/.test(prev.tagName)) return prev.textContent.trim();
          prev = prev.previousElementSibling;
        }
        el = el.parentElement;
      }
      return '';
    };
    document.addEventListener('mouseup', () => {
      setTimeout(() => {
        const sel = window.getSelection ? window.getSelection() : null;
        const text = sel ? sel.toString().trim() : '';
        if (!sel || sel.rangeCount === 0 || text.length < 2) { hideActions(); return; }
        const rect = sel.getRangeAt(0).getBoundingClientRect();
        if (!rect || (rect.width === 0 && rect.height === 0)) { hideActions(); return; }
        lastQuote = { text, heading: nearestHeading(sel.anchorNode) };
        actionBar.style.left = Math.max(8, Math.min(window.innerWidth - 190, rect.left + rect.width / 2 - 86)) + 'px';
        actionBar.style.top = Math.max(8, rect.top - 38) + 'px';
        actionBar.style.display = 'inline-flex';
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
    noteBtn.addEventListener('mousedown', ev => {
      ev.preventDefault();
      if (lastQuote.text) {
        window.parent.postMessage({ type: 'dsh-lw-annotate', source: 'html', text: lastQuote.text, heading: lastQuote.heading }, '*');
      }
      hideActions();
    });
    document.body.addEventListener('click', ev => {
      const heading = ev.target && ev.target.closest ? ev.target.closest('h1, h2, h3, h4') : null;
      if (heading) {
        window.parent.postMessage({ type: 'dsh-lw-html-heading-click', title: heading.textContent.trim() }, '*');
      }
    });
  });

  window.addEventListener('message', ev => {
    const msg = ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'dsh-lw-theme') {
      applyTheme(msg.theme);
    } else if (msg.type === 'dsh-lw-translation-mode') {
      translationActive = Boolean(msg.enabled);
      if (translationActive) void runTranslation();
      else clearTranslation();
    } else if (msg.type === 'dsh-lw-scroll-heading' && msg.title) {
      const needle = String(msg.title).toLowerCase();
      const match = Array.from(document.querySelectorAll('h1, h2, h3, h4')).find(h => h.textContent.toLowerCase().includes(needle));
      if (match) match.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
})();
</script>`
}
