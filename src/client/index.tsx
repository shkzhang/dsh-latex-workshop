/**
 * Browser client entry point for `dsh-latex-workshop`.
 * Registers all official DSH 0.2.x extension seats without touching DSH core:
 * 1. `conversation.view` ("LaTeX" tab beside 对话 | 轨迹 | 话题 | 画廊)
 * 2. `sidebarRightTabs` + `sidebar.right.pane.tab` (1) Resource tab for *.tex/*.bib/*.cls/*.sty
 *    at `priority: 'extension'` so clicking files in DSH 「文件」 tree opens them live!
 * 3. `sidebarRightTabs` + `sidebar.right.pane.tab` (2) Dedicated "LaTeX 预览" page tab
 * 4. `settings.section` + `plugins.bundle.config` (7-tab visual Settings Center)
 * 5. `tool.call.toolview` (rich chat result cards for latex_build / latex_diagnostics / latex_wordcount)
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import {
  TEX_FAMILY_PATTERNS,
  basenameOfAddress,
  buildSessionFileAddress,
  isLocalSessionFileAddress,
} from '../shared/routes.js'
import type { SideChatProviderId } from '../shared/types.js'
import {
  captureHostThemeSnapshot,
  connectDshHostBridge,
  getWorkspaceStore,
  latexApi,
  serializeHostThemeSnapshot,
} from './api.js'
import { attachComposerAutoHide, focusActiveComposerElement } from './composer-auto-hide.js'
import { getLang, tText, type LocaleServiceLike, type PluginLang } from './i18n.js'
import {
  insertLatexQuoteIntoComposer,
  insertLatexQuoteIntoDshSideChat,
  insertLatexQuoteIntoSideChat,
  registerLatexQuoteSource,
  type ComposerInputLike,
  type DshSideChatServiceLike,
  type LatexQuotePayload,
} from './quote-bridge.js'
import { SettingsPage, type CredentialsRemoteLike } from './settings/SettingsPage.js'
import { LATEX_WORKSHOP_CSS } from './styles.js'
import { LatexToolCard } from './tool-cards/LatexToolCard.js'
import { LatexWorkbench, type AiWorkStatus } from './workbench/LatexWorkbench.js'
import { TexFileTab } from './workbench/TexFileTab.js'

declare const __DSH_LATEX_BUILD_TS__: string
if (typeof __DSH_LATEX_BUILD_TS__ !== 'undefined') {
  console.info(`[dsh-latex-workshop] client bundle ${__DSH_LATEX_BUILD_TS__}`)
}

const SIDEBAR_WORKBENCH_ID = 'dsh-latex-workshop/workbench'
const SIDEBAR_WORKBENCH_KIND = 'latex-workbench'
const SIDEBAR_TEX_EDITOR_ID = 'dsh-latex-workshop/tex-editor'
const SIDEBAR_TEX_EDITOR_KIND = 'latex-tex'

interface SlotsApiLike {
  inject(slot: string, factory: () => () => void): () => void
  register(options: Record<string, unknown>, component: unknown): () => void
}

interface SidebarRightTabsLike {
  register(def: {
    id: string
    kind: string
    priority?: 'extension' | 'builtin' | 'fallback'
    patterns?: readonly string[]
    canOpen?: (address: string) => boolean
    title: (address: string) => string
    keepMounted?: boolean
    guide?: ReadonlyArray<{ id: string; order: number; title: () => string; description?: () => string }>
  }): () => void
}

interface SessionListStateLike {
  byId: Record<string, { cwd?: string; projectionValues?: { workingDirectory?: unknown } } | undefined>
}

interface SessionHookLike {
  (selector: (state: SessionListStateLike) => string | undefined): string | undefined
}

function selectSessionCwd(state: SessionListStateLike, sessionId: string | undefined): string | undefined {
  if (!sessionId) return undefined
  const row = Object.prototype.hasOwnProperty.call(state.byId, sessionId) ? state.byId[sessionId] : undefined
  if (!row) return undefined
  return typeof row.projectionValues?.workingDirectory === 'string'
    ? row.projectionValues.workingDirectory
    : row.cwd
}

interface SessionBindingLike {
  session?: {
    getSnapshot(): {
      running?: boolean
      pendingSubmissions?: readonly unknown[]
      lastAgentError?: string | null
    }
    subscribe(listener: () => void): () => void
  }
}

interface SessionsServiceLike {
  scope?(sessionId: string): Context
  binding?(sessionId: string): SessionBindingLike | undefined
}

interface ConversationServiceLike {
  input?: {
    for?(actx: Context): ComposerInputLike
  }
}

interface BetterSidebarServiceLike {
  openTab?(req: { type: string; [key: string]: unknown }, scope?: { sessionId?: string; cwd?: string }): void
  isTabEnabled?(type: string): boolean
}

interface SidebarRightServiceLike {
  openTab?(kind: string, options?: Record<string, unknown>): void
  openTabIn?(sessionId: string, kind: string, options?: Record<string, unknown>): void
}

interface SideChatAvailabilityStore {
  getSnapshot(): SideChatProviderId[]
  subscribe(listener: () => void): () => void
  refresh(): SideChatProviderId[]
}

interface UiWorkspaceServiceLike {
  openSession?(target: string): void
}

function activateLatexConversationTab(): void {
  if (typeof document === 'undefined') return
  const tabs = document.querySelectorAll<HTMLElement>('[data-conversation-tabs] [role="tab"]')
  for (const tab of tabs) {
    const label = (tab.textContent ?? '').trim()
    if (label === 'LaTeX') {
      if (tab.getAttribute('aria-selected') !== 'true') {
        tab.click()
      }
      return
    }
  }
}

function useSessionAiStatus(sessions?: SessionsServiceLike, sessionId?: string): AiWorkStatus {
  const [status, setStatus] = useState<AiWorkStatus>({
    running: false,
    pendingCount: 0,
    elapsedSec: 0,
    justFinished: false,
    lastError: null,
  })

  useEffect(() => {
    const face = sessionId ? sessions?.binding?.(sessionId)?.session : undefined
    if (!face) return
    let startedAt = face.getSnapshot().running ? Date.now() : 0
    let wasRunning = Boolean(face.getSnapshot().running)
    let finishedTimer: ReturnType<typeof setTimeout> | null = null

    const sync = (): void => {
      const snap = face.getSnapshot()
      const running = Boolean(snap.running)
      const pendingCount = snap.pendingSubmissions?.length ?? 0
      const lastError = snap.lastAgentError ?? null
      if (running && !wasRunning) {
        startedAt = Date.now()
      }
      const justFinished = !running && wasRunning
      wasRunning = running
      setStatus(prev => ({
        running,
        pendingCount,
        elapsedSec: running && startedAt ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0,
        justFinished: justFinished ? true : (running ? false : prev.justFinished),
        lastError,
      }))
      if (justFinished) {
        if (finishedTimer) clearTimeout(finishedTimer)
        finishedTimer = setTimeout(() => {
          setStatus(prev => ({ ...prev, justFinished: false }))
        }, 5000)
      }
    }

    sync()
    const unsub = face.subscribe(sync)
    const tick = setInterval(() => {
      if (wasRunning && startedAt) {
        setStatus(prev => (prev.running
          ? { ...prev, elapsedSec: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) }
          : prev))
      }
    }, 1000)

    return () => {
      unsub()
      clearInterval(tick)
      if (finishedTimer) clearTimeout(finishedTimer)
    }
  }, [sessions, sessionId])

  return status
}

function focusSessionComposer(
  sessions?: SessionsServiceLike,
  conversation?: ConversationServiceLike,
  sessionId?: string,
  workspace?: string,
): void {
  if (workspace) {
    getWorkspaceStore(workspace).setComposerVisible(true)
  }
  let focusApi: (() => void) | undefined
  try {
    if (sessionId && sessions?.scope && conversation?.input?.for) {
      const facade = conversation.input.for(sessions.scope(sessionId))
      if (typeof facade?.focus === 'function') {
        focusApi = () => facade.focus?.()
      }
    }
  } catch {
    // Fall back to DOM focus below.
  }
  focusActiveComposerElement(focusApi)
}

function focusSideChatInput(): void {
  if (typeof document === 'undefined') return
  const selectors = [
    '[data-dsh-side-chat] [data-composer-input]',
    '[data-dsh-side-chat] [contenteditable="true"]',
    '[data-dsh-side-chat] textarea',
    '[data-better-sidebar] [contenteditable="true"]',
    '[data-better-sidebar] textarea',
    '[data-sidebar-right] [contenteditable="true"]',
    '[data-sidebar-right] textarea',
    '[data-sidechat] [contenteditable="true"]',
    '[data-sidechat] textarea',
  ]
  for (const sel of selectors) {
    const el = document.querySelector<HTMLElement>(sel)
    if (el && el.offsetParent !== null) {
      el.focus()
      return
    }
  }
}

function detectSideChatProviders(
  dshSideChat?: DshSideChatServiceLike,
  betterSidebar?: BetterSidebarServiceLike,
): SideChatProviderId[] {
  const out: SideChatProviderId[] = []
  if (dshSideChat && typeof dshSideChat.insertQuote === 'function') {
    out.push('side-chat')
  }
  if (betterSidebar && typeof betterSidebar.openTab === 'function' && betterSidebar.isTabEnabled?.('sidechat') !== false) {
    out.push('better-sidebar')
  }
  return out
}

function createSideChatAvailabilityStore(
  ctx: Context,
  getDshSideChat: () => DshSideChatServiceLike | undefined,
  getBetterSidebar: () => BetterSidebarServiceLike | undefined,
): SideChatAvailabilityStore & { dispose(): void } {
  let current: SideChatProviderId[] = detectSideChatProviders(getDshSideChat(), getBetterSidebar())
  const listeners = new Set<() => void>()

  const syncToHost = (list: SideChatProviderId[]): void => {
    void latexApi.syncHostCapabilities(list)
  }

  const refresh = (): SideChatProviderId[] => {
    const next = detectSideChatProviders(getDshSideChat(), getBetterSidebar())
    const changed = next.length !== current.length || next.some((v, i) => v !== current[i])
    if (changed) {
      current = next
      for (const l of listeners) {
        try { l() } catch { /* ignore */ }
      }
      syncToHost(current)
    }
    return current
  }

  syncToHost(current)

  // React immediately when either side-chat plugin loads after dsh-latex-workshop
  const injectFn = ctx.inject as unknown as (services: string[], cb: (owner: Context) => void) => void
  try {
    injectFn(['dshSideChat'], owner => {
      refresh()
      owner.effect(() => () => { setTimeout(refresh, 0) }, 'dsh-latex-workshop: watch dshSideChat')
    })
  } catch { /* ignore */ }
  try {
    injectFn(['betterSidebar'], owner => {
      refresh()
      owner.effect(() => () => { setTimeout(refresh, 0) }, 'dsh-latex-workshop: watch betterSidebar')
    })
  } catch { /* ignore */ }

  const t1 = setTimeout(() => {
    refresh()
    syncToHost(current)
  }, 800)
  const t2 = setTimeout(() => {
    refresh()
    syncToHost(current)
  }, 3000)

  return {
    getSnapshot: () => current,
    subscribe: listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    refresh,
    dispose: () => {
      clearTimeout(t1)
      clearTimeout(t2)
      listeners.clear()
    },
  }
}

