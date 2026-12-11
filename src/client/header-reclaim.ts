/**
 * Reclaims empty vertical dead space in Row 2 of DSH's conversation `<header>`
 * when a skin (e.g. `dsh-claude-style` / `dsh-style-plus` on macOS) lifts the
 * view-tab pill up onto Row 1 via `translateY(--dsh-view-tabs-shift)` while
 * leaving `<header>`'s `min-height: 76px` unchanged.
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
  if (!Number.isFinite(headerHeight) || headerHeight < 52) return 0

  const minDead = input.minDeadSpacePx ?? 12
  const maxDead = input.maxDeadSpacePx ?? 44
  const clearance = input.clearancePx ?? 6

  const occupiedBottom = Math.max(input.row1Bottom, input.tabsBottom)
  if (!Number.isFinite(occupiedBottom) || occupiedBottom <= input.headerTop) return 0

  const raw = Math.floor(input.headerBottom - occupiedBottom - clearance)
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

function maxVisibleBottom(elements: Iterable<Element>): number {
  let maxBottom = 0
  for (const el of elements) {
    const rect = el.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0 && rect.bottom > maxBottom) {
      maxBottom = rect.bottom
    }
  }
  return maxBottom
}

/**
 * Measures the live empty vertical band at the bottom of DSH's conversation header.
 * Returns `0` whenever tabs occupy Row 2 (default DSH theme or narrow window where
 * lifted tabs clash with title/actions), or when the header is already compact.
 */
export function measureHeaderDeadSpace(headerEl: HTMLElement): number {
  const headerRect = headerEl.getBoundingClientRect()
  if (headerRect.height < 52 || headerRect.width <= 0) return 0

  const directChildren = Array.from(headerEl.children)
  const nonTabChildren = directChildren.filter(child => !isTabsRowElement(child))
  const row1Bottom = maxVisibleBottom(nonTabChildren)

  const tabsRow = headerEl.querySelector<HTMLElement>(
    '[data-dsh-view-tabs-row], [data-conversation-tabs], [data-dsh-view-tabs]',
  )
  if (!tabsRow) return 0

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
  const convRoot = contentEl?.parentElement ?? null
  const headerEl =
    convRoot?.querySelector<HTMLElement>(':scope > header') ??
    convRoot?.querySelector<HTMLElement>(':scope > [data-dsh-claude-part~="conversation-header"]') ??
    null

  if (!contentEl || !headerEl) {
    return () => undefined
  }

  let disposed = false
  let rafId: number | null = null
  let lastPx = -1

  const applyNow = (): void => {
    if (disposed) return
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

  applyNow()
  const t1 = window.setTimeout(schedule, 120)
  const t2 = window.setTimeout(schedule, 450)

  let ro: ResizeObserver | null = null
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(schedule)
    ro.observe(headerEl)
    if (convRoot) ro.observe(convRoot)
  }

  let mo: MutationObserver | null = null
  if (typeof MutationObserver !== 'undefined') {
    mo = new MutationObserver(schedule)
    mo.observe(headerEl, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'data-dsh-titlebar-tabs', 'data-dsh-view-tabs-row', 'data-dsh-view-tabs'],
    })
  }

  window.addEventListener('resize', schedule)

  return () => {
    disposed = true
    window.clearTimeout(t1)
    window.clearTimeout(t2)
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId)
      rafId = null
    }
    ro?.disconnect()
    mo?.disconnect()
    window.removeEventListener('resize', schedule)
    contentEl.style.removeProperty('--dsh-lw-header-reclaim')
    headerEl.removeAttribute('data-dsh-latex-reclaim-header')
    rootEl.removeAttribute('data-dsh-latex-reclaimed')
  }
}
