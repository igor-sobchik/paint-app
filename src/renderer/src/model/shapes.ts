// Shape outlines in a w×h box at the origin: a polygon for hit tests and region cuts, and a Path2D
// (with real arcs for the round ones) for drawing.

import type { Point, ShapeKind } from './types'

export const SHAPE_KINDS: { kind: ShapeKind; label: string }[] = [
  { kind: 'rect', label: 'Rectangle' },
  { kind: 'roundRect', label: 'Rounded rectangle' },
  { kind: 'ellipse', label: 'Ellipse' },
  { kind: 'triangle', label: 'Triangle' },
  { kind: 'rightTriangle', label: 'Right triangle' },
  { kind: 'diamond', label: 'Diamond' },
  { kind: 'pentagon', label: 'Pentagon' },
  { kind: 'hexagon', label: 'Hexagon' },
  { kind: 'star4', label: '4-point star' },
  { kind: 'star5', label: '5-point star' },
  { kind: 'star6', label: '6-point star' },
  { kind: 'arrowRight', label: 'Right arrow' },
  { kind: 'arrowLeft', label: 'Left arrow' },
  { kind: 'arrowUp', label: 'Up arrow' },
  { kind: 'arrowDown', label: 'Down arrow' },
  { kind: 'heart', label: 'Heart' },
  { kind: 'lightning', label: 'Lightning' },
  { kind: 'cross', label: 'Cross' },
  { kind: 'calloutRect', label: 'Rectangular callout' },
  { kind: 'calloutRound', label: 'Oval callout' }
]

function regular(n: number, w: number, h: number, startAngle = -Math.PI / 2): Point[] {
  const pts: Point[] = []
  for (let i = 0; i < n; i++) {
    const a = startAngle + (i * 2 * Math.PI) / n
    pts.push({ x: 0.5 + 0.5 * Math.cos(a), y: 0.5 + 0.5 * Math.sin(a) })
  }
  return fit(pts, w, h)
}

function star(n: number, inner: number, w: number, h: number): Point[] {
  const pts: Point[] = []
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 === 0 ? 0.5 : 0.5 * inner
    const a = -Math.PI / 2 + (i * Math.PI) / n
    pts.push({ x: 0.5 + r * Math.cos(a), y: 0.5 + r * Math.sin(a) })
  }
  return fit(pts, w, h)
}

/** Scales unit points so their bounds fill the box exactly. */
function fit(pts: Point[], w: number, h: number): Point[] {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity
  for (const p of pts) {
    x0 = Math.min(x0, p.x)
    y0 = Math.min(y0, p.y)
    x1 = Math.max(x1, p.x)
    y1 = Math.max(y1, p.y)
  }
  const sw = x1 - x0 || 1
  const sh = y1 - y0 || 1
  return pts.map((p) => ({ x: ((p.x - x0) / sw) * w, y: ((p.y - y0) / sh) * h }))
}

const unit = (pts: [number, number][], w: number, h: number): Point[] => pts.map(([x, y]) => ({ x: x * w, y: y * h }))

function ellipsePolygon(w: number, h: number, n = 48): Point[] {
  const pts: Point[] = []
  for (let i = 0; i < n; i++) {
    const a = (i * 2 * Math.PI) / n
    pts.push({ x: w / 2 + (w / 2) * Math.cos(a), y: h / 2 + (h / 2) * Math.sin(a) })
  }
  return pts
}

function roundRectPolygon(w: number, h: number, r: number): Point[] {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  if (r === 0) return unit([[0, 0], [1, 0], [1, 1], [0, 1]], w, h)
  const pts: Point[] = []
  const corners: [number, number, number][] = [
    [w - r, r, -Math.PI / 2],
    [w - r, h - r, 0],
    [r, h - r, Math.PI / 2],
    [r, r, Math.PI]
  ]
  for (const [cx, cy, start] of corners) for (let i = 0; i <= 6; i++) pts.push({ x: cx + r * Math.cos(start + (i * Math.PI) / 12), y: cy + r * Math.sin(start + (i * Math.PI) / 12) })
  return pts
}

function heartPolygon(w: number, h: number): Point[] {
  const pts: Point[] = []
  for (let i = 0; i < 64; i++) {
    const t = (i * 2 * Math.PI) / 64
    const x = 16 * Math.sin(t) ** 3
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))
    pts.push({ x, y })
  }
  return fit(pts, w, h)
}