function appendQuoteToSideChat(
  quote: LatexQuotePayload,
  opts: {
    preferredProvider?: SideChatProviderId
    dshSideChat?: DshSideChatServiceLike
    betterSidebar?: BetterSidebarServiceLike
    sidebarRight?: SidebarRightServiceLike
    sessionId?: string
    cwd?: string
  },
): boolean {
  const { preferredProvider, dshSideChat, betterSidebar, sidebarRight, sessionId, cwd } = opts
  const available = detectSideChatProviders(dshSideChat, betterSidebar)
  const resolved: SideChatProviderId | undefined =
    preferredProvider && available.includes(preferredProvider)
      ? preferredProvider
      : available.length === 1
        ? available[0]
        : preferredProvider
          ?? (available.includes('side-chat') ? 'side-chat' : available.includes('better-sidebar') ? 'better-sidebar' : undefined)

  if (resolved === 'side-chat' && dshSideChat && typeof dshSideChat.insertQuote === 'function') {
    void insertLatexQuoteIntoDshSideChat(quote, dshSideChat, sessionId).then(ok => {
      if (!ok) {
        // Graceful fallback to betterSidebar if dsh-side-chat failed to mount
        if (betterSidebar && typeof betterSidebar.openTab === 'function') {
          insertLatexQuoteIntoSideChat(quote, {
            openSideChat: () => {
              try {
                betterSidebar.openTab?.({ type: 'sidechat' }, sessionId ? { sessionId, cwd } : undefined)
              } catch { /* ignore */ }
            },
          })
        }
      }
    })
    return true
  }

  const ok = insertLatexQuoteIntoSideChat(quote, {
    openSideChat: () => {
      try {
        if (typeof betterSidebar?.openTab === 'function') {
          betterSidebar.openTab({ type: 'sidechat' }, sessionId ? { sessionId, cwd } : undefined)
          return
        }
      } catch {
        // Fall through to sidebarRight fallback.
      }
      try {
        if (sessionId && typeof sidebarRight?.openTabIn === 'function') {
          sidebarRight.openTabIn(sessionId, 'sidechat')
        } else {
          sidebarRight?.openTab?.('sidechat')
        }
      } catch {
        // Ignore if sidebarRight doesn't recognize sidechat.
      }
    },
  })
  setTimeout(focusSideChatInput, 120)
  return ok
}

