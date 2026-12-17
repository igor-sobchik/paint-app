// Colour selection: the primary / secondary swatches, a palette with recent colours, and a popover
// picker (saturation-value square, hue and alpha sliders, hex and RGB fields, eyedropper).

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useEditor } from '../store/editor'
import { setTool } from '../commands'
import { Icons } from './Icons'

export const PALETTE = [
  '#000000', '#7f7f7f', '#880015', '#ed1c24', '#ff7f27', '#fff200', '#22b14c', '#00a2e8', '#3f48cc', '#a349a4',
  '#ffffff', '#c3c3c3', '#b97a57', '#ffaec9', '#ffc90e', '#efe4b0', '#b5e61d', '#99d9ea', '#7092be', '#c8bfe7'
]

// ---------------------------------------------------------------------------------------------
// Colour maths
// ---------------------------------------------------------------------------------------------

export interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

export function parseCss(color: string): Rgba {
  const m = /^#([0-9a-f]{3,8})$/i.exec(color.trim())
  if (m) {
    let h = m[1]
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('')
    const n = parseInt(h.padEnd(8, 'f'), 16)
    return { r: (n >>> 24) & 255, g: (n >>> 16) & 255, b: (n >>> 8) & 255, a: (n & 255) / 255 }
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(color.trim())
  if (rgb) {
    const parts = rgb[1].split(/[\s,/]+/).filter(Boolean).map(Number)
    return { r: parts[0] ?? 0, g: parts[1] ?? 0, b: parts[2] ?? 0, a: parts[3] ?? 1 }
  }
  return { r: 0, g: 0, b: 0, a: 1 }
}

export function toCss(c: Rgba): string {
  const hex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  const base = `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`
  return c.a >= 0.999 ? base : base + hex(c.a * 255)
}

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
    if (h < 0) h += 360
  }
  return [h, max ? d / max : 0, max]
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c
  let r = 0,
    g = 0,
    b = 0
  if (h < 60) [r, g, b] = [c, x, 0]
  else if (h < 120) [r, g, b] = [x, c, 0]
  else if (h < 180) [r, g, b] = [0, c, x]
  else if (h < 240) [r, g, b] = [0, x, c]
  else if (h < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255]
}

// ---------------------------------------------------------------------------------------------
// Popover picker
// ---------------------------------------------------------------------------------------------

export function ColorPopover({ color, onChange, onClose, anchor, title }: { color: string; onChange: (c: string) => void; onClose: () => void; anchor: DOMRect; title: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const initial = parseCss(color)
  const [hsv, setHsv] = useState<[number, number, number]>(() => rgbToHsv(initial.r, initial.g, initial.b))
  const [alpha, setAlpha] = useState(initial.a)
  const [hex, setHex] = useState(toCss(initial))
  const recent = useEditor((s) => s.recentColors)
  const [pos, setPos] = useState({ left: anchor.left, top: anchor.bottom + 6 })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    setPos({ left: Math.max(4, Math.min(anchor.left, window.innerWidth - width - 4)), top: Math.max(4, Math.min(anchor.bottom + 6, window.innerHeight - height - 4)) })
  }, [anchor])

  useEffect(() => {
    const outside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('mousedown', outside, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('mousedown', outside, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [onClose])

  const [r, g, b] = hsvToRgb(hsv[0], hsv[1], hsv[2])
  const current: Rgba = { r, g, b, a: alpha }

  function emit(next: [number, number, number], a = alpha) {
    const [nr, ng, nb] = hsvToRgb(next[0], next[1], next[2])
    const css = toCss({ r: nr, g: ng, b: nb, a })
    setHex(css)
    onChange(css)
  }

  function setFromCss(css: string) {
    const c = parseCss(css)
    const h = rgbToHsv(c.r, c.g, c.b)
    setHsv(h)
    setAlpha(c.a)
    setHex(toCss(c))
    onChange(toCss(c))
  }

  const dragSV = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const rct = el.getBoundingClientRect()
      const s = Math.max(0, Math.min(1, (ev.clientX - rct.left) / rct.width))
      const v = 1 - Math.max(0, Math.min(1, (ev.clientY - rct.top) / rct.height))
      const next: [number, number, number] = [hsvRef.current[0], s, v]
      hsvRef.current = next
      setHsv(next)
      emit(next)
    }
    move(e.nativeEvent)
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }
  const hsvRef = useRef(hsv)
  hsvRef.current = hsv

  const [hr, hg, hb] = hsvToRgb(hsv[0], 1, 1)
  return (
    <div ref={ref} className="color-popover" style={pos} role="dialog" aria-label={title} data-testid="color-popover">
      <div className="color-sv" style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, rgb(${hr},${hg},${hb}))` }} onPointerDown={dragSV} data-testid="color-sv">
        <div className="color-sv-thumb" style={{ left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%`, background: toCss({ r, g, b, a: 1 }) }} />
      </div>
      <label className="color-slider hue">
        <input
          type="range"
          min={0}
          max={360}
          step={1}
          value={Math.round(hsv[0])}
          aria-label="Hue"
          onChange={(e) => {
            const next: [number, number, number] = [Number(e.target.value), hsv[1], hsv[2]]
            setHsv(next)
            emit(next)
          }}
        />
      </label>
      <label className="color-slider alpha" style={{ ['--c' as string]: `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})` }}>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={Math.round(alpha * 100)}
          aria-label="Opacity"
          onChange={(e) => {
            const a = Number(e.target.value) / 100
            setAlpha(a)
            emit(hsv, a)
          }}
        />
      </label>
      <div className="color-fields">
        <label>
          Hex
          <input
            value={hex}
            data-testid="color-hex"
            onChange={(e) => {
              setHex(e.target.value)
              if (/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(e.target.value.trim())) setFromCss(e.target.value.trim())
            }}
            onBlur={() => setHex(toCss(current))}
          />
        </label>
        {(['r', 'g', 'b'] as const).map((k) => (
          <label key={k}>
            {k.toUpperCase()}
            <input
              type="number"
              min={0}
              max={255}
              value={Math.round(current[k])}
              onChange={(e) => {
                const c = { ...current, [k]: Math.max(0, Math.min(255, Number(e.target.value) || 0)) }
                setFromCss(toCss(c))
              }}
            />
          </label>
        ))}
        <label>
          A
          <input type="number" min={0} max={100} value={Math.round(alpha * 100)} onChange={(e) => setFromCss(toCss({ ...current, a: Math.max(0, Math.min(100, Number(e.target.value) || 0)) / 100 }))} />
        </label>
      </div>
      <div className="color-palette">
        {PALETTE.map((c) => (
          <button key={c} className={`swatch${toCss(current) === c ? ' on' : ''}`} style={{ background: c }} title={c} onClick={() => setFromCss(c)} />
        ))}
      </div>
      {recent.length > 0 && (
        <>
          <div className="color-section">Recent</div>
          <div className="color-palette">
            {recent.map((c) => (
              <button key={c} className="swatch" style={{ background: c }} title={c} onClick={() => setFromCss(c)} />
            ))}
          </div>
        </>
      )}
      <div className="color-footer">
        <button
          className="btn btn-small"
          title="Pick a colour from the canvas (I)"
          onClick={() => {
            onClose()
            setTool('picker')
          }}
        >
          {Icons.picker()} Pick from canvas
        </button>
        <span className="spacer" />
        <button className="btn btn-small btn-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Swatches in the options bar
