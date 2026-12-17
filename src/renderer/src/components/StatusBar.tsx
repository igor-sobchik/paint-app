import { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useEditor } from '../store/editor'
import { useCursor } from '../tools/controller'
import { selectionBounds } from '../store/editor'

export function StatusBar() {
  const tab = useEditor((s) => s.tabs.find((t) => t.id === s.activeId) ?? null)
  const toast = useEditor((s) => s.ui.toast)
  const busy = useEditor((s) => s.ui.busy)
  const pos = useCursor((s) => s.pos)
  const sel = useEditor(useShallow((s) => s.selectedObjects()))
  const [visibleToast, setVisibleToast] = useState(toast)

  useEffect(() => {
    setVisibleToast(toast)
    if (!toast) return
    const t = setTimeout(() => setVisibleToast(null), toast.level === 'error' ? 12000 : 6000)
    return () => clearTimeout(t)
  }, [toast])

  const b = sel.length ? selectionBounds(sel) : null
  return (
    <footer className="statusbar" data-testid="statusbar">
      {tab && (
        <span data-testid="canvas-size">
          {tab.doc.width} × {tab.doc.height} px
        </span>
      )}
      {pos && tab && (
        <span data-testid="cursor-pos" className="mono-num">
          {Math.floor(pos.x)}, {Math.floor(pos.y)}
        </span>
      )}
      {b && (
        <span data-testid="selection-size">
          {sel.length} selected · {Math.round(b.w)} × {Math.round(b.h)}
        </span>
      )}
      {tab && <span>{tab.doc.objects.length} objects</span>}
      {tab && <span>{Math.round(tab.view.zoom * 100)}%</span>}
      <span className="spacer" />
      {busy ? (
        <span>{busy}…</span>
      ) : (
        visibleToast && (
          <span className={`log ${visibleToast.level}`} title={visibleToast.text} data-testid="last-log" data-level={visibleToast.level}>
            {visibleToast.text}
          </span>
        )
      )}
    </footer>
  )
}
