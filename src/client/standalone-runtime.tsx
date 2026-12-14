/**
 * Minimal standalone browser runtime (~150 KB) for popped-out LaTeX Workbench windows.
 * Provides React 18 + ReactDOM + `window.__ModuleLoader__` so the existing `lib/client.js`
 * bundle executes directly without duplicating CodeMirror / KaTeX / UI code.
 */
import * as React from 'react'
import * as ReactJsxRuntime from 'react/jsx-runtime'
import { createRoot } from 'react-dom/client'
import { API_ROUTES } from '../shared/routes.js'
import type { ExternalQuoteRelayPayload } from '../shared/types.js'
import type { PluginLang } from './i18n.js'

interface StandaloneClientExports {
  LatexWorkbench?: React.ComponentType<{
    workspace?: string
    surface: 'tab' | 'sidebar' | 'standalone'
    lang: PluginLang
    onQuoteToComposer?: (quote: ExternalQuoteRelayPayload) => boolean
    onQuoteToSideChat?: (quote: ExternalQuoteRelayPayload) => boolean
  }>
  LATEX_WORKSHOP_CSS?: string
}

declare global {
  interface Window {
    __ModuleLoader__?: {
      load: (def: { id: string; factory: (req: (id: string) => unknown) => unknown }) => void
    }
    __DSH_LATEX_STANDALONE_EXPORTS__?: StandaloneClientExports
  }
}

const STANDALONE_BASE_CSS = `
html, body, #dsh-latex-standalone-root {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
  -webkit-font-smoothing: antialiased;
}
:root {
  --bg-color: #ffffff;
  --text-color: #18181b;
  --border-color: rgba(15, 23, 42, 0.12);
}
[data-ds-dark-theme] {
  --bg-color: #16181d;
  --text-color: #e4e4e7;
  --border-color: rgba(255, 255, 255, 0.12);
  color-scheme: dark;
}
`

function applyStandaloneTheme(themeParam: string | null): void {
  const prefersDark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
  const isDark = themeParam === 'dark' || (themeParam !== 'light' && prefersDark)
  if (isDark) {
    document.documentElement.setAttribute('data-ds-dark-theme', 'true')
    document.body.setAttribute('data-ds-dark-theme', 'true')
  } else {
    document.documentElement.removeAttribute('data-ds-dark-theme')
    document.body.removeAttribute('data-ds-dark-theme')
  }
}

function relayQuoteToDsh(
  workspace: string,
  target: 'composer' | 'sidechat',
  quote: ExternalQuoteRelayPayload,
): boolean {
  const formatted = `@ ${quote.displayName}${quote.startLine ? `:L${quote.startLine}${quote.endLine && quote.endLine !== quote.startLine ? `-L${quote.endLine}` : ''}` : ''}: ${quote.text}`
  void fetch(API_ROUTES.quoteRelay, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace, target, quote }),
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

function mountStandaloneApp(exportsObj: StandaloneClientExports): void {
  const params = new URLSearchParams(window.location.search)
  const workspace = params.get('workspace') || ''
  const langParam = params.get('lang')
  const lang: PluginLang = langParam === 'en' ? 'en' : 'zh'
  const themeParam = params.get('theme')
  applyStandaloneTheme(themeParam)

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

  const root = createRoot(container)
  root.render(
    React.createElement(Workbench, {
      workspace,
      surface: 'standalone',
      lang,
      onQuoteToComposer: quote => relayQuoteToDsh(workspace, 'composer', quote),
      onQuoteToSideChat: quote => relayQuoteToDsh(workspace, 'sidechat', quote),
    }),
  )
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
