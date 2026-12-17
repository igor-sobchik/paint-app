// The recognized-text layer over the canvas (see textRecognition.ts): the picture is dimmed except
// the words; drag across words to select them (like the Snipping Tool's text actions), double-click
// selects a line, Ctrl+C copies. A small panel shows the engine, Copy buttons and the whole text.
// The wheel, the middle button and Space+drag still zoom and pan.

import { useEffect, useRef, useState } from 'react'
import { allText, wordAt } from '../model/ocrText'
import type { Point } from '../model/types'
import { useEditor } from '../store/editor'
import { closeTextLayer, copyRecognized, selectAllRecognized, selectWords, useTextLayer } from '../textRecognition'
import { editor } from '../tools/controller'
import { formatKeys } from '../lib/platform'
import { ContextMenu, type MenuEntry } from './ContextMenu'

const ENGINE_NAME = { snipping: 'Snipping Tool engine', windows: 'Windows OCR' } as const

export function TextLayer() {
  const t = useTextLayer()
  const view = useEditor((s) => s.tabs.find((x) => x.id === t.tabId)?.view)
  const activeId = useEditor((s) => s.activeId)
  const hostRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointerId: number } | null>(null)
  const [cursor, setCursor] = useState('default')
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)

  // The wheel zooms and pans as on the canvas (non-passive to keep the page still).
  useEffect(() => {
    const el = hostRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      editor.wheel(e)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [t.status])

  if (t.status === 'idle' || t.tabId !== activeId || !view) return null

  const layout = t.layout
  const toS = (p: Point) => ({ x: p.x * view.zoom + view.panX, y: p.y * view.zoom + view.panY })
  const pts = (q: Point[]) => q.map((p) => toS(p)).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
  const lo = Math.min(t.anchor, t.focus)
  const hi = Math.max(t.anchor, t.focus)
  const area = t.area
  const a0 = area ? toS({ x: area.x, y: area.y }) : null
  const a1 = area ? toS({ x: area.x + area.w, y: area.y + area.h }) : null

  const worldAt = (e: React.PointerEvent | React.MouseEvent): Point => {
    const r = hostRef.current!.getBoundingClientRect()
    return editor.screenToWorld({ x: e.clientX - r.left, y: e.clientY - r.top })
  }
  /** Near a word: within ~10 screen px. */
  const nearTol = () => 10 / view.zoom

  const onPointerDown = (e: React.PointerEvent) => {
    setMenu(null)
    if (e.button !== 0 || editor.spaceDown) {
      // Panning (middle button, Space) goes to the canvas; it captures the pointer from here on.
      if (e.button === 1 || editor.spaceDown) editor.pointerDown(e.nativeEvent)
      return
    }
    if (!layout) return
    e.preventDefault()
    hostRef.current?.setPointerCapture(e.pointerId)
    drag.current = { pointerId: e.pointerId }
    const w = wordAt(layout, worldAt(e), nearTol())
    if (w >= 0 && e.shiftKey && t.anchor >= 0) selectWords(t.anchor, w)
    else selectWords(w, w)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!layout) return
    const p = worldAt(e)
    if (drag.current?.pointerId === e.pointerId) {
      // While dragging, the nearest word follows the pointer (like selecting text in a document).
      const w = wordAt(layout, p)
      if (w < 0) return
      const s = useTextLayer.getState()
      selectWords(s.anchor < 0 ? w : s.anchor, w)
      return
    }
    const over = wordAt(layout, p, nearTol()) >= 0
    setCursor(over ? 'text' : 'default')
  }
  const onPointerUp = (e: React.PointerEvent) => {
    if (drag.current?.pointerId === e.pointerId) drag.current = null
  }
  const onDoubleClick = (e: React.MouseEvent) => {
    if (!layout) return
    const w = wordAt(layout, worldAt(e), nearTol())
    if (w < 0) return
    const line = layout.lines[layout.words[w].line]
    selectWords(line.first, line.last)
  }

  const hasSel = t.anchor >= 0
  const menuItems: MenuEntry[] = [
    { label: 'Copy', shortcut: 'Ctrl+C', disabled: !hasSel, onSelect: () => void copyRecognized('selection') },
    { label: 'Copy all text', onSelect: () => void copyRecognized('all') },
    { label: 'Select all text', shortcut: 'Ctrl+A', onSelect: selectAllRecognized },
    'separator',
    { label: 'Close text', shortcut: 'Esc', onSelect: closeTextLayer }
  ]

  const words = layout?.words.length ?? 0
  return (
    <>
    <div
      ref={hostRef}
      className="text-layer"
      data-testid="text-layer"
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!layout) return
        // Right-click on an unselected word selects it first.
        const w = wordAt(layout, worldAt(e), nearTol())
        if (w >= 0 && (t.anchor < 0 || w < lo || w > hi)) selectWords(w, w)
        setMenu({ x: e.clientX, y: e.clientY })
      }}
    >
      <svg className="text-layer-svg" width="100%" height="100%">
        <defs>
          <mask id="text-layer-mask">
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {layout?.words.map((w) => <polygon key={w.index} points={pts(w.quad)} fill="black" />)}
          </mask>
        </defs>
        {a0 && a1 && (
          <rect
            className={`text-layer-dim${t.status === 'busy' ? ' busy' : ''}`}
            x={a0.x}
            y={a0.y}
            width={Math.max(0, a1.x - a0.x)}
            height={Math.max(0, a1.y - a0.y)}
            mask="url(#text-layer-mask)"
          />
        )}
        {layout?.words.map((w) => (
          <polygon key={w.index} className={`text-layer-word${hasSel && w.index >= lo && w.index <= hi ? ' selected' : ''}`} points={pts(w.quad)} data-word={w.index}>
            <title>{w.text}</title>
          </polygon>
        ))}
      </svg>
      <div className="text-panel" data-testid="text-panel" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
        {t.status === 'busy' ? (
          <div className="text-panel-head">
            <span className="text-panel-spinner" />
            <span>Reading text…</span>
            <button className="btn-icon text-panel-close" onClick={closeTextLayer} title="Cancel (Esc)" aria-label="Cancel">
              ×
            </button>
          </div>
        ) : (
          <>
            <div className="text-panel-head">
              <span className="text-panel-title" data-testid="text-panel-title">
                {words ? `${layout!.lines.length} line${layout!.lines.length === 1 ? '' : 's'}, ${words} word${words === 1 ? '' : 's'}` : 'No text found'}
              </span>
              <span className="muted text-panel-engine" title={`${t.engine ? ENGINE_NAME[t.engine] : ''}, ${t.ms} ms`}>
                {t.engine ? ENGINE_NAME[t.engine] : ''}
              </span>
              <button className="btn-icon text-panel-close" onClick={closeTextLayer} title="Close (Esc)" aria-label="Close text" data-testid="text-close">
                ×
              </button>
            </div>
            <div className="text-panel-actions">
              <button className="btn btn-small btn-primary" disabled={!words} onClick={() => void copyRecognized('selection')} title={`Copy the selected words, or all the text (${formatKeys('Ctrl+C')})`} data-testid="text-copy">
                {hasSel ? 'Copy selected' : 'Copy all'}
              </button>
              {hasSel && (
                <button className="btn btn-small" onClick={() => void copyRecognized('all')} data-testid="text-copy-all">
                  Copy all
                </button>
              )}
              <button className="btn btn-small" disabled={!words} onClick={() => useTextLayer.setState({ panel: !t.panel })} aria-expanded={t.panel} data-testid="text-show">
                {t.panel ? 'Hide text' : 'Show text'}
              </button>
            </div>
            {t.panel && layout && <textarea className="text-panel-text" readOnly value={allText(layout)} spellCheck={false} data-testid="text-panel-text" />}
            <div className="text-panel-hint muted">Drag across words to select · double-click: line</div>
          </>
        )}
      </div>
    </div>
    {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />}
    </>
  )
}
