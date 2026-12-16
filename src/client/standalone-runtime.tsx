/**
 * Minimal standalone browser runtime (~218 KB) for popped-out LaTeX Workbench windows.
 * Provides React 18 + ReactDOM + `window.__ModuleLoader__` so the existing `lib/client.js`
 * bundle executes directly without duplicating CodeMirror / KaTeX / UI code.
 * Supports live DSH theme token sync, single-instance focus, AI orb focus-back to DSH,
 * and cross-window Quote-to-Composer / Quote-to-SideChat relay.
 */
import * as React from 'react'
import * as ReactJsxRuntime from 'react/jsx-runtime'
import { createRoot } from 'react-dom/client'
import { API_ROUTES } from '../shared/routes.js'
import type {
  ExternalQuoteRelayPayload,
  HostThemeSnapshot,
  SideChatProviderId,
  StandaloneWindowBounds,
} from '../shared/types.js'
import type { PluginLang } from './i18n.js'

interface StandaloneClientExports {
  LatexWorkbench?: React.ComponentType<{
    workspace?: string
    sessionId?: string
    surface: 'tab' | 'sidebar' | 'standalone'
    lang: PluginLang
    availableSideChats?: SideChatProviderId[]
    onFocusComposer?: () => void
    onQuoteToComposer?: (quote: ExternalQuoteRelayPayload) => boolean
    onQuoteToSideChat?: (quote: ExternalQuoteRelayPayload, provider?: SideChatProviderId) => boolean
  }>
  LATEX_WORKSHOP_CSS?: string
}

declare global {
  interface Window {
    __ModuleLoader__?: {
      load: (def: { id: string; factory: (req: (id: string) => unknown) => unknown }) => void
    }
    __DSH_LATEX_STANDALONE_EXPORTS__?: StandaloneClientExports
    __DSH_LATEX_STANDALONE_HOOKS__?: {
      onHostTheme?: (theme: HostThemeSnapshot) => void
      onHostCapabilities?: (providers: SideChatProviderId[]) => void
      onFocusStandalone?: (sessionId?: string) => void
      onHostShutdown?: (reason?: string) => void
    }
  }
}

