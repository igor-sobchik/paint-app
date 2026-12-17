// The tool options bar under the toolbar: colours plus the controls of the active tool. With a
// selection, changing an option also applies it to the selected objects.

import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { SHAPE_KINDS } from '../model/shapes'
import type { ArrowHead, BrushKind, LineDash, ShapeKind } from '../model/types'
import { isBrushTool, useEditor, TOOL_INFO } from '../store/editor'
import { editor } from '../tools/controller'
import { ColorControls } from './ColorPicker'
import { ContextMenu, type MenuEntry } from './ContextMenu'
import { Icons } from './Icons'
import { ShapeIcon } from './ShapeIcon'
import * as cmd from '../commands'

const FONTS = ['Segoe UI', 'Arial', 'Calibri', 'Cambria', 'Comic Sans MS', 'Consolas', 'Courier New', 'Georgia', 'Impact', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana']
const DASHES: { v: LineDash; label: string }[] = [
  { v: 'solid', label: 'Solid' },
  { v: 'dashed', label: 'Dashed' },
  { v: 'dotted', label: 'Dotted' }
]
const HEADS: { v: ArrowHead; label: string }[] = [
  { v: 'none', label: 'None' },
  { v: 'arrow', label: 'Arrow' },
  { v: 'triangle', label: 'Triangle' },
  { v: 'diamond', label: 'Diamond' },
  { v: 'circle', label: 'Circle' },
  { v: 'bar', label: 'Bar' }
]
const BRUSHES: { v: BrushKind; label: string }[] = [
  { v: 'pen', label: 'Pen' },
  { v: 'marker', label: 'Marker' },
  { v: 'calligraphy', label: 'Calligraphy' },
  { v: 'spray', label: 'Spray' }
]

export function OptionsBar() {
  const tool = useEditor((s) => s.tool)
  const o = useEditor((s) => s.options)
  const shapeKind = useEditor((s) => s.shapeKind)
  const setOption = useEditor((s) => s.setOption)
  const setShapeKind = useEditor((s) => s.setShapeKind)
  const selCount = useEditor((s) => s.activeTab()?.selection.length ?? 0)
  const selTypeList = useEditor(useShallow((s) => s.selectedObjects().map((x) => x.type)))
  const selTypes = new Set(selTypeList)
  const region = useEditor((s) => s.activeTab()?.region ?? null)
  const [shapeMenu, setShapeMenu] = useState<{ x: number; y: number } | null>(null)

  const brushTool = isBrushTool(tool)
  const showWidth = brushTool || ['line', 'arrow', 'shape', 'polygon'].includes(tool) || selTypes.has('stroke') || selTypes.has('line') || selTypes.has('shape')
  const showDash = (['line', 'arrow', 'shape', 'polygon'].includes(tool) || (brushTool && o.brush === 'pen') || selTypes.has('line') || selTypes.has('shape')) && !(brushTool && o.brush !== 'pen')
  const showFillMode = ['shape', 'polygon'].includes(tool) || selTypes.has('shape')
  const showHeads = tool === 'arrow' || tool === 'line' || selTypes.has('line')
  const showText = tool === 'text' || selTypes.has('text')
  const showOpacity = !['eraser', 'fill', 'picker', 'zoom', 'hand', 'rectSelect', 'lasso'].includes(tool) || selCount > 0
  const regionTool = tool === 'rectSelect' || tool === 'lasso'

  const shapeItems: MenuEntry[] = SHAPE_KINDS.map((k) => ({
    label: (
      <span className="shape-item">
        <ShapeIcon kind={k.kind} /> {k.label}
      </span>
    ),
    checked: shapeKind === k.kind,
    testId: `shape-${k.kind}`,
    onSelect: () => setShapeKind(k.kind)
  }))

  return (
    <div className="options-bar" data-testid="options-bar">
      <span className="tool-name" title={TOOL_INFO[tool].hint}>
        {TOOL_INFO[tool].label}
      </span>
      <span className="toolbar-sep" />
      <ColorControls />
      <span className="toolbar-sep" />

      {brushTool && (
        <Seg label="Brush" value={o.brush} items={BRUSHES} onChange={(v) => setOption('brush', v as BrushKind)} testId="brush" />
      )}
      {tool === 'shape' && (
        <>
          <button className="btn btn-small with-icon" onClick={(e) => setShapeMenu({ x: e.currentTarget.getBoundingClientRect().left, y: e.currentTarget.getBoundingClientRect().bottom + 2 })} data-testid="shape-kind">
            <ShapeIcon kind={shapeKind} /> {SHAPE_KINDS.find((k) => k.kind === shapeKind)?.label} ▾
          </button>
          {shapeMenu && <ContextMenu x={shapeMenu.x} y={shapeMenu.y} items={shapeItems} onClose={() => setShapeMenu(null)} />}
          {(shapeKind === 'roundRect' || shapeKind === 'calloutRect') && <Num label="Radius" value={o.radius} min={0} max={200} onChange={(v) => setOption('radius', v)} />}
        </>
      )}
      {showWidth && <Slider label={brushTool && o.brush === 'spray' ? 'Size' : 'Width'} value={o.strokeWidth} min={1} max={brushTool && o.brush === 'spray' ? 100 : 60} onChange={(v) => setOption('strokeWidth', v)} testId="stroke-width" />}
      {showFillMode && (
        <Seg
          label="Fill"
          value={o.fillMode}
          items={[
            { v: 'outline', label: 'Outline' },
            { v: 'fill', label: 'Fill' },
            { v: 'both', label: 'Both' }
          ]}
          onChange={(v) => setOption('fillMode', v as 'outline' | 'fill' | 'both')}
          testId="fill-mode"
        />
      )}
      {showDash && <Seg label="Style" value={o.dash} items={DASHES} onChange={(v) => setOption('dash', v as LineDash)} testId="dash" />}
      {showHeads && (
        <>
          <Select label="Start" value={o.headStart} items={HEADS} onChange={(v) => setOption('headStart', v as ArrowHead)} testId="head-start" />
          <Select label="End" value={o.headEnd} items={HEADS} onChange={(v) => setOption('headEnd', v as ArrowHead)} testId="head-end" />
        </>
      )}
      {showText && (
        <>
          <Select label="Font" value={o.fontFamily} items={FONTS.map((f) => ({ v: f, label: f }))} onChange={(v) => setOption('fontFamily', v)} testId="font-family" />
          <Num label="Size" value={o.fontSize} min={4} max={400} onChange={(v) => setOption('fontSize', v)} testId="font-size" />
          <div className="seg">
            <button className={o.bold ? 'active' : ''} onClick={() => setOption('bold', !o.bold)} title="Bold" style={{ fontWeight: 700 }} data-testid="bold">
              B
            </button>
            <button className={o.italic ? 'active' : ''} onClick={() => setOption('italic', !o.italic)} title="Italic" style={{ fontStyle: 'italic' }}>
              I
            </button>
            <button className={o.underline ? 'active' : ''} onClick={() => setOption('underline', !o.underline)} title="Underline" style={{ textDecoration: 'underline' }}>
              U
            </button>
            <button className={o.strike ? 'active' : ''} onClick={() => setOption('strike', !o.strike)} title="Strikethrough" style={{ textDecoration: 'line-through' }}>
              S
            </button>
          </div>
          <Seg
            label="Align"
            value={o.align}
            items={[
              { v: 'left', label: '⇤' },
              { v: 'center', label: '↔' },
              { v: 'right', label: '⇥' }
            ]}
            onChange={(v) => setOption('align', v as 'left' | 'center' | 'right')}
          />
          <label className="check">
            <input type="checkbox" checked={o.textBackground} onChange={(e) => setOption('textBackground', e.target.checked)} /> Background
          </label>
        </>
      )}
      {tool === 'eraser' && (
        <>
          <Seg
            label="Mode"
            value={o.eraserMode}
            items={[
              { v: 'pixel', label: 'Pixels' },
              { v: 'object', label: 'Objects' }
            ]}
            onChange={(v) => setOption('eraserMode', v as 'pixel' | 'object')}
            testId="eraser-mode"
          />
          <Slider label="Size" value={o.eraserSize} min={2} max={200} onChange={(v) => setOption('eraserSize', v)} testId="eraser-size" />
        </>
      )}
      {tool === 'fill' && <Slider label="Tolerance" value={o.fillTolerance} min={0} max={100} onChange={(v) => setOption('fillTolerance', v)} testId="fill-tolerance" />}
      {showOpacity && <Slider label="Opacity" value={Math.round(o.opacity * 100)} min={1} max={100} unit="%" onChange={(v) => setOption('opacity', v / 100)} testId="opacity" />}
      {tool === 'polygon' && (
        <span className="muted hint">Click to add points · double-click or Enter finishes · Esc cancels</span>
      )}
      {regionTool && (
        <>
          <button className="btn btn-small" disabled={!region} onClick={cmd.cropToSelection} title="Crop the canvas to the selection (Ctrl+Shift+X)" data-testid="crop">
            {Icons.crop()} Crop
          </button>
          <button className="btn btn-small" disabled={!region} onClick={() => useEditor.getState().select([], { region: null })} title="Deselect (Esc)">
            Deselect
          </button>
          {!region && <span className="muted hint">Drag an area. Objects the edge cuts become image pieces; whole objects inside stay editable.</span>}
        </>
      )}
      {tool === 'zoom' && (
        <>
          <button className="btn btn-small" onClick={cmd.zoomFit}>
            Fit
          </button>
          <button className="btn btn-small" onClick={cmd.zoomActual}>
            100%
          </button>
        </>
      )}
      {selCount > 0 && !regionTool && (
        <span className="selection-note muted" data-testid="selection-note">
          {selCount} selected · options apply to the selection
        </span>
      )}
      <span className="muted hint tool-hint" title={TOOL_INFO[tool].hint}>
        {TOOL_INFO[tool].hint}
      </span>
    </div>
  )
}

function Seg<T extends string>({ label, value, items, onChange, testId }: { label: string; value: T; items: { v: T; label: string }[]; onChange: (v: T) => void; testId?: string }) {
  return (
    <div className="opt" data-testid={testId}>
      <span className="opt-label">{label}</span>
      <div className="seg">
        {items.map((it) => (
          <button key={it.v} className={it.v === value ? 'active' : ''} onClick={() => onChange(it.v)} data-value={it.v} aria-pressed={it.v === value}>
            {it.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function Select<T extends string>({ label, value, items, onChange, testId }: { label: string; value: T; items: { v: T; label: string }[]; onChange: (v: T) => void; testId?: string }) {
  return (
    <label className="opt">
      <span className="opt-label">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)} data-testid={testId}>
        {items.map((it) => (
          <option key={it.v} value={it.v}>
            {it.label}
          </option>
        ))}
      </select>
    </label>
  )
}

function Num({ label, value, min, max, onChange, testId }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; testId?: string }) {
  return (
    <label className="opt">
      <span className="opt-label">{label}</span>
      <input
        type="number"
        className="num-input"
        value={Math.round(value)}
        min={min}
        max={max}
        data-testid={testId}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v)))
        }}
      />
    </label>
  )
}

function Slider({ label, value, min, max, unit, onChange, testId }: { label: string; value: number; min: number; max: number; unit?: string; onChange: (v: number) => void; testId?: string }) {
  // Commit at the end of a drag (one undo step), preview while dragging.
  const [live, setLive] = useState<number | null>(null)
  const shown = live ?? value
  return (
    <label className="opt slider" data-testid={testId}>
      <span className="opt-label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        value={shown}
        onChange={(e) => {
          const v = Number(e.target.value)
          setLive(v)
          if (!useEditor.getState().activeTab()?.selection.length) onChange(v)
        }}
        onPointerUp={() => {
          if (live != null) onChange(live)
          setLive(null)
        }}
        onKeyUp={() => {
          if (live != null) onChange(live)
          setLive(null)
        }}
      />
      <input
        type="number"
        className="num-input"
        value={Math.round(shown)}
        min={min}
        max={max}
        onChange={(e) => {
          const v = Number(e.target.value)
          if (Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v)))
        }}
      />
      {unit && <span className="muted">{unit}</span>}
    </label>
  )
}

export function ShapeKindLabel({ kind }: { kind: ShapeKind }) {
  return <>{SHAPE_KINDS.find((k) => k.kind === kind)?.label ?? kind}</>
}

export { editor }