// ---------------------------------------------------------------------------------------------

export function ColorControls() {
  const stroke = useEditor((s) => s.options.stroke)
  const fill = useEditor((s) => s.options.fill)
  const recent = useEditor((s) => s.recentColors)
  const setOption = useEditor((s) => s.setOption)
  const swap = useEditor((s) => s.swapColors)
  const [open, setOpen] = useState<{ which: 'stroke' | 'fill'; anchor: DOMRect } | null>(null)

  const pick = (which: 'stroke' | 'fill') => (e: React.MouseEvent<HTMLButtonElement>) => setOpen({ which, anchor: e.currentTarget.getBoundingClientRect() })
  const recentExtra = recent.filter((c) => !PALETTE.includes(c)).slice(0, 10)
  const swatch = (c: string) => (
    <button
      key={c}
      className={`swatch${stroke === c ? ' on' : ''}${fill === c ? ' on2' : ''}`}
      style={{ background: c }}
      title={`${c} (left: colour 1, right: colour 2)`}
      onClick={() => setOption('stroke', c)}
      onContextMenu={(e) => {
        e.preventDefault()
        setOption('fill', c)
      }}
    />
  )
  return (
    <div className="color-controls">
      <div className="color-pair" title="Colour 1 (left click) and Colour 2 (right click / fill). Click to edit, X swaps.">
        <button className="color-main" style={{ background: stroke }} onClick={pick('stroke')} aria-label="Colour 1" data-testid="color-1" />
        <button className="color-secondary" style={{ background: fill }} onClick={pick('fill')} aria-label="Colour 2" data-testid="color-2" />
        <button className="color-swap btn-icon" onClick={swap} title="Swap colours (X)" aria-label="Swap colours">
          {Icons.swap(12)}
        </button>
      </div>
      <div className="swatches" data-testid="swatches">
        <div className="swatch-grid">{PALETTE.map(swatch)}</div>
        {recentExtra.length > 0 && (
          <div className="swatch-grid recent" title="Recent colours" data-testid="recent-swatches">
            {recentExtra.map(swatch)}
          </div>
        )}
      </div>
      {open && (
        <ColorPopover
          title={open.which === 'stroke' ? 'Colour 1' : 'Colour 2'}
          color={open.which === 'stroke' ? stroke : fill}
          anchor={open.anchor}
          onChange={(c) => setOption(open.which, c)}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  )
}

/** A small swatch button that opens the popover (for the Properties panel). */
export function ColorField({ label, value, onChange, allowNone, testId }: { label: string; value: string | null; onChange: (c: string | null) => void; allowNone?: boolean; testId?: string }) {
  const [open, setOpen] = useState<DOMRect | null>(null)
  return (
    <label className="prop-field">
      <span>{label}</span>
      <span className="prop-color">
        <button className={`swatch big${value ? '' : ' none'}`} style={{ background: value ?? 'transparent' }} onClick={(e) => setOpen(e.currentTarget.getBoundingClientRect())} title={value ?? 'None'} data-testid={testId} />
        {allowNone && (
          <button className="btn btn-small" onClick={() => onChange(value ? null : '#ffffff')}>
            {value ? 'None' : 'Set'}
          </button>
        )}
      </span>
      {open && <ColorPopover title={label} color={value ?? '#ffffff'} anchor={open} onChange={(c) => onChange(c)} onClose={() => setOpen(null)} />}
    </label>
  )
}
