/**
 * Lightweight native-feeling context menu used by the LaTeX directory tree & code editor.
 * Automatically clamps itself inside the viewport and closes on outside click, scroll, or Escape.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

export type ContextMenuEntry =
  | {
      type: 'item'
      id: string
      label: string
      shortcut?: string
      icon?: ReactNode
      disabled?: boolean
      danger?: boolean
      onSelect: () => void
    }
  | {
      type: 'separator'
      id: string
    }

export interface ContextMenuProps {
  x: number
  y: number
  items: ContextMenuEntry[]
  onClose: () => void
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y })

  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const left = Math.max(8, Math.min(x, vw - rect.width - 8))
    const top = Math.max(8, Math.min(y, vh - rect.height - 8))
    setPos({ left, top })
  }, [x, y, items.length])

  useEffect(() => {
    const onMouseDown = (ev: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(ev.target as Node)) {
        onClose()
      }
    }
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') onClose()
    }
    const onBlur = (): void => onClose()
    window.addEventListener('mousedown', onMouseDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onBlur)
    window.addEventListener('resize', onBlur)
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('resize', onBlur)
    }
  }, [onClose])

  return (
    <div
      ref={menuRef}
      role="menu"
      className="dsh-lw-ctx-menu"
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={ev => ev.preventDefault()}
    >
      {items.map(item => {
        if (item.type === 'separator') {
          return <div key={item.id} className="dsh-lw-ctx-sep" role="separator" />
        }
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={`dsh-lw-ctx-item ${item.danger ? 'danger' : ''}`}
            onClick={() => {
              onClose()
              item.onSelect()
            }}
          >
            {item.icon ? <span className="dsh-lw-ctx-icon">{item.icon}</span> : null}
            <span className="dsh-lw-ctx-label">{item.label}</span>
            {item.shortcut ? <span className="dsh-lw-ctx-kbd">{item.shortcut}</span> : null}
          </button>
        )
      })}
    </div>
  )
}
