// The right panel: Layers (every object, top first), Properties of the selection, History.

import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import * as cmd from '../commands'
import { localBounds } from '../model/geometry'
import { SHAPE_KINDS } from '../model/shapes'
import type { PaintObject } from '../model/types'
import { useEditor } from '../store/editor'
import { editor } from '../tools/controller'
import { ColorField } from './ColorPicker'
import { Icons } from './Icons'
import { drawObject, worldAABBOf } from './thumbs'

type Tab = 'layers' | 'properties' | 'history'

export function Sidebar() {
  const tabSel = useEditor((s) => s.ui.sidebarTab)
  const setUi = useEditor((s) => s.setUi)
  return (
    <aside className="sidebar" data-testid="sidebar">
      <div className="sidebar-tabs">
        {(['layers', 'properties', 'history'] as Tab[]).map((t) => (
          <button key={t} className={tabSel === t ? 'active' : ''} onClick={() => setUi({ sidebarTab: t })} data-testid={`sidebar-${t}`}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      {tabSel === 'layers' && <LayersPanel />}
      {tabSel === 'properties' && <PropertiesPanel />}
      {tabSel === 'history' && <HistoryPanel />}
    </aside>
  )
}

// ---------------------------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------------------------

export function objectLabel(o: PaintObject): string {
  if (o.name) return o.name
  switch (o.type) {
    case 'stroke':
      return o.closed ? 'Polygon' : o.smooth ? (o.brush === 'pen' ? 'Pen stroke' : `${o.brush[0].toUpperCase()}${o.brush.slice(1)} stroke`) : 'Polyline'
    case 'line':
      return o.headEnd !== 'none' || o.headStart !== 'none' ? 'Arrow' : o.bend ? 'Curve' : 'Line'
    case 'shape':
      return SHAPE_KINDS.find((k) => k.kind === o.kind)?.label ?? 'Shape'
    case 'text':
      return o.text.split('\n')[0].slice(0, 30) || 'Text'
    case 'image':
      return 'Image'
  }
}

function LayersPanel() {
  const tab = useEditor((s) => s.tabs.find((t) => t.id === s.activeId) ?? null)
  const select = useEditor((s) => s.select)
  const setTool = useEditor((s) => s.setTool)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [over, setOver] = useState<{ id: string; before: boolean } | null>(null)
  if (!tab) return <div className="panel-empty muted">No image open</div>
  const objects = [...tab.doc.objects].reverse()
  const selected = new Set(tab.selection)

  const onClick = (e: React.MouseEvent, o: PaintObject) => {
    if (o.hidden) return
    if (e.shiftKey && tab.selection.length) {
      // Range select in panel order.
      const ids = objects.map((x) => x.id)
      const a = ids.indexOf(tab.selection[tab.selection.length - 1])
      const b = ids.indexOf(o.id)
      const [lo, hi] = a < b ? [a, b] : [b, a]
      select([...new Set([...tab.selection, ...ids.slice(lo, hi + 1)])])
    } else if (e.ctrlKey || e.metaKey) select(selected.has(o.id) ? tab.selection.filter((id) => id !== o.id) : [...tab.selection, o.id])
    else select([o.id])
    if (useEditor.getState().tool !== 'select') setTool('select')
    editor.requestDraw()
  }

  return (
    <div className="panel">
      <div className="panel-toolbar">
        <span className="muted">{tab.doc.objects.length} objects · top first</span>
        <span className="spacer" />
        <button className="btn-icon" title="Bring forward" disabled={!selected.size} onClick={() => cmd.reorder('forward')} aria-label="Bring forward">
          {Icons.up()}
        </button>
        <button className="btn-icon" title="Send backward" disabled={!selected.size} onClick={() => cmd.reorder('backward')} aria-label="Send backward">
          {Icons.down()}
        </button>
        <button className="btn-icon" title="Delete" disabled={!selected.size} onClick={cmd.deleteSelection} aria-label="Delete">
          {Icons.trash()}
        </button>
      </div>
      <div className="panel-list layers" data-testid="layers-list">
        {objects.length === 0 && <div className="panel-empty muted">Draw something: every stroke, shape, text and image shows up here and stays editable.</div>}
        {objects.map((o) => (
          <div
            key={o.id}
            className={`layer-row${selected.has(o.id) ? ' selected' : ''}${o.hidden ? ' hidden' : ''}${over?.id === o.id ? (over.before ? ' drop-before' : ' drop-after') : ''}`}
            data-testid="layer-row"
            data-object-id={o.id}
            draggable
            onDragStart={(e) => {
              setDragId(o.id)
              e.dataTransfer.effectAllowed = 'move'
            }}
            onDragOver={(e) => {
              if (!dragId || dragId === o.id) return
              e.preventDefault()
              const r = e.currentTarget.getBoundingClientRect()
              setOver({ id: o.id, before: e.clientY < r.top + r.height / 2 })
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              e.preventDefault()
              if (!dragId || !over) return
              // Panel is top-first: "before" in the panel means a higher z index.
              const docIndex = tab.doc.objects.findIndex((x) => x.id === over.id)
              let target = over.before ? docIndex + 1 : docIndex
              const from = tab.doc.objects.findIndex((x) => x.id === dragId)
              if (from < target) target--
              cmd.moveObjectTo(dragId, target)
              setDragId(null)
              setOver(null)
            }}
            onDragEnd={() => {
              setDragId(null)
              setOver(null)
            }}
            onClick={(e) => onClick(e, o)}
            onDoubleClick={() => setRenaming(o.id)}
          >
            <Thumb obj={o} assets={tab.assets} />
            {renaming === o.id ? (
              <input
                className="layer-rename"
                defaultValue={o.name ?? objectLabel(o)}
                autoFocus
                onFocus={(e) => e.target.select()}
                onBlur={(e) => {
                  const v = e.target.value.trim()
                  if (v && v !== objectLabel(o)) cmd.setObjectFlag(o.id, { name: v })
                  setRenaming(null)
                }}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  if (e.key === 'Escape') setRenaming(null)
                }}
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <span className="layer-name" title={`${objectLabel(o)} (double-click to rename)`}>
                {objectLabel(o)}
              </span>
            )}
            <button
              className={`btn-icon layer-flag${o.hidden ? ' on' : ''}`}
              title={o.hidden ? 'Show' : 'Hide'}
              aria-label={o.hidden ? 'Show' : 'Hide'}
              data-testid="layer-visibility"
              onClick={(e) => {
                e.stopPropagation()
                cmd.setObjectFlag(o.id, { hidden: !o.hidden })
              }}
            >
              {o.hidden ? Icons.eyeOff(14) : Icons.eye(14)}
            </button>
            <button
              className={`btn-icon layer-flag${o.locked ? ' on' : ''}`}
              title={o.locked ? 'Unlock' : 'Lock (cannot be selected or moved on the canvas)'}
              aria-label={o.locked ? 'Unlock' : 'Lock'}
              data-testid="layer-lock"
              onClick={(e) => {
                e.stopPropagation()
                cmd.setObjectFlag(o.id, { locked: !o.locked })
              }}
            >
              {o.locked ? Icons.lock(14) : Icons.unlock(14)}
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}

function Thumb({ obj, assets }: { obj: PaintObject; assets: Map<string, import('../model/types').Asset> }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const ctx = c.getContext('2d')!
    ctx.clearRect(0, 0, c.width, c.height)
    const b = worldAABBOf(obj)
    if (b.w <= 0 || b.h <= 0) return
    const k = Math.min((c.width - 4) / b.w, (c.height - 4) / b.h, 4)
    ctx.save()
    ctx.translate((c.width - b.w * k) / 2, (c.height - b.h * k) / 2)
    ctx.scale(k, k)
    ctx.translate(-b.x, -b.y)
    drawObject(ctx, { ...obj, hidden: false }, assets)
    ctx.restore()
  }, [obj, assets])
  return <canvas ref={ref} className="layer-thumb" width={36} height={28} />
}

// ---------------------------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------------------------

function PropertiesPanel() {
  const tab = useEditor((s) => s.tabs.find((t) => t.id === s.activeId) ?? null)
  const sel = useEditor(useShallow((s) => s.selectedObjects()))
  const setOptions = useEditor((s) => s.setOptions)
  const commit = useEditor((s) => s.commit)
  if (!tab) return <div className="panel-empty muted">No image open</div>
  if (!sel.length) return <CanvasProperties />
  const one = sel.length === 1 ? sel[0] : null
  const b = one ? localBounds(one) : null
  const opacity = Math.round(sel[0].opacity * 100)
  const replaceSel = (label: string, fn: (o: PaintObject) => PaintObject) => {
    const ids = new Set(sel.map((o) => o.id))
    commit(label, (doc) => ({ ...doc, objects: doc.objects.map((o) => (ids.has(o.id) ? fn(o) : o)) }))
  }

  return (
    <div className="panel props" data-testid="properties">
      <div className="props-head">
        <strong>{one ? objectLabel(one) : `${sel.length} objects`}</strong>
        {one && <span className="muted">{one.type}</span>}
      </div>
      {one && b && (
        <div className="prop-grid">
          <NumField label="X" value={b.x} onCommit={(v) => cmd.setObjectGeometry(one.id, { x: v })} testId="prop-x" />
          <NumField label="Y" value={b.y} onCommit={(v) => cmd.setObjectGeometry(one.id, { y: v })} testId="prop-y" />
          <NumField label="W" value={b.w} min={1} onCommit={(v) => cmd.setObjectGeometry(one.id, { w: v })} testId="prop-w" />
          <NumField label="H" value={b.h} min={1} onCommit={(v) => cmd.setObjectGeometry(one.id, { h: v })} testId="prop-h" />
          <NumField label="Angle" value={(one.rotation * 180) / Math.PI} unit="°" onCommit={(v) => cmd.setObjectGeometry(one.id, { rotation: v })} testId="prop-rotation" />
          <NumField label="Opacity" value={opacity} min={0} max={100} unit="%" onCommit={(v) => setOptions({ opacity: v / 100 })} testId="prop-opacity" />
        </div>
      )}
      {!one && (
        <div className="prop-grid">
          <NumField label="Opacity" value={opacity} min={0} max={100} unit="%" onCommit={(v) => setOptions({ opacity: v / 100 })} />
        </div>
      )}
      <div className="prop-row">
        <button className="btn btn-small" onClick={() => cmd.flip('x')} title="Flip horizontal (Shift+H)">
          {Icons.flipH()} Flip H
        </button>
        <button className="btn btn-small" onClick={() => cmd.flip('y')} title="Flip vertical (Shift+V)">
          {Icons.flipV()} Flip V
        </button>
        <button className="btn btn-small" onClick={() => cmd.rotate(90)} title="Rotate 90° right">
          {Icons.rotate()} 90°
        </button>
      </div>
      <div className="prop-row">
        <span className="opt-label">Align</span>
        {(['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'] as const).map((a) => (
          <button key={a} className="btn btn-small" onClick={() => cmd.alignSelection(a)} title={`Align ${a}${sel.length === 1 ? ' (to the canvas)' : ''}`}>
            {{ left: '⇤', hcenter: '↔', right: '⇥', top: '⤒', vcenter: '↕', bottom: '⤓' }[a]}
          </button>
        ))}
      </div>

      {one && (one.type === 'stroke' || one.type === 'line' || one.type === 'shape') && (
        <>
          {!(one.type === 'shape' && !one.stroke) && <ColorField label={one.type === 'shape' ? 'Outline' : 'Colour'} value={one.type === 'shape' ? one.stroke : one.stroke} onChange={(c) => c && setOptions({ stroke: c })} testId="prop-stroke" />}
          {(one.type === 'shape' || (one.type === 'stroke' && one.closed)) && (
            <ColorField
              label="Fill"
              value={one.fill}
              allowNone
              onChange={(c) => replaceSel('Change fill', (o) => (o.type === 'shape' || o.type === 'stroke' ? { ...o, fill: c } : o))}
              testId="prop-fill"
            />
          )}
          {one.type === 'shape' && (
            <ColorField
              label="Outline"
              value={one.stroke}
              allowNone
              onChange={(c) => replaceSel('Change outline', (o) => (o.type === 'shape' ? { ...o, stroke: c } : o))}
            />
          )}
          <div className="prop-grid">
            <NumField label="Width" value={one.strokeWidth} min={0} max={200} onCommit={(v) => setOptions({ strokeWidth: v })} testId="prop-width" />
            {one.type === 'shape' && (one.kind === 'roundRect' || one.kind === 'calloutRect') && <NumField label="Radius" value={one.radius} min={0} onCommit={(v) => setOptions({ radius: v })} />}
          </div>
          {one.type === 'stroke' && one.smooth && (
            <label className="check">
              <input type="checkbox" checked={!one.smooth} onChange={() => replaceSel('Toggle smoothing', (o) => (o.type === 'stroke' ? { ...o, smooth: !o.smooth } : o))} /> Straight segments (editable points)
            </label>
          )}
          {one.type === 'stroke' && !one.smooth && (
            <>
              <label className="check">
                <input type="checkbox" checked={one.closed} onChange={() => replaceSel('Toggle closed', (o) => (o.type === 'stroke' ? { ...o, closed: !o.closed } : o))} /> Closed
              </label>
              <label className="check">
                <input type="checkbox" checked={false} onChange={() => replaceSel('Toggle smoothing', (o) => (o.type === 'stroke' ? { ...o, smooth: true } : o))} /> Smooth curve
              </label>
            </>
          )}
          {one.type === 'line' && (
            <button className="btn btn-small" disabled={!one.bend} onClick={() => replaceSel('Straighten', (o) => (o.type === 'line' ? { ...o, bend: null } : o))}>
              Straighten
            </button>
          )}
        </>
      )}
      {one?.type === 'text' && (
        <>
          <ColorField label="Colour" value={one.color} onChange={(c) => c && setOptions({ stroke: c })} />
          <ColorField label="Background" value={one.background} allowNone onChange={(c) => replaceSel('Text background', (o) => (o.type === 'text' ? { ...o, background: c } : o))} />
          <label className="prop-field">
            <span>Text</span>
            <button className="btn btn-small" onClick={() => editor.startTextEdit(one.id)}>
              Edit text…
            </button>
          </label>
        </>
      )}
      {one?.type === 'image' && (
        <>
          <label className="check">
            <input type="checkbox" checked={!!one.pixelated} onChange={(e) => replaceSel('Pixelated scaling', (o) => (o.type === 'image' ? { ...o, pixelated: e.target.checked } : o))} /> Crisp pixels when scaled
          </label>
          <button
            className="btn btn-small"
            onClick={() => {
              const a = tab.assets.get(one.assetId)
              if (a) cmd.setObjectGeometry(one.id, { w: a.width, h: a.height })
            }}
          >
            Reset to original size
          </button>
        </>
      )}
      <div className="prop-row">
        <label className="check">
          <input type="checkbox" checked={!!sel[0].locked} onChange={(e) => replaceSel(e.target.checked ? 'Lock' : 'Unlock', (o) => ({ ...o, locked: e.target.checked }))} /> Locked
        </label>
      </div>
      <div className="prop-row">
        <button className="btn btn-small" onClick={cmd.rasterizeSelection}>
          Rasterize
        </button>
        <button className="btn btn-small" onClick={cmd.duplicateSelection}>
          Duplicate
        </button>
        <button className="btn btn-small btn-danger-text" onClick={cmd.deleteSelection}>
          Delete
        </button>
      </div>
    </div>
  )
}

function CanvasProperties() {
  const tab = useEditor((s) => s.tabs.find((t) => t.id === s.activeId) ?? null)
  const openDialog = useEditor((s) => s.openDialog)
  if (!tab) return null
  return (
    <div className="panel props" data-testid="canvas-properties">
      <div className="props-head">
        <strong>Canvas</strong>
        <span className="muted">nothing selected</span>
      </div>
      <div className="prop-grid">
        <NumField label="W" value={tab.doc.width} min={1} onCommit={(v) => cmd.resizeCanvas(v, tab.doc.height)} testId="canvas-w" />
        <NumField label="H" value={tab.doc.height} min={1} onCommit={(v) => cmd.resizeCanvas(tab.doc.width, v)} testId="canvas-h" />
      </div>
      <ColorField label="Background" value={tab.doc.background} allowNone onChange={(c) => cmd.setBackground(c)} testId="canvas-bg" />
      <p className="muted small">A transparent background (None) is kept by PNG, WebP, GIF, TIFF, BMP, ICO, SVG and projects.</p>
      <div className="prop-row">
        <button className="btn btn-small" onClick={cmd.cropToContent} disabled={!cmd.hasContent(tab.doc)} title="Cut away the empty edges around the picture (Ctrl+Alt+X)" data-testid="canvas-crop-content">
          Crop to content
        </button>
        <button className="btn btn-small" onClick={() => openDialog({ kind: 'resize' })}>
          Resize…
        </button>
        <button className="btn btn-small" onClick={() => openDialog({ kind: 'canvasSize' })}>
          Canvas size…
        </button>
      </div>
      <div className="prop-row">
        <button className="btn btn-small" onClick={() => cmd.rotate(90)}>
          Rotate 90°
        </button>
        <button className="btn btn-small" onClick={() => cmd.flip('x')}>
          Flip H
        </button>
        <button className="btn btn-small" onClick={() => cmd.flip('y')}>
          Flip V
        </button>
      </div>
    </div>
  )
}

function NumField({ label, value, min, max, unit, onCommit, testId }: { label: string; value: number; min?: number; max?: number; unit?: string; onCommit: (v: number) => void; testId?: string }) {
  const [text, setText] = useState(String(Math.round(value * 10) / 10))
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!focused) setText(String(Math.round(value * 10) / 10))
  }, [value, focused])
  const commit = () => {
    const v = Number(text)
    if (!Number.isFinite(v)) return setText(String(Math.round(value * 10) / 10))
    const clamped = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, v))
    if (Math.abs(clamped - value) > 1e-6) onCommit(clamped)
    else setText(String(Math.round(value * 10) / 10))
  }
  return (
    <label className="prop-field">
      <span>{label}</span>
      <span className="prop-input">
        <input
          type="number"
          value={text}
          data-testid={testId}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false)
            commit()
          }}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'Escape') {
              setText(String(Math.round(value * 10) / 10))
              ;(e.target as HTMLInputElement).blur()
            }
          }}
        />
        {unit && <span className="muted">{unit}</span>}
      </span>
    </label>
  )
}

// ---------------------------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------------------------

function HistoryPanel() {
  const tab = useEditor((s) => s.tabs.find((t) => t.id === s.activeId) ?? null)
  const jump = useEditor((s) => s.jumpHistory)
  const entries = useMemo(() => {
    if (!tab) return []
    return [...tab.past.map((p) => p.label), tab.label, ...tab.future.map((f) => f.label)]
  }, [tab])
  if (!tab) return <div className="panel-empty muted">No image open</div>
  const current = tab.past.length
  return (
    <div className="panel">
      <div className="panel-toolbar">
        <span className="muted">{entries.length} states · click to go back or forward</span>
      </div>
      <div className="panel-list" data-testid="history-list">
        {entries.map((label, i) => (
          <button key={i} className={`history-row${i === current ? ' current' : ''}${i > current ? ' future' : ''}`} onClick={() => jump(i)} data-testid="history-row">
            <span className="history-index">{i}</span>
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
