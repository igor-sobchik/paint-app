import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { formatKeys } from '../lib/platform'

export type MenuEntry =
  | {
      label: ReactNode
      shortcut?: string
      disabled?: boolean
      checked?: boolean
      testId?: string
      onSelect: () => void
    }
  | 'separator'

/** A small keyboard-accessible menu at viewport coordinates (x, y). */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuEntry[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    setPos({ left: Math.max(4, Math.min(x, window.innerWidth - width - 4)), top: Math.max(4, Math.min(y, window.innerHeight - height - 4)) })
  }, [x, y, items.length])

  useLayoutEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
  }, [x, y])

  useEffect(() => {
    const outside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const close = () => onClose()
    window.addEventListener('mousedown', outside, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('mousedown', outside, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [onClose])

  function onKeyDown(e: React.KeyboardEvent) {
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'Escape') onClose()
    else if (e.key === 'ArrowDown') buttons[(i + 1) % buttons.length]?.focus()
    else if (e.key === 'ArrowUp') buttons[(i - 1 + buttons.length) % buttons.length]?.focus()
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  const hasChecks = items.some((it) => it !== 'separator' && it.checked !== undefined)
  return (
    <div ref={ref} className={`ctx-menu${hasChecks ? ' has-checks' : ''}`} style={pos} role="menu" onKeyDown={onKeyDown} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) =>
        it === 'separator' ? (
          <div key={i} className="ctx-sep" />
        ) : (
          <button
            key={i}
            role="menuitem"
            disabled={it.disabled}
            data-testid={it.testId}
            onClick={() => {
              onClose()
              it.onSelect()
            }}
          >
            <span className="ctx-label">
              {it.checked !== undefined && <span className="ctx-check">{it.checked ? '✓' : ''}</span>}
              {it.label}
            </span>
            {it.shortcut && <kbd>{formatKeys(it.shortcut)}</kbd>}
          </button>
        )
      )}
    </div>
  )
}

/** A button that opens a dropdown menu below itself. */
export function MenuButton({ label, items, className, title, testId }: { label: ReactNode; items: MenuEntry[]; className?: string; title?: string; testId?: string }) {
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null)
  return (
    <>
      <button
        className={className ?? 'btn btn-small'}
        title={title}
        data-testid={testId}
        aria-haspopup="menu"
        aria-expanded={!!open}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setOpen(open ? null : { x: r.left, y: r.bottom + 2 })
        }}
      >
        {label}
      </button>
      {open && <ContextMenu x={open.x} y={open.y} items={items} onClose={() => setOpen(null)} />}
    </>
  )
}