function appendQuoteToComposer(
  quote: LatexQuotePayload,
  sessions?: SessionsServiceLike,
  conversation?: ConversationServiceLike,
  sessionId?: string,
  workspace?: string,
): boolean {
  const cleaned = quote.text.trim()
  if (!cleaned) return false
  if (workspace) {
    getWorkspaceStore(workspace).setComposerVisible(true)
  }
  // 1. Official DSH conversation.input facade (inserts native blue `“` ReferenceChip!)
  try {
    if (sessionId && sessions?.scope && conversation?.input?.for) {
      const facade = conversation.input.for(sessions.scope(sessionId))
      if (insertLatexQuoteIntoComposer(facade, quote)) {
        focusSessionComposer(sessions, conversation, sessionId, workspace)
        return true
      }
    }
  } catch {
    // Fall through to DOM fallback.
  }

  // 2. Fallback: focus Lexical [data-composer-input] directly after composer opens
  const fallbackText = `@ ${quote.displayName}${quote.startLine ? `:L${quote.startLine}${quote.endLine && quote.endLine !== quote.startLine ? `-L${quote.endLine}` : ''}` : ''}: ${cleaned}`
  setTimeout(() => {
    const editor = document.querySelector<HTMLElement>('[data-composer-input]')
    if (editor) {
      editor.focus()
      try {
        document.execCommand('insertText', false, `${fallbackText}\n`)
        return
      } catch { /* ignore */ }
    }
    void navigator.clipboard?.writeText(fallbackText).catch(() => {})
  }, 60)
  return true
}

