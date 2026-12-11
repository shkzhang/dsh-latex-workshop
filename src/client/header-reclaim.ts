/**
 * Reclaims empty vertical dead space in DSH's conversation `<header>` when a skin
 * (e.g. `dsh-claude-style` / `dsh-style-plus`) lifts view tabs onto Row 1 via
 * `translateY(--dsh-view-tabs-shift)` or lifts header clusters into the titlebar
 * band while leaving `<header>`'s `min-height: 76px` flow unchanged.
 *
 * Crucially, this NEVER shrinks `<header>` or collapses `[data-dsh-view-tabs-row]`,
 * so `view-tabs.ts` never miscomputes `naturalTop` and tab pills never jump or clip.
 * Instead, `[data-conversation-content]` pulls upward over the measured empty band
 * below Row 1 + lifted pills and resets cleanly on unmount.
 */

export interface HeaderDeadSpaceInput {
  headerTop: number
  headerBottom: number
  row1Bottom: number
  tabsBottom: number
  minDeadSpacePx?: number
  maxDeadSpacePx?: number
  clearancePx?: number
}

/**
 * Pure calculation for how many pixels of empty dead space exist at the bottom
 * of the conversation `<header>` below both Row 1 (title/actions) and the
 * rendered visual bounding box of the view tabs.
 */
export function computeHeaderDeadSpacePx(input: HeaderDeadSpaceInput): number {
  const headerHeight = input.headerBottom - input.headerTop
  if (!Number.isFinite(headerHeight) || headerHeight < 32) return 0

  const minDead = input.minDeadSpacePx ?? 12
  const clearance = input.clearancePx ?? 6

  const occupiedBottom = Math.max(input.row1Bottom, input.tabsBottom)
  if (!Number.isFinite(occupiedBottom) || occupiedBottom <= 0) return 0

  // If every visible element inside `<header>` (title, actions, tabs) was lifted
  // into a fixed titlebar band strictly above `headerTop`, the entire header flow
  // box is dead space; clamp occupiedBottom to `headerTop` and allow reclaiming up
  // to the header's height (capped at 72px). Otherwise cap at `maxDeadSpacePx` (44px).
  const allLiftedAboveHeader = occupiedBottom <= input.headerTop
  const effectiveOccupiedBottom = allLiftedAboveHeader ? input.headerTop : occupiedBottom
  const defaultMax = allLiftedAboveHeader ? Math.min(Math.floor(headerHeight), 72) : 44
  const maxDead = input.maxDeadSpacePx ?? defaultMax

  const raw = Math.floor(input.headerBottom - effectiveOccupiedBottom - clearance)
  if (raw < minDead) return 0
  return Math.min(raw, maxDead)
}

function isTabsRowElement(el: Element): boolean {
  return (
    el.hasAttribute('data-conversation-tabs') ||
    el.hasAttribute('data-dsh-view-tabs-row') ||
    el.hasAttribute('data-dsh-view-tabs')
  )
}

function isHiddenByStyle(el: Element): boolean {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return false
  try {
    const style = window.getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden') return true
  } catch {
    // Ignore detached / JSDOM edge cases
  }
  return false
}

function hasDirectTextContent(el: Element): boolean {
  for (let node = el.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 3 && node.textContent && node.textContent.trim().length > 0) {
      return true
    }
  }
  return false
}

const LEAF_VISUAL_TAGS = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'SVG', 'IMG', 'CANVAS', 'VIDEO'])

function maxVisibleBottom(elements: Iterable<Element>): number {
  let maxBottom = 0
  for (const el of elements) {
    if (isHiddenByStyle(el)) continue
    const rect = el.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0 && rect.bottom > maxBottom) {
      maxBottom = rect.bottom
    }
  }
  return maxBottom
}

/**
 * Recursively measures the rendered bottom of all visible non-tab content inside
 * `<header>`, cleanly unwrapping slot wrappers (`[data-slot="conversation.session.header"]`),
 * `display: contents` wrappers, and flex rows whose children may have been lifted
 * to `position: fixed` by `header-band.ts`.
 */