const DEFAULT_DARK_TOKENS: Record<string, string> = {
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

const DEFAULT_LIGHT_TOKENS: Record<string, string> = {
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

const STANDALONE_BASE_CSS = `
html, body, #dsh-latex-standalone-root {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif);
  -webkit-font-smoothing: antialiased;
}
:root {
  color-scheme: light;
}
[data-ds-dark-theme] {
  color-scheme: dark;
}
`

const appliedThemeTokens = new Set<string>()

function applyHostThemeSnapshot(theme: HostThemeSnapshot): void {
  const rootEl = document.documentElement
  const bodyEl = document.body
  const scheme = theme.dark ? 'dark' : 'light'
  rootEl.setAttribute('data-theme', scheme)
  rootEl.style.colorScheme = scheme
  bodyEl?.setAttribute('data-theme', scheme)
  if (theme.dark) {
    rootEl.setAttribute('data-ds-dark-theme', 'true')
    bodyEl?.setAttribute('data-ds-dark-theme', 'true')
  } else {
    rootEl.removeAttribute('data-ds-dark-theme')
    bodyEl?.removeAttribute('data-ds-dark-theme')
  }
  const merged: Record<string, string> = {
    ...(theme.dark ? DEFAULT_DARK_TOKENS : DEFAULT_LIGHT_TOKENS),
    ...(theme.tokens ?? {}),
  }
  for (const prevKey of appliedThemeTokens) {
    if (!(prevKey in merged)) {
      rootEl.style.removeProperty(prevKey)
      appliedThemeTokens.delete(prevKey)
    }
  }
  for (const [k, v] of Object.entries(merged)) {
    if (/^--[a-zA-Z0-9_-]+$/.test(k) && typeof v === 'string' && v.trim()) {
      rootEl.style.setProperty(k, v.trim())
      appliedThemeTokens.add(k)
    }
  }
  if (merged['--dsw-alias-bg-base']) {
    rootEl.style.background = merged['--dsw-alias-bg-base']
    if (bodyEl) bodyEl.style.background = merged['--dsw-alias-bg-base']
  }
  if (merged['--dsw-alias-label-primary']) {
    rootEl.style.color = merged['--dsw-alias-label-primary']
    if (bodyEl) bodyEl.style.color = merged['--dsw-alias-label-primary']
  }
  try {
    window.dispatchEvent(new CustomEvent('dsh-latex-host-theme', { detail: theme }))
  } catch { /* ignore */ }
}

function applyInitialStandaloneTheme(themeParam: string | null): void {
  // Respect inline server-injected theme first (it reflects live DSH host theme even across reloads)
  const hasServerInjectedVars = Boolean(document.getElementById('dsh-standalone-theme-vars'))
  const ssrDataTheme = document.documentElement.getAttribute('data-theme')
  const alreadyDark = document.documentElement.hasAttribute('data-ds-dark-theme')
  const prefersDark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
  const isDark = hasServerInjectedVars && (ssrDataTheme === 'dark' || ssrDataTheme === 'light')
    ? ssrDataTheme === 'dark'
    : themeParam === 'dark' || (themeParam !== 'light' && (alreadyDark || prefersDark))
  const scheme = isDark ? 'dark' : 'light'
  document.documentElement.setAttribute('data-theme', scheme)
  document.documentElement.style.colorScheme = scheme
  document.body?.setAttribute('data-theme', scheme)
  if (isDark) {
    document.documentElement.setAttribute('data-ds-dark-theme', 'true')
    document.body?.setAttribute('data-ds-dark-theme', 'true')
  } else {
    document.documentElement.removeAttribute('data-ds-dark-theme')
    document.body?.removeAttribute('data-ds-dark-theme')
  }
  // If server did not inject inline theme vars, apply default dark/light tokens
  if (!hasServerInjectedVars) {
    applyHostThemeSnapshot({ dark: isDark, tokens: {} })
  }
}

function relayQuoteToDsh(
  workspace: string,
  sessionId: string | undefined,
  target: 'composer' | 'sidechat',
  quote: ExternalQuoteRelayPayload,
  sideChatProvider?: SideChatProviderId,
): boolean {
  const formatted = `@ ${quote.displayName}${quote.startLine ? `:L${quote.startLine}${quote.endLine && quote.endLine !== quote.startLine ? `-L${quote.endLine}` : ''}` : ''}: ${quote.text}`
  void fetch(API_ROUTES.quoteRelay, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace, sessionId, target, sideChatProvider, quote }),
  })
    .then(async resp => {
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const data = (await resp.json()) as { delivered?: number }
      if (!data.delivered) {
        void navigator.clipboard?.writeText(formatted).catch(() => {})
      }
    })
    .catch(() => {
      void navigator.clipboard?.writeText(formatted).catch(() => {})
    })
  return true
}

function focusDshComposer(workspace: string, sessionId: string | undefined): void {
  void fetch(API_ROUTES.focusDsh, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace, sessionId, target: 'composer' }),
  }).catch(() => {})
}

function captureCurrentWindowBounds(): StandaloneWindowBounds | null {
  if (typeof window === 'undefined') return null
  const x = Math.round(window.screenX)
  const y = Math.round(window.screenY)
  const width = Math.round(window.outerWidth)
  const height = Math.round(window.outerHeight)
  // Ignore minimized or invalid coordinates
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < -10_000 || y < -10_000) return null
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 320 || height < 240) return null
  return {
    x,
    y,
    width,
    height,
    screenWidth: typeof window.screen?.availWidth === 'number' ? Math.round(window.screen.availWidth) : undefined,
    screenHeight: typeof window.screen?.availHeight === 'number' ? Math.round(window.screen.availHeight) : undefined,
  }
}