/**
 * Zero-DOM session listener mounted in `conversation.input.overlay` so:
 * 1) AI calls to `latex_navigate_highlight` can auto-switch from 「对话」 to the `LaTeX` tab;
 * 2) Popped-out standalone LaTeX windows can relay Quote-to-Composer / Quote-to-SideChat
 *    events back into the active DSH conversation via WebSocket.
 */
function LatexNavigateBridge(props: {
  sessionId?: string
  useSessions?: SessionHookLike
  sessions?: SessionsServiceLike
  conversation?: ConversationServiceLike
  getDshSideChat?: () => DshSideChatServiceLike | undefined
  getBetterSidebar?: () => BetterSidebarServiceLike | undefined
  getSidebarRight?: () => SidebarRightServiceLike | undefined
}) {
  const cwd = props.useSessions && props.sessionId
    ? props.useSessions(s => selectSessionCwd(s, props.sessionId))
    : undefined

  useEffect(() => {
    if (!cwd) return
    const store = getWorkspaceStore(cwd)
    const unsubNav = store.subscribeNavigate(payload => {
      if (payload.openTab !== false) {
        activateLatexConversationTab()
      }
    })
    const unsubQuote = store.subscribeExternalQuote(({ target, sideChatProvider, quote }) => {
      if (target === 'sidechat') {
        appendQuoteToSideChat(quote, {
          preferredProvider: sideChatProvider,
          dshSideChat: props.getDshSideChat?.(),
          betterSidebar: props.getBetterSidebar?.(),
          sidebarRight: props.getSidebarRight?.(),
          sessionId: props.sessionId,
          cwd,
        })
      } else {
        appendQuoteToComposer(quote, props.sessions, props.conversation, props.sessionId, cwd)
      }
    })
    return () => {
      unsubNav()
      unsubQuote()
    }
  }, [cwd, props.sessionId, props.sessions, props.conversation, props.getDshSideChat, props.getBetterSidebar, props.getSidebarRight])

  return null
}

interface TabInfoHookLike {
  (): {
    tab: {
      id: string
      contentId: string
      visible: boolean
      navigation?: { revision?: number; params?: { line?: number } }
      actions: {
        openResource(address: string, options?: { preferNewPane?: boolean; params?: Record<string, unknown> }): void
        openTab(kind: string, options?: { preferNewPane?: boolean }): void
      }
    }
  }
}

function usePluginLang(locale?: LocaleServiceLike): PluginLang {
  const [lang, setLang] = useState<PluginLang>(() => getLang(locale))
  useEffect(() => locale?.subscribe?.(() => setLang(getLang(locale))), [locale])
  return lang
}

const EMPTY_SIDE_CHATS: SideChatProviderId[] = []

function useAvailableSideChats(store?: SideChatAvailabilityStore): SideChatProviderId[] {
  return useSyncExternalStore(
    cb => (store ? store.subscribe(cb) : () => {}),
    () => (store ? store.getSnapshot() : EMPTY_SIDE_CHATS),
  )
}

function ConversationLatexTab(props: {
  sessionId?: string
  useSessions?: SessionHookLike
  locale?: LocaleServiceLike
  sessions?: SessionsServiceLike
  conversation?: ConversationServiceLike
  getDshSideChat?: () => DshSideChatServiceLike | undefined
  getBetterSidebar?: () => BetterSidebarServiceLike | undefined
  getSidebarRight?: () => SidebarRightServiceLike | undefined
  sideChatStore?: SideChatAvailabilityStore
}) {
  const lang = usePluginLang(props.locale)
  const availableSideChats = useAvailableSideChats(props.sideChatStore)
  const cwd = props.useSessions && props.sessionId
    ? props.useSessions(s => selectSessionCwd(s, props.sessionId))
    : undefined
  const aiStatus = useSessionAiStatus(props.sessions, props.sessionId)

  useEffect(() => {
    if (!cwd || !props.sessionId) return
    const store = getWorkspaceStore(cwd)
    const sessionFace = props.sessions?.binding?.(props.sessionId)?.session
    let inputState: ComposerInputLike['state'] | undefined
    try {
      if (props.sessions?.scope && props.conversation?.input?.for) {
        inputState = props.conversation.input.for(props.sessions.scope(props.sessionId))?.state
      }
    } catch {
      inputState = undefined
    }
    return attachComposerAutoHide({
      sessionFace,
      inputState,
      isComposerVisible: () => store.getSnapshot().composerVisible,
      isEnabled: () => store.getSnapshot().config['dsh.composer.autoHideOnSend'] !== false,
      onHide: () => store.setComposerVisible(false),
    })
  }, [cwd, props.sessionId, props.sessions, props.conversation])

  const handleFocusComposer = (): void => {
    let focusApi: (() => void) | undefined
    try {
      if (props.sessionId && props.sessions?.scope && props.conversation?.input?.for) {
        const facade = props.conversation.input.for(props.sessions.scope(props.sessionId))
        if (typeof facade?.focus === 'function') {
          focusApi = () => facade.focus?.()
        }
      }
    } catch {
      // Fall back to DOM focus inside focusActiveComposerElement.
    }
    focusActiveComposerElement(focusApi)
  }

  return (
    <LatexWorkbench
      workspace={cwd}
      sessionId={props.sessionId}
      surface="tab"
      lang={lang}
      aiStatus={aiStatus}
      availableSideChats={availableSideChats}
      onFocusComposer={handleFocusComposer}
      onQuoteToComposer={text => appendQuoteToComposer(text, props.sessions, props.conversation, props.sessionId, cwd)}
      onQuoteToSideChat={(text, provider) =>
        appendQuoteToSideChat(text, {
          preferredProvider: provider,
          dshSideChat: props.getDshSideChat?.(),
          betterSidebar: props.getBetterSidebar?.(),
          sidebarRight: props.getSidebarRight?.(),
          sessionId: props.sessionId,
          cwd,
        })}
    />
  )
}