function measureNonTabContentBottom(container: Element, tabsRow: Element): number {
  let maxBottom = 0
  const children = Array.from(container.children)
  for (const child of children) {
    if (child === tabsRow || isTabsRowElement(child)) continue
    if (isHiddenByStyle(child)) continue

    // Wrapper contains the tabs row (e.g. `<div data-slot="conversation.session.header">`)
    if (child.contains(tabsRow)) {
      const nested = measureNonTabContentBottom(child, tabsRow)
      if (nested > maxBottom) maxBottom = nested
      continue
    }

    const rect = child.getBoundingClientRect()
    const tag = child.tagName?.toUpperCase() || ''

    // Interactive / media elements or nodes with direct text are measured directly
    if (LEAF_VISUAL_TAGS.has(tag) || hasDirectTextContent(child)) {
      if (rect.width > 0 && rect.height > 0 && rect.bottom > maxBottom) {
        maxBottom = rect.bottom
      }
      continue
    }

    // Structural container: descend into children so empty rows (whose children were
    // lifted via `position: fixed`) or `display: contents` wrappers don't falsely
    // report the unlifted flow height.
    if (child.children.length > 0) {
      const nested = measureNonTabContentBottom(child, tabsRow)
      if (nested > maxBottom) maxBottom = nested
    } else if (rect.width > 0 && rect.height > 0 && rect.bottom > maxBottom) {
      // Leaf element without children (e.g. mock / styled indicator)
      maxBottom = rect.bottom
    }
  }
  return maxBottom
}

/**
 * Resolves the conversation `<header>` element belonging to the same conversation
 * panel as `contentEl`, traversing DSH's `[data-slot="conversation.header"]` wrapper
 * while ignoring any `<header>` elements nested inside `contentEl`.
 */
export function findConversationHeader(convRoot: HTMLElement | null, contentEl: HTMLElement | null): HTMLElement | null {
  if (!convRoot) return null
  const selectors = [
    '[data-slot="conversation.header"] header',
    '[data-slot="conversation.header"] [data-dsh-claude-part~="conversation-header"]',
    '[data-dsh-claude-part~="conversation-header"]',
    ':scope > header',
    'header',
  ]
  for (const selector of selectors) {
    const candidates = Array.from(convRoot.querySelectorAll<HTMLElement>(selector))
    for (const candidate of candidates) {
      if (contentEl && contentEl.contains(candidate)) continue
      return candidate
    }
  }
  return null
}

/**
 * Measures the live empty vertical band at the bottom of DSH's conversation header.
 * Returns `0` whenever tabs occupy Row 2 (default DSH theme or narrow window where
 * lifted tabs clash with title/actions), or when the header is already compact.
 */
export function measureHeaderDeadSpace(headerEl: HTMLElement): number {
  const headerRect = headerEl.getBoundingClientRect()
  if (headerRect.height < 32 || headerRect.width <= 0) return 0

  const tabsRow = headerEl.querySelector<HTMLElement>(
    '[data-dsh-view-tabs-row], [data-dsh-view-tabs], [data-conversation-tabs]',
  )
  if (!tabsRow) return 0

  const row1Bottom = measureNonTabContentBottom(headerEl, tabsRow)

  // In `dsh-claude-style`'s row shape, `transform: translateY(...)` is applied to
  // `[data-dsh-view-tabs-row] > *` (the pill plate & overflow button), while the
  // row wrapper itself stays in Row 2 flow. Measuring visible direct children gives
  // the actual rendered visual bottom for BOTH lifted and unlifted states.
  let tabsBottom = 0
  if (tabsRow.children.length > 0) {
    tabsBottom = maxVisibleBottom(Array.from(tabsRow.children))
  }
  if (tabsBottom <= 0) {
    const rowRect = tabsRow.getBoundingClientRect()
    tabsBottom = rowRect.height > 0 ? rowRect.bottom : 0
  }

  return computeHeaderDeadSpacePx({
    headerTop: headerRect.top,
    headerBottom: headerRect.bottom,
    row1Bottom,
    tabsBottom,
  })
}