function calloutRect(w: number, h: number, r: number): Point[] {
  // Body in the top 75%, a tail from the lower left.
  const bh = h * 0.75
  const body = roundRectPolygon(w, bh, r)
  const out: Point[] = []
  for (let i = 0; i < body.length; i++) {
    out.push(body[i])
  }
  // Insert the tail on the bottom edge: find the segment on y == bh between x 0.25w..0.35w.
  const result: Point[] = []
  for (let i = 0; i < out.length; i++) {
    const a = out[i]
    const b = out[(i + 1) % out.length]
    result.push(a)
    if (Math.abs(a.y - bh) < 1e-6 && Math.abs(b.y - bh) < 1e-6 && a.x > b.x) {
      result.push({ x: w * 0.4, y: bh }, { x: w * 0.2, y: h }, { x: w * 0.25, y: bh })
    }
  }
  return result
}

function calloutRound(w: number, h: number): Point[] {
  const bh = h * 0.78
  const pts: Point[] = []
  const n = 48
  for (let i = 0; i < n; i++) {
    const a = (i * 2 * Math.PI) / n
    const p = { x: w / 2 + (w / 2) * Math.cos(a), y: bh / 2 + (bh / 2) * Math.sin(a) }
    pts.push(p)
    // Tail between 110° and 130°.
    if (i === Math.round((n * 115) / 360)) pts.push({ x: w * 0.2, y: h })
  }
  return pts
}

/** The outline polygon of a shape kind in a w×h box (local coordinates from the box origin). */
export function shapePolygon(kind: ShapeKind, w: number, h: number, radius = 0): Point[] {
  switch (kind) {
    case 'rect':
      return unit([[0, 0], [1, 0], [1, 1], [0, 1]], w, h)
    case 'roundRect':
      return roundRectPolygon(w, h, radius)
    case 'ellipse':
      return ellipsePolygon(w, h)
    case 'triangle':
      return unit([[0.5, 0], [1, 1], [0, 1]], w, h)
    case 'rightTriangle':
      return unit([[0, 0], [1, 1], [0, 1]], w, h)
    case 'diamond':
      return unit([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]], w, h)
    case 'pentagon':
      return regular(5, w, h)
    case 'hexagon':
      return regular(6, w, h, 0)
    case 'star4':
      return star(4, 0.4, w, h)
    case 'star5':
      return star(5, 0.4, w, h)
    case 'star6':
      return star(6, 0.55, w, h)
    case 'arrowRight':
      return unit([[0, 0.3], [0.6, 0.3], [0.6, 0], [1, 0.5], [0.6, 1], [0.6, 0.7], [0, 0.7]], w, h)
    case 'arrowLeft':
      return unit([[1, 0.3], [0.4, 0.3], [0.4, 0], [0, 0.5], [0.4, 1], [0.4, 0.7], [1, 0.7]], w, h)
    case 'arrowUp':
      return unit([[0.3, 1], [0.3, 0.4], [0, 0.4], [0.5, 0], [1, 0.4], [0.7, 0.4], [0.7, 1]], w, h)
    case 'arrowDown':
      return unit([[0.3, 0], [0.3, 0.6], [0, 0.6], [0.5, 1], [1, 0.6], [0.7, 0.6], [0.7, 0]], w, h)
    case 'heart':
      return heartPolygon(w, h)
    case 'lightning':
      return unit([[0.55, 0], [0.2, 0.55], [0.45, 0.55], [0.35, 1], [0.8, 0.4], [0.55, 0.4], [0.7, 0]], w, h)
    case 'cross':
      return unit([[0.33, 0], [0.67, 0], [0.67, 0.33], [1, 0.33], [1, 0.67], [0.67, 0.67], [0.67, 1], [0.33, 1], [0.33, 0.67], [0, 0.67], [0, 0.33], [0.33, 0.33]], w, h)
    case 'calloutRect':
      return calloutRect(w, h, radius)
    case 'calloutRound':
      return calloutRound(w, h)
  }
}

/** A drawable path for the shape (true curves where the shape has them). */
export function shapePath(kind: ShapeKind, w: number, h: number, radius = 0): Path2D {
  const path = new Path2D()
  if (kind === 'ellipse') {
    path.ellipse(w / 2, h / 2, Math.max(0, w / 2), Math.max(0, h / 2), 0, 0, Math.PI * 2)
    path.closePath()
    return path
  }
  if (kind === 'roundRect') {
    const r = Math.max(0, Math.min(radius, w / 2, h / 2))
    path.roundRect(0, 0, w, h, r)
    return path
  }
  const poly = shapePolygon(kind, w, h, radius)
  poly.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)))
  path.closePath()
  return path
}