function SidebarWorkbenchTab(props: {
  sessionId?: string
  useSessions?: SessionHookLike
  useTabInfo?: TabInfoHookLike
  locale?: LocaleServiceLike
  sessions?: SessionsServiceLike
  conversation?: ConversationServiceLike
  getDshSideChat?: () => DshSideChatServiceLike | undefined
  getBetterSidebar?: () => BetterSidebarServiceLike | undefined
  getSidebarRight?: () => SidebarRightServiceLike | undefined
  sideChatStore?: SideChatAvailabilityStore
}) {
  const lang = usePluginLang(props.locale)
  const availableSideChats = useAvailableSideChats(props.sideChatStore)
  const cwd = props.useSessions && props.sessionId
    ? props.useSessions(s => selectSessionCwd(s, props.sessionId))
    : undefined
  const tabInfo = props.useTabInfo?.()
  const aiStatus = useSessionAiStatus(props.sessions, props.sessionId)

  return (
    <LatexWorkbench
      workspace={cwd}
      sessionId={props.sessionId}
      surface="sidebar"
      visible={tabInfo ? Boolean(tabInfo.tab.visible) : true}
      lang={lang}
      aiStatus={aiStatus}
      availableSideChats={availableSideChats}
      onQuoteToComposer={text => appendQuoteToComposer(text, props.sessions, props.conversation, props.sessionId, cwd)}
      onQuoteToSideChat={(text, provider) =>
        appendQuoteToSideChat(text, {
          preferredProvider: provider,
          dshSideChat: props.getDshSideChat?.(),
          betterSidebar: props.getBetterSidebar?.(),
          sidebarRight: props.getSidebarRight?.(),
          sessionId: props.sessionId,
          cwd,
        })}
      onOpenExternalFile={(filePath, line) => {
        if (!props.sessionId || !tabInfo) return
        const addr = buildSessionFileAddress(props.sessionId, cwd, filePath)
        tabInfo.tab.actions.openResource(addr, {
          preferNewPane: true,
          params: line ? { line } : undefined,
        })
      }}
    />
  )
}

function SidebarTexFileTab(props: {
  sessionId?: string
  useSessions?: SessionHookLike
  useTabInfo?: TabInfoHookLike
  locale?: LocaleServiceLike
}) {
  const lang = usePluginLang(props.locale)
  const cwd = props.useSessions && props.sessionId
    ? props.useSessions(s => selectSessionCwd(s, props.sessionId))
    : undefined
  const tabInfo = props.useTabInfo?.()
  const tab = tabInfo?.tab

  return (
    <TexFileTab
      workspace={cwd}
      contentId={tab?.contentId ?? ''}
      visible={Boolean(tab?.visible)}
      navLine={tab?.navigation?.params?.line}
      navRevision={tab?.navigation?.revision}
      lang={lang}
      onOpenPreviewPane={() => {
        tab?.actions.openTab(SIDEBAR_WORKBENCH_KIND, { preferNewPane: true })
      }}
      onOpenExternalFile={(filePath, line) => {
        if (!props.sessionId || !tab) return
        const addr = buildSessionFileAddress(props.sessionId, cwd, filePath)
        tab.actions.openResource(addr, {
          preferNewPane: true,
          params: line ? { line } : undefined,
        })
      }}
    />
  )
}

function SettingsSectionWrapper(props: {
  locale?: LocaleServiceLike
  credentials?: CredentialsRemoteLike
}) {
  const lang = usePluginLang(props.locale)
  return <SettingsPage lang={lang} credentials={props.credentials} />
}

interface DshThemeServiceLike {
  getTheme?(): { active?: { colorScheme?: 'dark' | 'light' } }
}

