/**
 * Lightweight delegated hover tooltip for `.dsh-lw-root`:
 * - Intercepts any descendant with `[title]` or `[data-lw-tip]`
 * - Suppresses slow native OS tooltip while hovered and renders a crisp, fast (240ms),
 *   viewport-clamped `position: fixed` tooltip above all panes & overflow containers
 * - Automatically cleans up on pointer leave, click, scroll, Escape, or unmount
 */

let sharedTipEl: HTMLDivElement | null = null

function ensureTipElement(): HTMLDivElement | null {
  if (typeof document === 'undefined' || !document.body) return null
  if (sharedTipEl && document.body.contains(sharedTipEl)) return sharedTipEl
  const el = document.createElement('div')
  el.className = 'dsh-lw-floating-tip'
  el.setAttribute('role', 'tooltip')
  el.style.display = 'none'
  document.body.appendChild(el)
  sharedTipEl = el
  return el
}

function hideSharedTip(): void {
  if (!sharedTipEl) return
  sharedTipEl.style.display = 'none'
  sharedTipEl.classList.remove('visible')
}

export function attachTooltipDelegation(root: HTMLElement): () => void {
  let activeTarget: HTMLElement | null = null
  let showTimer: ReturnType<typeof setTimeout> | null = null

  const clearTimer = (): void => {
    if (showTimer) {
      clearTimeout(showTimer)
      showTimer = null
    }
  }

  const restoreNativeTitle = (el: HTMLElement | null): void => {
    if (!el) return
    const saved = el.getAttribute('data-lw-stashed-title')
    if (saved !== null) {
      el.setAttribute('title', saved)
      el.removeAttribute('data-lw-stashed-title')
    }
  }

  const dismiss = (): void => {
    clearTimer()
    restoreNativeTitle(activeTarget)
    activeTarget = null
    hideSharedTip()
  }

  const findTipTarget = (start: EventTarget | null): HTMLElement | null => {
    if (!(start instanceof Element)) return null
    let cur: Element | null = start
    while (cur && cur !== root) {
      if (cur instanceof HTMLElement) {
        const hasTip = cur.getAttribute('data-lw-tip')
          || cur.getAttribute('title')
          || cur.getAttribute('data-lw-stashed-title')
        if (hasTip && hasTip.trim()) return cur
      }
      cur = cur.parentElement
    }
    return null
  }

  const positionAndShow = (target: HTMLElement, text: string): void => {
    const tip = ensureTipElement()
    if (!tip || !document.body.contains(target)) return
    const rect = target.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return

    tip.textContent = text
    tip.style.display = 'block'
    tip.style.left = '-9999px'
    tip.style.top = '-9999px'

    const tipRect = tip.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const gap = 7

    let top = rect.bottom + gap
    if (top + tipRect.height > vh - 8) {
      top = Math.max(8, rect.top - tipRect.height - gap)
    }
    let left = rect.left + rect.width / 2 - tipRect.width / 2
    left = Math.max(8, Math.min(vw - tipRect.width - 8, left))

    tip.style.left = `${Math.round(left)}px`
    tip.style.top = `${Math.round(top)}px`
    requestAnimationFrame(() => {
      if (activeTarget === target && sharedTipEl) {
        sharedTipEl.classList.add('visible')
      }
    })
  }

  const onMouseOver = (ev: MouseEvent): void => {
    const target = findTipTarget(ev.target)
    if (target === activeTarget) return
    dismiss()
    if (!target) return

    const nativeTitle = target.getAttribute('title')
    const tipText = (target.getAttribute('data-lw-tip') || nativeTitle || '').trim()
    if (!tipText) return

    if (nativeTitle) {
      target.setAttribute('data-lw-stashed-title', nativeTitle)
      target.removeAttribute('title')
    }
    activeTarget = target
    showTimer = setTimeout(() => {
      showTimer = null
      if (activeTarget === target) {
        positionAndShow(target, tipText)
      }
    }, 240)
  }

  const onMouseOut = (ev: MouseEvent): void => {
    if (!activeTarget) return
    const related = ev.relatedTarget
    if (related instanceof Node && activeTarget.contains(related)) return
    dismiss()
  }

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') dismiss()
  }

  root.addEventListener('mouseover', onMouseOver, true)
  root.addEventListener('mouseout', onMouseOut, true)
  root.addEventListener('mousedown', dismiss, true)
  root.addEventListener('scroll', dismiss, true)
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('blur', dismiss)

  return () => {
    dismiss()
    root.removeEventListener('mouseover', onMouseOver, true)
    root.removeEventListener('mouseout', onMouseOut, true)
    root.removeEventListener('mousedown', dismiss, true)
    root.removeEventListener('scroll', dismiss, true)
    window.removeEventListener('keydown', onKeyDown, true)
    window.removeEventListener('blur', dismiss)
  }
}