/**
 * Binds live measurement + CSS variable updates for reclaiming empty header Row 2
 * while the full-canvas LaTeX conversation tab is mounted.
 */
export function attachHeaderDeadSpaceReclaim(rootEl: HTMLElement): () => void {
  const contentEl = rootEl.closest<HTMLElement>('[data-conversation-content]')
  const convRoot = rootEl.closest<HTMLElement>('[data-phase]') ?? contentEl?.parentElement ?? null
  let headerEl = findConversationHeader(convRoot, contentEl)

  if (!contentEl || !convRoot) {
    return () => undefined
  }

  let disposed = false
  let rafId: number | null = null
  let lastPx = -1
  let observedHeader: HTMLElement | null = null

  const clearHeaderAttrs = (el: HTMLElement | null): void => {
    el?.removeAttribute('data-dsh-latex-reclaim-header')
  }

  const applyNow = (): void => {
    if (disposed) return
    if (!headerEl || !headerEl.isConnected) {
      clearHeaderAttrs(headerEl)
      headerEl = findConversationHeader(convRoot, contentEl)
      lastPx = -1
      if (headerEl && headerEl !== observedHeader) {
        if (observedHeader) ro?.unobserve(observedHeader)
        ro?.observe(headerEl)
        observedHeader = headerEl
      }
    }
    if (!headerEl) {
      contentEl.style.removeProperty('--dsh-lw-header-reclaim')
      rootEl.removeAttribute('data-dsh-latex-reclaimed')
      return
    }
    const px = measureHeaderDeadSpace(headerEl)
    if (px === lastPx) return
    lastPx = px
    if (px > 0) {
      contentEl.style.setProperty('--dsh-lw-header-reclaim', `${px}px`)
      headerEl.setAttribute('data-dsh-latex-reclaim-header', '1')
      rootEl.setAttribute('data-dsh-latex-reclaimed', 'true')
    } else {
      contentEl.style.removeProperty('--dsh-lw-header-reclaim')
      headerEl.removeAttribute('data-dsh-latex-reclaim-header')
      rootEl.removeAttribute('data-dsh-latex-reclaimed')
    }
  }

  const schedule = (): void => {
    if (disposed || rafId !== null) return
    rafId = window.requestAnimationFrame(() => {
      rafId = null
      applyNow()
    })
  }

  let ro: ResizeObserver | null = null
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(schedule)
    ro.observe(convRoot)
    if (headerEl) {
      ro.observe(headerEl)
      observedHeader = headerEl
    }
  }

  applyNow()
  const t1 = window.setTimeout(schedule, 120)
  const t2 = window.setTimeout(schedule, 450)
  const t3 = window.setTimeout(schedule, 1000)

  let mo: MutationObserver | null = null
  if (typeof MutationObserver !== 'undefined') {
    mo = new MutationObserver(schedule)
    mo.observe(headerEl ?? convRoot, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: [
        'style',
        'class',
        'data-dsh-titlebar-tabs',
        'data-dsh-view-tabs-row',
        'data-dsh-view-tabs',
        'data-dsh-header-band',
        'data-dsh-claude-part',
        'data-dsh-claude-holds',
      ],
    })
  }

  window.addEventListener('resize', schedule)

  return () => {
    disposed = true
    window.clearTimeout(t1)
    window.clearTimeout(t2)
    window.clearTimeout(t3)
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId)
      rafId = null
    }
    ro?.disconnect()
    mo?.disconnect()
    window.removeEventListener('resize', schedule)
    contentEl.style.removeProperty('--dsh-lw-header-reclaim')
    clearHeaderAttrs(headerEl)
    rootEl.removeAttribute('data-dsh-latex-reclaimed')
  }
}