function attachGlobalHostThemeSync(ctx: Context): {
  syncNow(force?: boolean, darkHint?: boolean): void
  dispose(): void
} {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { syncNow: () => {}, dispose: () => {} }
  }
  if ((window as { __DSH_LATEX_STANDALONE_EXPORTS__?: unknown }).__DSH_LATEX_STANDALONE_EXPORTS__) {
    return { syncNow: () => {}, dispose: () => {} }
  }

  let disposed = false
  let lastKey = ''
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let followUpTimer: ReturnType<typeof setTimeout> | null = null

  const readServiceDarkHint = (): boolean | undefined => {
    try {
      const themeSvc = ctx.get('theme') as DshThemeServiceLike | undefined
      const scheme = themeSvc?.getTheme?.()?.active?.colorScheme
      if (scheme === 'dark') return true
      if (scheme === 'light') return false
    } catch {
      // Ignore if theme service is unavailable.
    }
    return undefined
  }

  const syncNow = (force = false, darkHint?: boolean): void => {
    if (disposed) return
    const resolvedHint = typeof darkHint === 'boolean' ? darkHint : readServiceDarkHint()
    const snapshot = captureHostThemeSnapshot(null, resolvedHint)
    const key = serializeHostThemeSnapshot(snapshot)
    if (!force && key === lastKey) return
    lastKey = key
    void latexApi.syncHostTheme(snapshot)
  }

  const scheduleSync = (delayMs = 50, darkHint?: boolean, withFollowUp = false): void => {
    if (disposed) return
    if (debounceTimer) clearTimeout(debounceTimer)
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      if (disposed) return
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => syncNow(false, darkHint))
      } else {
        syncNow(false, darkHint)
      }
    }, delayMs)
    if (withFollowUp) {
      if (followUpTimer) clearTimeout(followUpTimer)
      followUpTimer = setTimeout(() => {
        followUpTimer = null
        syncNow(false, darkHint)
      }, 260)
    }
  }

  // 1. Official DSH ui-theme `theme/change` event (fires on manual switch, skin override, and automatic `system` OS switch)
  let offThemeChange: (() => void) | null = null
  try {
    const onFn = ctx.on as unknown as (
      event: string,
      listener: (snapshot?: { active?: { colorScheme?: 'dark' | 'light' } }) => void,
    ) => (() => void) | void
    const off = onFn.call(ctx, 'theme/change', snapshot => {
      const scheme = snapshot?.active?.colorScheme
      const hint = scheme === 'dark' ? true : scheme === 'light' ? false : undefined
      scheduleSync(35, hint, true)
    })
    if (typeof off === 'function') offThemeChange = off
  } catch {
    // Fallback to DOM & matchMedia observers below on older/custom DSH builds.
  }

  // 2. DOM attribute & inline-style observers (catches ThemePresenter, dsh-appearance, and custom skins)
  const attrFilter = ['data-ds-dark-theme', 'data-ds-theme-source', 'data-theme', 'class', 'style']
  const domObs = typeof MutationObserver !== 'undefined'
    ? new MutationObserver(() => scheduleSync(45, undefined, false))
    : null
  if (domObs) {
    domObs.observe(document.documentElement, { attributes: true, attributeFilter: attrFilter })
    if (document.body) {
      domObs.observe(document.body, { attributes: true, attributeFilter: attrFilter })
    }
  }

  const headObs = typeof MutationObserver !== 'undefined' && document.head
    ? new MutationObserver(records => {
      for (const rec of records) {
        for (const node of [...rec.addedNodes, ...rec.removedNodes]) {
          if (!(node instanceof Element)) continue
          const tag = node.tagName.toLowerCase()
          if (tag !== 'style' && tag !== 'link') continue
          if (node.getAttribute('data-plugin')?.startsWith('dsh-latex-workshop')) continue
          scheduleSync(60, undefined, true)
          return
        }
      }
    })
    : null
  headObs?.observe(document.head, { childList: true })

  // 3. OS `prefers-color-scheme` automatic change (macOS/Windows/Linux Auto Dark/Light)
  const mq = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null
  const onMqChange = (): void => {
    scheduleSync(60, undefined, true)
  }
  mq?.addEventListener?.('change', onMqChange)

  // 4. Re-check on window focus / visibility restore (covers sleep/wake auto-theme switches)
  const onFocus = (): void => { scheduleSync(40, undefined, false) }
  const onVisibility = (): void => {
    if (document.visibilityState === 'visible') scheduleSync(40, undefined, false)
  }
  window.addEventListener('focus', onFocus)
  document.addEventListener('visibilitychange', onVisibility)

  // Initial sync + delayed sync once DSH ThemePresenter mounts
  syncNow(true)
  const initTimer = setTimeout(() => syncNow(false), 450)

  return {
    syncNow,
    dispose: () => {
      disposed = true
      if (debounceTimer) clearTimeout(debounceTimer)
      if (followUpTimer) clearTimeout(followUpTimer)
      clearTimeout(initTimer)
      try { offThemeChange?.() } catch { /* ignore */ }
      domObs?.disconnect()
      headObs?.disconnect()
      mq?.removeEventListener?.('change', onMqChange)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    },
  }
}

