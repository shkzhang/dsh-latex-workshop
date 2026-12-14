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
import type { ExternalQuoteRelayPayload, HostThemeSnapshot, SideChatProviderId } from '../shared/types.js'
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
  '--dsw-alias-brand-primary': '#4c6ef5',
  '--dsw-alias-brand-text': '#ffffff',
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
  '--dsw-alias-brand-primary': '#4c6ef5',
  '--dsw-alias-brand-text': '#ffffff',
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

function applyHostThemeSnapshot(theme: HostThemeSnapshot): void {
  const rootEl = document.documentElement
  const bodyEl = document.body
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
  for (const [k, v] of Object.entries(merged)) {
    if (/^--[a-zA-Z0-9_-]+$/.test(k) && typeof v === 'string' && v.trim()) {
      rootEl.style.setProperty(k, v.trim())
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
}

function applyInitialStandaloneTheme(themeParam: string | null): void {
  // Respect inline server-injected theme tokens first if present; only fill attribute & fallbacks
  const alreadyDark = document.documentElement.hasAttribute('data-ds-dark-theme')
  const prefersDark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
  const isDark = themeParam === 'dark' || (themeParam !== 'light' && (alreadyDark || prefersDark))
  if (isDark) {
    document.documentElement.setAttribute('data-ds-dark-theme', 'true')
    document.body?.setAttribute('data-ds-dark-theme', 'true')
  } else {
    document.documentElement.removeAttribute('data-ds-dark-theme')
    document.body?.removeAttribute('data-ds-dark-theme')
  }
  // If server did not inject inline theme vars, apply default dark/light tokens
  if (!document.getElementById('dsh-standalone-theme-vars')) {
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
                      background: 'var(--dsw-alias-brand-primary, #4c6ef5)',
                      color: 'var(--dsw-alias-brand-text, #ffffff)',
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
