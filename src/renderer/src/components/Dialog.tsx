import { useEffect, useRef, type ReactNode } from 'react'

/** Modal dialog: Esc cancels, clicks on the backdrop cancel, focus starts inside. */
export function Dialog({
  title,
  children,
  actions,
  onCancel,
  testId,
  wide,
  onEnter
}: {
  title: string
  children?: ReactNode
  actions: ReactNode
  onCancel: () => void
  testId?: string
  wide?: boolean
  /** Enter in a text field runs this (the default action). */
  onEnter?: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const cancelRef = useRef(onCancel)
  cancelRef.current = onCancel
  useEffect(() => {
    const el = ref.current
    el?.querySelector<HTMLElement>('input:not([type=checkbox]):not([type=radio]), select, textarea, button.btn-primary, button.btn-danger')?.focus()
  }, [])
  // Escape closes the dialog wherever the focus is (also when it fell back to the page body).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      cancelRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div
        ref={ref}
        className={`dialog${wide ? ' wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && onEnter && (e.target as HTMLElement).tagName === 'INPUT') {
            e.preventDefault()
            onEnter()
          }
        }}
      >
        <h3>{title}</h3>
        {children && <div className="dialog-body">{children}</div>}
        <div className="dialog-actions">{actions}</div>
      </div>
    </div>
  )
}

export function Kbd({ keys }: { keys: string }) {
  return (
    <span className="kbd-combo">
      {keys.split(' / ').map((alt, i) => (
        <span key={i}>
          {i > 0 && <span className="muted"> / </span>}
          {alt.split('+').map((k, j) => (
            <kbd key={j}>{k || '+'}</kbd>
          ))}
        </span>
      ))}
    </span>
  )
}