export function apply(ctx: Context): void {
  const locale = ctx.get('locale') as LocaleServiceLike | undefined
  const slots = ctx.get('slots') as SlotsApiLike | undefined
  // DSH 0.4 uses colon-separated associated service keys (`remote:credentials`);
  // fall back to dotted `remote.credentials` and property access for DSH 0.2/0.3 compatibility.
  const credentials = (
    ctx.get('remote:credentials')
    ?? ctx.get('remote.credentials')
    ?? (ctx.get('remote') as { credentials?: CredentialsRemoteLike } | undefined)?.credentials
  ) as CredentialsRemoteLike | undefined
  const getSessions = () => ctx.get('sessions') as SessionsServiceLike | undefined
  const getConversation = () => ctx.get('conversation') as ConversationServiceLike | undefined
  const getDshSideChat = () =>
    (ctx.get('dshSideChat') as DshSideChatServiceLike | undefined)
    ?? (typeof window !== 'undefined'
      ? (window as Window & { __DSH_SIDE_CHAT__?: DshSideChatServiceLike }).__DSH_SIDE_CHAT__
      : undefined)
  const getBetterSidebar = () => ctx.get('betterSidebar') as BetterSidebarServiceLike | undefined
  const getSidebarRight = () => ctx.get('sidebarRight') as SidebarRightServiceLike | undefined
  const getUiWorkspace = () => ctx.get('uiWorkspace') as UiWorkspaceServiceLike | undefined

  const sideChatStore = createSideChatAvailabilityStore(ctx, getDshSideChat, getBetterSidebar)
  ctx.effect(() => () => { sideChatStore.dispose() }, 'dsh-latex-workshop: sidechat availability monitor')

  // Top-level DSH host theme monitor so popped-out standalone windows always follow
  // automatic/manual DSH theme & skin changes even when no inline LaTeX workbench is mounted.
  const hostThemeSync = attachGlobalHostThemeSync(ctx)
  ctx.effect(() => () => { hostThemeSync.dispose() }, 'dsh-latex-workshop: host theme sync')

  // Top-level cross-conversation bridge so popped-out standalone windows can ALWAYS
  // switch DSH back to the originating conversation and focus its composer / side-chat
  // even after the user switched DSH to another conversation.
  ctx.effect(() => connectDshHostBridge({
    onOpen: () => {
      hostThemeSync.syncNow(true)
    },
    onFocusDshSession: ({ workspace, sessionId, target, sideChatProvider }) => {
      const uiWorkspace = getUiWorkspace()
      if (sessionId && typeof uiWorkspace?.openSession === 'function') {
        try { uiWorkspace.openSession(sessionId) } catch { /* ignore */ }
      }
      if (workspace) {
        getWorkspaceStore(workspace).setComposerVisible(true)
      }
      setTimeout(() => {
        try { window.focus() } catch { /* ignore */ }
        if (target === 'sidechat') {
          const dsc = getDshSideChat()
          const bs = getBetterSidebar()
          if (sideChatProvider === 'side-chat' || (!sideChatProvider && dsc && typeof dsc.open === 'function')) {
            void dsc?.open?.({ parentSessionId: sessionId, focus: true })
          } else {
            try {
              if (typeof bs?.openTab === 'function') {
                bs.openTab({ type: 'sidechat' }, sessionId ? { sessionId, cwd: workspace } : undefined)
              } else {
                getSidebarRight()?.openTab?.('sidechat')
              }
            } catch { /* ignore */ }
            setTimeout(focusSideChatInput, 120)
          }
        } else {
          focusSessionComposer(getSessions(), getConversation(), sessionId, workspace)
        }
      }, 90)
    },
    onExternalQuote: ({ workspace, sessionId, target, sideChatProvider, quote }) => {
      const uiWorkspace = getUiWorkspace()
      if (sessionId && typeof uiWorkspace?.openSession === 'function') {
        try { uiWorkspace.openSession(sessionId) } catch { /* ignore */ }
      }
      if (workspace && target === 'composer') {
        getWorkspaceStore(workspace).setComposerVisible(true)
      }
      setTimeout(() => {
        try { window.focus() } catch { /* ignore */ }
        if (target === 'sidechat') {
          appendQuoteToSideChat(quote, {
            preferredProvider: sideChatProvider,
            dshSideChat: getDshSideChat(),
            betterSidebar: getBetterSidebar(),
            sidebarRight: getSidebarRight(),
            sessionId,
            cwd: workspace,
          })
        } else {
          appendQuoteToComposer(quote, getSessions(), getConversation(), sessionId, workspace)
        }
      }, 110)
    },
  }), 'dsh-latex-workshop: host popout bridge')

  // Inject plugin stylesheet
  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.plugin = 'dsh-latex-workshop'
    style.textContent = LATEX_WORKSHOP_CSS
    document.head.appendChild(style)
    return () => { style.remove() }
  }, 'dsh-latex-workshop: styles')

  // Register DSH native quote ReferenceChip source (`dsh-latex-quote`)
  ctx.effect(() => registerLatexQuoteSource(ctx, record => {
    activateLatexConversationTab()
    if (record.workspace && record.file) {
      const store = getWorkspaceStore(record.workspace)
      store.triggerAttentionHighlight({
        id: `quote-${record.ref}`,
        workspace: record.workspace,
        file: record.file,
        line: record.startLine ?? 1,
        endLine: record.endLine ?? record.startLine ?? 1,
        view: record.sourceView,
        openTab: true,
      })
    }
  }), 'dsh-latex-workshop: quote reference source')

  if (!slots) {
    console.warn('[dsh-latex-workshop] slots service not available; skipping UI registrations.')
    return
  }

  // 0. Headless session bridge so AI `latex_navigate_highlight` & popped-out standalone quotes reach DSH
  ctx.effect(() => slots.inject('conversation.input.overlay', () => slots.register({
    name: 'conversation.input.overlay',
    id: 'dsh-latex-navigate-bridge',
    order: 99,
    inject: () => ({
      sessions: getSessions(),
      conversation: getConversation(),
      getDshSideChat,
      getBetterSidebar,
      getSidebarRight,
    }),
  }, LatexNavigateBridge)), 'dsh-latex-workshop: navigate bridge')

  // 1. Conversation View Tab (`对话 | 轨迹 | 话题 | 画廊 | LaTeX`)
  ctx.effect(() => slots.inject('conversation.view', () => slots.register({
    name: 'conversation.view',
    id: 'latex',
    order: 25,
    label: () => tText(getLang(locale), 'tabLabel'),
    inject: () => ({
      locale,
      sessions: getSessions(),
      conversation: getConversation(),
      getDshSideChat,
      getBetterSidebar,
      getSidebarRight,
      sideChatStore,
    }),
  }, ConversationLatexTab)), 'dsh-latex-workshop: conversation.view tab')

  // 2. Settings Section (`settings.section` + `plugins.bundle.config`)
  ctx.effect(() => slots.inject('settings.section', () => slots.register({
    name: 'settings.section',
    id: 'dsh-latex-workshop',
    order: 65,
    label: () => tText(getLang(locale), 'settingsTitle'),
    inject: () => ({ locale, credentials }),
  }, SettingsSectionWrapper)), 'dsh-latex-workshop: settings.section')

  ctx.effect(() => slots.inject('plugins.bundle.config', () => slots.register({
    name: 'plugins.bundle.config',
    key: 'dsh-latex-workshop',
    inject: () => ({ locale, credentials }),
  }, SettingsSectionWrapper)), 'dsh-latex-workshop: plugins.bundle.config')

  // 3. Tool Result Cards in Chat Stream
  for (const toolName of ['latex_build', 'latex_diagnostics', 'latex_wordcount']) {
    ctx.effect(() => slots.inject('tool.call.toolview', () => slots.register({
      name: 'tool.call.toolview',
      key: toolName,
    }, LatexToolCard)), `dsh-latex-workshop: toolview ${toolName}`)
  }

  // 4. Right Sidebar: (a) LaTeX Workbench Page Tab + (b) Resource Tab for *.tex/*.bib/*.cls/*.sty
  ;(ctx.inject as unknown as (services: string[], cb: (owner: Context) => void) => void)(
    ['sidebarRightTabs'],
    owner => {
      const sidebarTabs = owner.get('sidebarRightTabs') as SidebarRightTabsLike | undefined
      const ownerSlots = (owner.get('slots') as SlotsApiLike | undefined) ?? slots
      if (!sidebarTabs || !ownerSlots) return

      // 4a. Dedicated "LaTeX 预览" Workbench Page Tab
      owner.effect(() => sidebarTabs.register({
        id: SIDEBAR_WORKBENCH_ID,
        kind: SIDEBAR_WORKBENCH_KIND,
        priority: 'extension',
        keepMounted: true,
        title: () => tText(getLang(locale), 'sidebarWorkbenchTitle'),
        guide: [{
          id: 'latex-workbench',
          order: 85,
          title: () => tText(getLang(locale), 'sidebarWorkbenchTitle'),
          description: () => tText(getLang(locale), 'sidebarWorkbenchDesc'),
        }],
      }), 'dsh-latex-workshop: sidebar workbench type')

      owner.effect(() => ownerSlots.inject('sidebar.right.pane.tab', () => ownerSlots.register({
        name: 'sidebar.right.pane.tab',
        key: SIDEBAR_WORKBENCH_ID,
        inject: () => ({
          locale,
          sessions: getSessions(),
          conversation: getConversation(),
          getDshSideChat,
          getBetterSidebar,
          getSidebarRight,
          sideChatStore,
        }),
      }, SidebarWorkbenchTab)), 'dsh-latex-workshop: sidebar workbench body')

      // 4b. Multi-File Resource Tab claiming *.tex / *.bib / *.cls / *.sty clicked in DSH 「文件」 tree!
      owner.effect(() => sidebarTabs.register({
        id: SIDEBAR_TEX_EDITOR_ID,
        kind: SIDEBAR_TEX_EDITOR_KIND,
        priority: 'extension',
        keepMounted: true,
        patterns: TEX_FAMILY_PATTERNS,
        canOpen: isLocalSessionFileAddress,
        title: basenameOfAddress,
      }), 'dsh-latex-workshop: sidebar tex resource type')

      owner.effect(() => ownerSlots.inject('sidebar.right.pane.tab', () => ownerSlots.register({
        name: 'sidebar.right.pane.tab',
        key: SIDEBAR_TEX_EDITOR_ID,
        inject: () => ({ locale }),
      }, SidebarTexFileTab)), 'dsh-latex-workshop: sidebar tex resource body')
    },
  )
}

// Re-export LatexWorkbench & stylesheet so standalone pop-out windows reuse `lib/client.js` directly.
export { LatexWorkbench, LATEX_WORKSHOP_CSS }