function attachWindowBoundsPersistence(workspace: string): () => void {
  if (typeof window === 'undefined') return () => {}
  let disposed = false
  let readyToRecord = false
  let lastSentKey = ''
  let debounceTimer: ReturnType<typeof setTimeout> | null = null

  const postBounds = (useBeacon = false): void => {
    if (!readyToRecord) return
    const bounds = captureCurrentWindowBounds()
    if (!bounds) return
    const key = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`
    if (!useBeacon && key === lastSentKey) return
    lastSentKey = key
    const payload = JSON.stringify({ workspace, bounds })
    if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      try {
        navigator.sendBeacon(API_ROUTES.popoutBounds, new Blob([payload], { type: 'application/json' }))
        return
      } catch {
        // Fall through to keepalive fetch.
      }
    }
    void fetch(API_ROUTES.popoutBounds, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: useBeacon,
    }).catch(() => {})
  }

  // Restore saved bounds best-effort in-page (complements Chromium CLI args & host OS placement)
  const qs = workspace ? `?workspace=${encodeURIComponent(workspace)}` : ''
  void fetch(`${API_ROUTES.popoutBounds}${qs}`, { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then((data: { bounds?: StandaloneWindowBounds | null } | null) => {
      if (disposed || !data?.bounds) return
      const b = data.bounds
      const cur = captureCurrentWindowBounds()
      const needsResize = !cur || Math.abs(cur.width - b.width) > 8 || Math.abs(cur.height - b.height) > 8
      const needsMove = !cur || Math.abs(cur.x - b.x) > 8 || Math.abs(cur.y - b.y) > 8
      if (needsResize) {
        try { window.resizeTo(b.width, b.height) } catch { /* ignore */ }
      }
      if (needsMove) {
        try { window.moveTo(b.x, b.y) } catch { /* ignore */ }
      }
    })
    .catch(() => {})

  // Allow initial OS/in-page placement to settle before recording user drags/resizes
  const settleTimer = setTimeout(() => {
    if (disposed) return
    readyToRecord = true
    const init = captureCurrentWindowBounds()
    if (init) {
      lastSentKey = `${init.x},${init.y},${init.width},${init.height}`
    }
  }, 900)

  const scheduleSave = (): void => {
    if (!readyToRecord) return
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      postBounds(false)
    }, 380)
  }

  const onResize = (): void => { scheduleSave() }
  const onUnload = (): void => {
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    postBounds(true)
  }

  window.addEventListener('resize', onResize)
  window.addEventListener('pagehide', onUnload)
  window.addEventListener('beforeunload', onUnload)
  // Browsers do not emit a DOM `move` event on window drag; poll lightweight screenX/screenY changes
  const movePoll = setInterval(() => {
    if (!readyToRecord || document.visibilityState === 'hidden') return
    const cur = captureCurrentWindowBounds()
    if (!cur) return
    const key = `${cur.x},${cur.y},${cur.width},${cur.height}`
    if (key !== lastSentKey) {
      scheduleSave()
    }
  }, 1000)

  return () => {
    disposed = true
    clearTimeout(settleTimer)
    if (debounceTimer) clearTimeout(debounceTimer)
    clearInterval(movePoll)
    window.removeEventListener('resize', onResize)
    window.removeEventListener('pagehide', onUnload)
    window.removeEventListener('beforeunload', onUnload)
  }
}

function mountStandaloneApp(exportsObj: StandaloneClientExports): void {
  const params = new URLSearchParams(window.location.search)
  const workspace = params.get('workspace') || ''
  let activeSessionId = params.get('sessionId') || undefined
  const langParam = params.get('lang')
  const lang: PluginLang = langParam === 'en' ? 'en' : 'zh'
  const themeParam = params.get('theme')
  applyInitialStandaloneTheme(themeParam)

  const folderName = workspace.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'LaTeX'
  document.title = `${folderName} — DSH LaTeX Workshop`

  const styleEl = document.createElement('style')
  styleEl.dataset.plugin = 'dsh-latex-workshop-standalone'
  styleEl.textContent = `${STANDALONE_BASE_CSS}\n${exportsObj.LATEX_WORKSHOP_CSS || ''}`
  document.head.appendChild(styleEl)

  const container = document.getElementById('dsh-latex-standalone-root') || document.body
  const Workbench = exportsObj.LatexWorkbench
  if (!Workbench) {
    container.textContent = 'Failed to load LatexWorkbench export from standalone client bundle.'
    return
  }

  let capabilitiesListener: ((providers: SideChatProviderId[]) => void) | null = null
  let latestCapabilities: SideChatProviderId[] = []
  let shutdownListener: ((reason: string) => void) | null = null
  let hostShutDownReason: string | null = null

  const attemptCloseStandaloneWindow = (): void => {
    try { window.close() } catch { /* ignore */ }
    setTimeout(() => {
      try { window.close() } catch { /* ignore */ }
    }, 120)
  }

  window.__DSH_LATEX_STANDALONE_HOOKS__ = {
    onHostTheme: theme => {
      applyHostThemeSnapshot(theme)
    },
    onHostCapabilities: providers => {
      latestCapabilities = Array.isArray(providers) ? providers : []
      capabilitiesListener?.(latestCapabilities)
    },
    onFocusStandalone: nextSessionId => {
      if (nextSessionId) activeSessionId = nextSessionId
      try { window.focus() } catch { /* ignore */ }
    },
    onHostShutdown: reason => {
      hostShutDownReason = reason || 'dsh-exit'
      shutdownListener?.(hostShutDownReason)
      attemptCloseStandaloneWindow()
    },
  }

  function StandaloneShell(): React.ReactElement {
    const [availableSideChats, setAvailableSideChats] = React.useState<SideChatProviderId[]>(latestCapabilities)
    const [closedReason, setClosedReason] = React.useState<string | null>(hostShutDownReason)
    const isZh = lang === 'zh'
    React.useEffect(() => {
      capabilitiesListener = next => setAvailableSideChats(next)
      shutdownListener = reason => setClosedReason(reason)
      const detachBounds = attachWindowBoundsPersistence(workspace)
      const pullHostTheme = (): void => {
        void fetch(API_ROUTES.hostTheme, { cache: 'no-store' })
          .then(r => (r.ok ? r.json() : null))
          .then((data: { theme?: HostThemeSnapshot | null } | null) => {
            if (data?.theme && typeof data.theme.dark === 'boolean') {
              applyHostThemeSnapshot(data.theme)
            }
          })
          .catch(() => {})
      }
      pullHostTheme()
      const mqTimers: Array<ReturnType<typeof setTimeout>> = []
      const onFocus = (): void => { pullHostTheme() }
      const onVisibility = (): void => {
        if (document.visibilityState === 'visible') pullHostTheme()
      }
      const mq = typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null
      const onMqChange = (): void => {
        // Let DSH host process the OS auto-theme flip and POST /api/host-theme, then pull as fallback
        mqTimers.push(setTimeout(pullHostTheme, 250))
        mqTimers.push(setTimeout(pullHostTheme, 750))
      }
      window.addEventListener('focus', onFocus)
      document.addEventListener('visibilitychange', onVisibility)
      mq?.addEventListener?.('change', onMqChange)
      void fetch(API_ROUTES.hostCapabilities)
        .then(r => (r.ok ? r.json() : null))
        .then((data: { sideChatProviders?: SideChatProviderId[] } | null) => {
          if (data && Array.isArray(data.sideChatProviders)) {
            latestCapabilities = data.sideChatProviders
            setAvailableSideChats(data.sideChatProviders)
          }
        })
        .catch(() => {})
      return () => {
        detachBounds()
        for (const t of mqTimers) clearTimeout(t)
        window.removeEventListener('focus', onFocus)
        document.removeEventListener('visibilitychange', onVisibility)
        mq?.removeEventListener?.('change', onMqChange)
        if (capabilitiesListener) capabilitiesListener = null
        if (shutdownListener) shutdownListener = null
      }
    }, [])

    return React.createElement(
      React.Fragment,
      null,
      React.createElement(Workbench!, {
        workspace,
        sessionId: activeSessionId,
        surface: 'standalone',
        lang,
        availableSideChats,
        onFocusComposer: () => focusDshComposer(workspace, activeSessionId),
        onQuoteToComposer: quote => relayQuoteToDsh(workspace, activeSessionId, 'composer', quote),
        onQuoteToSideChat: (quote, provider) => relayQuoteToDsh(workspace, activeSessionId, 'sidechat', quote, provider),
      }),
      closedReason
        ? React.createElement(
            'div',
            {
              role: 'alertdialog',
              style: {
                position: 'fixed',
                inset: 0,
                zIndex: 9999,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(0, 0, 0, 0.56)',
                backdropFilter: 'blur(4px)',
              },
            },
            React.createElement(
              'div',
              {
                style: {
                  width: 'min(400px, calc(100vw - 32px))',
                  background: 'var(--dsw-alias-bg-layer-1, #1c1f26)',
                  color: 'var(--dsw-alias-label-primary, #e4e4e7)',
                  border: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,0.18))',
                  borderRadius: 12,
                  padding: '18px 20px',
                  boxShadow: '0 16px 40px rgba(0,0,0,0.35)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                },
              },
              React.createElement(
                'div',
                { style: { fontSize: 15, fontWeight: 600 } },
                isZh ? 'DeepSeek Harness 已退出' : 'DeepSeek Harness Closed',
              ),
              React.createElement(
                'div',
                {
                  style: {
                    fontSize: 12.5,
                    lineHeight: 1.55,
                    color: 'var(--dsw-alias-label-secondary, #a1a1aa)',
                  },
                },
                isZh
                  ? '主程序已关闭或重启，当前独立工作区已断开连接。如浏览器未自动关闭窗口，可点击下方按钮关闭。'
                  : 'DeepSeek Harness has exited or restarted. If your browser prevented auto-closing, you can safely close this window now.',
              ),
              React.createElement(
                'div',
                { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 } },
                React.createElement(
                  'button',
                  {
                    type: 'button',
                    onClick: () => { window.location.reload() },
                    style: {
                      padding: '6px 12px',
                      borderRadius: 7,
                      border: '1px solid var(--dsw-alias-border-l2, rgba(255,255,255,0.2))',
                      background: 'transparent',
                      color: 'inherit',
                      fontSize: 12,
                      cursor: 'pointer',
                    },
                  },
                  isZh ? '重试连接' : 'Retry',
                ),
                React.createElement(
                  'button',
                  {
                    type: 'button',
                    onClick: attemptCloseStandaloneWindow,
                    style: {
                      padding: '6px 14px',
                      borderRadius: 7,
                      border: 'none',
                      background: 'var(--dsw-alias-button-primary-fill, var(--dsw-alias-brand-primary, #4c6ef5))',
                      color: 'var(--dsw-alias-label-primary-foreground, #ffffff)',
                      fontSize: 12,
                      fontWeight: 500,
                      cursor: 'pointer',
                    },
                  },
                  isZh ? '关闭窗口' : 'Close Window',
                ),
              ),
            ),
          )
        : null,
    )
  }

  const root = createRoot(container)
  root.render(React.createElement(StandaloneShell))
}

window.__ModuleLoader__ = {
  load(def) {
    const req = (id: string): unknown => {
      if (id === 'react') return React
      if (id === 'react/jsx-runtime') return ReactJsxRuntime
      throw new Error(`[dsh-latex-workshop/standalone] Unsupported require("${id}")`)
    }
    const exportsObj = def.factory(req) as StandaloneClientExports
    window.__DSH_LATEX_STANDALONE_EXPORTS__ = exportsObj
    if (document.readyState === 'loading') {
      window.addEventListener('DOMContentLoaded', () => mountStandaloneApp(exportsObj), { once: true })
    } else {
      mountStandaloneApp(exportsObj)
    }
  },
}
