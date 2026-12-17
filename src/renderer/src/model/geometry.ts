// Geometry: bounds, the object transform (rotation + flips about the centre of the local bounds),
// world <-> local conversion, moving / scaling geometry, hit tests and polygon helpers.

import { shapePolygon } from './shapes'
import type { Asset, LineObject, PaintObject, Point, Rect, Region, StrokeObject, TextObject } from './types'

export const TAU = Math.PI * 2

export function normalizeRect(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
}

export function rectCenter(r: Rect): Point {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 }
}

export function rectContainsPoint(r: Rect, p: Point, tol = 0): boolean {
  return p.x >= r.x - tol && p.x <= r.x + r.w + tol && p.y >= r.y - tol && p.y <= r.y + r.h + tol
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

export function rectContainsRect(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h
}

export function rectUnion(rects: Rect[]): Rect {
  if (!rects.length) return { x: 0, y: 0, w: 0, h: 0 }
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity
  for (const r of rects) {
    x0 = Math.min(x0, r.x)
    y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.w)
    y1 = Math.max(y1, r.y + r.h)
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

export function pointsBounds(points: Point[]): Rect {
  if (!points.length) return { x: 0, y: 0, w: 0, h: 0 }
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity
  for (const p of points) {
    if (p.x < x0) x0 = p.x
    if (p.y < y0) y0 = p.y
    if (p.x > x1) x1 = p.x
    if (p.y > y1) y1 = p.y
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

export function expandRect(r: Rect, by: number): Rect {
  return { x: r.x - by, y: r.y - by, w: r.w + by * 2, h: r.h + by * 2 }
}

export function roundRect(r: Rect): Rect {
  const x = Math.floor(r.x)
  const y = Math.floor(r.y)
  return { x, y, w: Math.ceil(r.x + r.w) - x, h: Math.ceil(r.y + r.h) - y }
}

export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

export function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  let t = len2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

export function distToPolyline(p: Point, pts: Point[], closed = false): number {
  if (pts.length === 1) return dist(p, pts[0])
  let best = Infinity
  const n = pts.length
  for (let i = 0; i < n - 1; i++) best = Math.min(best, distToSegment(p, pts[i], pts[i + 1]))
  if (closed && n > 2) best = Math.min(best, distToSegment(p, pts[n - 1], pts[0]))
  return best
}

export function pointInPolygon(p: Point, poly: Point[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

function orient(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

export function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)
  if (o1 * o2 < 0 && o3 * o4 < 0) return true
  const on = (p: Point, q: Point, r: Point) => Math.min(p.x, r.x) <= q.x && q.x <= Math.max(p.x, r.x) && Math.min(p.y, r.y) <= q.y && q.y <= Math.max(p.y, r.y)
  if (o1 === 0 && on(a, c, b)) return true
  if (o2 === 0 && on(a, d, b)) return true
  if (o3 === 0 && on(c, a, d)) return true
  if (o4 === 0 && on(c, b, d)) return true
  return false
}

export function polylinesIntersect(a: Point[], aClosed: boolean, b: Point[], bClosed: boolean): boolean {
  const segs = (pts: Point[], closed: boolean): [Point, Point][] => {
    const out: [Point, Point][] = []
    for (let i = 0; i < pts.length - 1; i++) out.push([pts[i], pts[i + 1]])
    if (closed && pts.length > 2) out.push([pts[pts.length - 1], pts[0]])
    return out
  }
  const sa = segs(a, aClosed)
  const sb = segs(b, bClosed)
  for (const [p, q] of sa) for (const [r, s] of sb) if (segmentsIntersect(p, q, r, s)) return true
  return false
}

export function rectPoints(r: Rect): Point[] {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h }
  ]
}

// ---------------------------------------------------------------------------------------------
// Bounds and transforms
// ---------------------------------------------------------------------------------------------

/** Bounds of the object's geometry in its own (unrotated, unflipped) coordinates. */
export function localBounds(obj: PaintObject): Rect {
  switch (obj.type) {
    case 'stroke':
      return pointsBounds(obj.points)
    case 'line': {
      const pts = [{ x: obj.x1, y: obj.y1 }, { x: obj.x2, y: obj.y2 }]
      if (obj.bend) pts.push(bezierPoint(pts[0], obj.bend, pts[1], 0.5))
      return pointsBounds(pts)
    }
    default:
      return { x: obj.x, y: obj.y, w: obj.w, h: obj.h }
  }
}

/** How far the painted pixels can reach beyond the geometry (stroke width, arrow heads). */
export function paintPadding(obj: PaintObject): number {
  switch (obj.type) {
    case 'stroke':
      return obj.strokeWidth / 2 + (obj.brush === 'spray' ? obj.strokeWidth : 1)
    case 'line':
      return obj.strokeWidth * (obj.headStart !== 'none' || obj.headEnd !== 'none' ? 4 : 0.5) + 1
    case 'shape':
      return (obj.stroke ? obj.strokeWidth / 2 : 0) + 1
    case 'text':
      return 2
    case 'image':
      return 0
  }
}

/** Local bounds grown by the paint padding: what a raster of the object has to cover. */
export function visualLocalBounds(obj: PaintObject): Rect {
  return expandRect(localBounds(obj), paintPadding(obj))
}

export function objectCenter(obj: PaintObject): Point {
  return rectCenter(localBounds(obj))
}

/** The world position of a point given in the object's local coordinates. */
export function toWorld(obj: PaintObject, p: Point, c: Point = objectCenter(obj)): Point {
  let x = p.x - c.x
  let y = p.y - c.y
  if (obj.flipX) x = -x
  if (obj.flipY) y = -y
  const cos = Math.cos(obj.rotation)
  const sin = Math.sin(obj.rotation)
  return { x: c.x + x * cos - y * sin, y: c.y + x * sin + y * cos }
}

/** The local position of a world point. */
export function toLocal(obj: PaintObject, p: Point, c: Point = objectCenter(obj)): Point {
  const dx = p.x - c.x
  const dy = p.y - c.y
  const cos = Math.cos(-obj.rotation)
  const sin = Math.sin(-obj.rotation)
  let x = dx * cos - dy * sin
  let y = dx * sin + dy * cos
  if (obj.flipX) x = -x
  if (obj.flipY) y = -y
  return { x: c.x + x, y: c.y + y }
}

export const hasTransform = (obj: PaintObject) => obj.rotation !== 0 || obj.flipX || obj.flipY

/** The four corners of the (visual or geometric) local bounds, in world coordinates. */
export function worldCorners(obj: PaintObject, visual = false): Point[] {
  const b = visual ? visualLocalBounds(obj) : localBounds(obj)
  const c = objectCenter(obj)
  return rectPoints(b).map((p) => toWorld(obj, p, c))
}

/** Axis-aligned world bounds of the painted object. */
export function worldAABB(obj: PaintObject, visual = true): Rect {
  if (!hasTransform(obj)) return visual ? visualLocalBounds(obj) : localBounds(obj)
  return pointsBounds(worldCorners(obj, visual))
}

export function bezierPoint(a: Point, c: Point, b: Point, t: number): Point {
  const mt = 1 - t
  return { x: mt * mt * a.x + 2 * mt * t * c.x + t * t * b.x, y: mt * mt * a.y + 2 * mt * t * c.y + t * t * b.y }
}

/** The points a line is drawn through (24 samples for a bend). */
export function linePoints(obj: LineObject): Point[] {
  const a = { x: obj.x1, y: obj.y1 }
  const b = { x: obj.x2, y: obj.y2 }
  if (!obj.bend) return [a, b]
  const out: Point[] = []
  for (let i = 0; i <= 24; i++) out.push(bezierPoint(a, obj.bend, b, i / 24))
  return out
}

/** The outline of the object's geometry in local coordinates (for region and marquee tests). */
export function localOutline(obj: PaintObject): { points: Point[]; closed: boolean } {
  switch (obj.type) {
    case 'stroke':
      return { points: obj.points, closed: obj.closed }
    case 'line':
      return { points: linePoints(obj), closed: false }
    case 'shape':
      return { points: shapePolygon(obj.kind, obj.w, obj.h, obj.radius).map((p) => ({ x: p.x + obj.x, y: p.y + obj.y })), closed: true }
    default:
      return { points: rectPoints(localBounds(obj)), closed: true }
  }
}

export function worldOutline(obj: PaintObject): { points: Point[]; closed: boolean } {
  const o = localOutline(obj)
  if (!hasTransform(obj)) return o
  const c = objectCenter(obj)
  return { points: o.points.map((p) => toWorld(obj, p, c)), closed: o.closed }
}

// ---------------------------------------------------------------------------------------------
// Moving and scaling
// ---------------------------------------------------------------------------------------------

export function translateObject<T extends PaintObject>(obj: T, dx: number, dy: number): T {
  if (!dx && !dy) return obj
  switch (obj.type) {
    case 'stroke':
      return { ...obj, points: obj.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) }
    case 'line':
      return { ...obj, x1: obj.x1 + dx, y1: obj.y1 + dy, x2: obj.x2 + dx, y2: obj.y2 + dy, bend: obj.bend ? { x: obj.bend.x + dx, y: obj.bend.y + dy } : null }
    default:
      return { ...obj, x: obj.x + dx, y: obj.y + dy }
  }
}

const MIN_SIZE = 1

/**
 * Maps the object's local geometry from the rectangle `from` onto `to` (both in local coordinates).
 * Degenerate axes (a horizontal polyline has no height) are only moved. Text scales its font by the
 * horizontal factor and keeps its measured aspect.
 */
export function scaleObjectLocal<T extends PaintObject>(obj: T, from: Rect, to: Rect): T {
  const sx = from.w >= 1e-6 ? to.w / from.w : 1
  const sy = from.h >= 1e-6 ? to.h / from.h : 1
  const mapX = (x: number) => (from.w >= 1e-6 ? to.x + (x - from.x) * sx : x - from.x + to.x + (to.w - from.w) / 2)
  const mapY = (y: number) => (from.h >= 1e-6 ? to.y + (y - from.y) * sy : y - from.y + to.y + (to.h - from.h) / 2)
  switch (obj.type) {
    case 'stroke':
      return { ...obj, points: obj.points.map((p) => ({ x: mapX(p.x), y: mapY(p.y) })) }
    case 'line':
      return { ...obj, x1: mapX(obj.x1), y1: mapY(obj.y1), x2: mapX(obj.x2), y2: mapY(obj.y2), bend: obj.bend ? { x: mapX(obj.bend.x), y: mapY(obj.bend.y) } : null }
    case 'text': {
      const k = Math.max(0.05, from.w >= 1e-6 ? sx : sy)
      const fontSize = Math.max(1, obj.fontSize * k)
      const t: TextObject = { ...obj, fontSize, x: to.x, y: to.y, w: obj.w * k, h: obj.h * k }
      return t as T
    }
    default:
      return { ...obj, x: to.x, y: to.y, w: Math.max(MIN_SIZE, to.w), h: Math.max(MIN_SIZE, to.h) }
  }
}

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
export const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

export function handlePoint(r: Rect, h: Handle): Point {
  const cx = r.x + r.w / 2
  const cy = r.y + r.h / 2
  switch (h) {
    case 'nw':
      return { x: r.x, y: r.y }
    case 'n':
      return { x: cx, y: r.y }
    case 'ne':
      return { x: r.x + r.w, y: r.y }
    case 'e':
      return { x: r.x + r.w, y: cy }
    case 'se':
      return { x: r.x + r.w, y: r.y + r.h }
    case 's':
      return { x: cx, y: r.y + r.h }
    case 'sw':
      return { x: r.x, y: r.y + r.h }
    case 'w':
      return { x: r.x, y: cy }
  }
}

export const oppositeHandle = (h: Handle): Handle => ({ nw: 'se', n: 's', ne: 'sw', e: 'w', se: 'nw', s: 'n', sw: 'ne', w: 'e' })[h] as Handle

/**
 * The rectangle that results from dragging handle `h` of `from` to the point `p` (same coordinate
 * space). `keepAspect` keeps from's aspect ratio (corner handles: both, edge handles: the other
 * side follows); `fromCenter` grows about the centre. Sizes never drop below 1.
 */
export function resizeRect(from: Rect, h: Handle, p: Point, opts: { keepAspect?: boolean; fromCenter?: boolean } = {}): Rect {
  let x0 = from.x
  let y0 = from.y
  let x1 = from.x + from.w
  let y1 = from.y + from.h
  const cx = from.x + from.w / 2
  const cy = from.y + from.h / 2
  const west = h.includes('w')
  const east = h.includes('e')
  const north = h.includes('n')
  const south = h.includes('s')
  if (opts.fromCenter) {
    if (west || east) {
      const half = Math.abs(p.x - cx)
      x0 = cx - half
      x1 = cx + half
    }
    if (north || south) {
      const half = Math.abs(p.y - cy)
      y0 = cy - half
      y1 = cy + half
    }
  } else {
    if (west) x0 = p.x
    if (east) x1 = p.x
    if (north) y0 = p.y
    if (south) y1 = p.y
  }
  let r = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) }
  if (opts.keepAspect && from.w > 0 && from.h > 0) {
    const aspect = from.w / from.h
    const horizontalOnly = (west || east) && !north && !south
    const verticalOnly = (north || south) && !west && !east
    let w = r.w
    let hgt = r.h
    if (horizontalOnly) hgt = w / aspect
    else if (verticalOnly) w = hgt * aspect
    else if (w / aspect > hgt) hgt = w / aspect
    else w = hgt * aspect
    // Anchor: the opposite side / corner (or the centre).
    const ax = opts.fromCenter ? cx : west ? from.x + from.w : east ? from.x : cx
    const ay = opts.fromCenter ? cy : north ? from.y + from.h : south ? from.y : cy
    const nx = opts.fromCenter || (!west && !east) ? ax - w / 2 : west ? ax - w : ax
    const ny = opts.fromCenter || (!north && !south) ? ay - hgt / 2 : north ? ay - hgt : ay
    r = { x: nx, y: ny, w, h: hgt }
  }
  if (r.w < MIN_SIZE) {
    r.w = MIN_SIZE
  }
  if (r.h < MIN_SIZE) {
    r.h = MIN_SIZE
  }
  return r
}

/**
 * Resizes an object by dragging one of its handles to the world point `p`, keeping the opposite
 * handle (or the centre) fixed in the world also when the object is rotated or flipped.
 */
export function resizeObject<T extends PaintObject>(obj: T, h: Handle, p: Point, opts: { keepAspect?: boolean; fromCenter?: boolean } = {}): T {
  const from = localBounds(obj)
  const c = rectCenter(from)
  const local = toLocal(obj, p, c)
  const keepAspect = opts.keepAspect || obj.type === 'text'
  const to = resizeRect(from, h, local, { ...opts, keepAspect })
  const scaled = scaleObjectLocal(obj, from, to)
  // Keep the anchor where it was in the world.
  const anchorLocal = opts.fromCenter ? c : handlePoint(from, oppositeHandle(h))
  const before = toWorld(obj, anchorLocal, c)
  const newBounds = localBounds(scaled)
  const anchorNew = opts.fromCenter ? rectCenter(newBounds) : handlePoint(newBounds, oppositeHandle(h))
  const after = toWorld(scaled, anchorNew, rectCenter(newBounds))
  return translateObject(scaled, before.x - after.x, before.y - after.y)
}

/** Rotates an object about a world point: its centre orbits, its own rotation grows by `angle`. */
export function rotateObjectAbout<T extends PaintObject>(obj: T, pivot: Point, angle: number): T {
  const c = objectCenter(obj)
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const dx = c.x - pivot.x
  const dy = c.y - pivot.y
  const nc = { x: pivot.x + dx * cos - dy * sin, y: pivot.y + dx * sin + dy * cos }
  const moved = translateObject(obj, nc.x - c.x, nc.y - c.y)
  return { ...moved, rotation: normalizeAngle(obj.rotation + angle) }
}

export function normalizeAngle(a: number): number {
  a = a % TAU
  if (a > Math.PI) a -= TAU
  if (a <= -Math.PI) a += TAU
  return Math.abs(a) < 1e-9 ? 0 : a
}

/** Mirrors an object about a vertical (axis 'x') or horizontal (axis 'y') world line through `pivot`. */
export function flipObjectAbout<T extends PaintObject>(obj: T, pivot: Point, axis: 'x' | 'y'): T {
  const c = objectCenter(obj)
  const nc = axis === 'x' ? { x: 2 * pivot.x - c.x, y: c.y } : { x: c.x, y: 2 * pivot.y - c.y }
  const moved = translateObject(obj, nc.x - c.x, nc.y - c.y)
  // A world reflection F composed with R(θ)·S equals R(−θ)·(F·S): the flip flag toggles, the
  // rotation reverses.
  return { ...moved, rotation: normalizeAngle(-obj.rotation), flipX: axis === 'x' ? !obj.flipX : obj.flipX, flipY: axis === 'y' ? !obj.flipY : obj.flipY }
}

/** Scales several objects about a world anchor (group resize). Rotated objects scale their local axes. */
export function scaleObjectsAbout<T extends PaintObject>(objs: T[], anchor: Point, sx: number, sy: number): T[] {
  return objs.map((o) => {
    const from = localBounds(o)
    const c = rectCenter(from)
    const nc = { x: anchor.x + (c.x - anchor.x) * sx, y: anchor.y + (c.y - anchor.y) * sy }
    // Swap the factors for objects turned by ~90°, so a group stretch stretches them the right way.
    const quarter = Math.round(o.rotation / (Math.PI / 2)) % 2 !== 0
    const lsx = quarter ? sy : sx
    const lsy = quarter ? sx : sy
    const to = { x: c.x - (from.w * lsx) / 2, y: c.y - (from.h * lsy) / 2, w: from.w * lsx, h: from.h * lsy }
    const scaled = scaleObjectLocal(o, from, to)
    const c2 = objectCenter(scaled)
    return translateObject(scaled, nc.x - c2.x, nc.y - c2.y)
  })
}

// ---------------------------------------------------------------------------------------------
// Hit testing
// ---------------------------------------------------------------------------------------------

/** Alpha of an asset's pixel at local (unflipped) image coordinates; 255 when unknown. */
export function assetAlphaAt(asset: Asset | undefined, u: number, v: number): number {
  if (!asset) return 255
  const x = Math.floor(u)
  const y = Math.floor(v)
  if (x < 0 || y < 0 || x >= asset.width || y >= asset.height) return 0
  const ctx = asset.canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!ctx) return 255
  return ctx.getImageData(x, y, 1, 1).data[3]
}

/**
 * Whether the world point hits the object: strokes and outlines within `tol` px, filled shapes
 * inside, text in its box, images on a non-transparent pixel.
 */
export function hitTest(obj: PaintObject, p: Point, tol: number, assets?: Map<string, Asset>): boolean {
  if (obj.hidden) return false
  const aabb = worldAABB(obj)
  if (!rectContainsPoint(aabb, p, tol)) return false
  const q = toLocal(obj, p)
  switch (obj.type) {
    case 'stroke': {
      const reach = obj.strokeWidth / 2 + tol + (obj.brush === 'spray' ? obj.strokeWidth : 0)
      if (obj.points.length === 1) return dist(q, obj.points[0]) <= reach
      if (obj.closed && obj.fill && pointInPolygon(q, obj.points)) return true
      return distToPolyline(q, obj.points, obj.closed) <= reach
    }
    case 'line': {
      const pts = linePoints(obj)
      const reach = obj.strokeWidth / 2 + tol
      if (distToPolyline(q, pts) <= reach) return true
      // Arrow heads
      const headReach = obj.strokeWidth * 3 + tol
      if (obj.headStart !== 'none' && dist(q, pts[0]) <= headReach) return true
      if (obj.headEnd !== 'none' && dist(q, pts[pts.length - 1]) <= headReach) return true
      return false
    }
    case 'shape': {
      const poly = shapePolygon(obj.kind, obj.w, obj.h, obj.radius).map((pt) => ({ x: pt.x + obj.x, y: pt.y + obj.y }))
      if (obj.fill && pointInPolygon(q, poly)) return true
      const reach = (obj.stroke ? obj.strokeWidth / 2 : 0) + tol
      return distToPolyline(q, poly, true) <= reach
    }
    case 'text':
      return rectContainsPoint(localBounds(obj), q, tol)
    case 'image': {
      const b = localBounds(obj)
      if (!rectContainsPoint(b, q, tol)) return false
      const asset = assets?.get(obj.assetId)
      if (!asset || obj.w <= 0 || obj.h <= 0) return true
      const u = ((q.x - b.x) / b.w) * asset.width
      const v = ((q.y - b.y) / b.h) * asset.height
      if (assetAlphaAt(asset, u, v) > 8) return true
      // Near the edge of the pixel grid, be a little lenient: test a few neighbours.
      const k = Math.max(1, (tol / b.w) * asset.width)
      for (const [du, dv] of [
        [k, 0],
        [-k, 0],
        [0, k],
        [0, -k]
      ])
        if (assetAlphaAt(asset, u + du, v + dv) > 8) return true
      return false
    }
  }
}

/** The topmost object under the point, honouring hidden/locked flags. */
export function topObjectAt(objects: PaintObject[], p: Point, tol: number, assets?: Map<string, Asset>, includeLocked = false): PaintObject | null {
  for (let i = objects.length - 1; i >= 0; i--) {
    const o = objects[i]
    if (o.hidden || (o.locked && !includeLocked)) continue
    if (hitTest(o, p, tol, assets)) return o
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// Regions
// ---------------------------------------------------------------------------------------------

export function regionBounds(r: Region): Rect {
  return r.kind === 'rect' ? r.rect : pointsBounds(r.points)
}

export function regionPolygon(r: Region): Point[] {
  return r.kind === 'rect' ? rectPoints(r.rect) : r.points
}

export function pointInRegion(r: Region, p: Point): boolean {
  return r.kind === 'rect' ? rectContainsPoint(r.rect, p) : pointInPolygon(p, r.points)
}

export type RegionRelation = 'outside' | 'inside' | 'partial'

/** How an object relates to a region: fully inside, fully outside, or cut by its edge. */
export function classifyAgainstRegion(obj: PaintObject, region: Region, assets?: Map<string, Asset>): RegionRelation {
  const rb = regionBounds(region)
  const aabb = worldAABB(obj)
  if (!rectsIntersect(aabb, rb)) return 'outside'
  const poly = regionPolygon(region)
  const outline = worldOutline(obj)
  const inside = outline.points.map((p) => pointInRegion(region, p))
  const anyInside = inside.some(Boolean)
  const allInside = inside.every(Boolean)
  const edgesCross = polylinesIntersect(outline.points, outline.closed, poly, true)
  if (allInside && !edgesCross) {
    // A rectangle region that contains every outline point but crosses nothing contains the object.
    // Stroke width can still poke out; count it as inside (Paint users expect the whole stroke).
    return 'inside'
  }
  if (anyInside || edgesCross) return 'partial'
  // No outline point inside and no crossing: the region is inside the object (a filled shape or
  // image), or in the hole of an unfilled one.
  const vertexHits = poly.some((v) => hitTest(obj, v, 0, assets))
  if (vertexHits) return 'partial'
  // A region entirely inside an image's transparent area or a shape's hole.
  return 'outside'
}

/** Objects whose world bounds touch the rectangle (marquee with the Select tool). */
export function objectsInRect(objects: PaintObject[], r: Rect): PaintObject[] {
  return objects.filter((o) => !o.hidden && !o.locked && rectsIntersect(worldAABB(o, false), r) && touchesRect(o, r))
}

function touchesRect(o: PaintObject, r: Rect): boolean {
  const outline = worldOutline(o)
  if (outline.points.some((p) => rectContainsPoint(r, p))) return true
  if (polylinesIntersect(outline.points, outline.closed, rectPoints(r), true)) return true
  // The marquee lies inside the object.
  return hitTest(o, rectCenter(r), 0)
}

/** The frame to show around a selection: one object's own (rotated) bounds, or the union of several. */
export function selectionFrame(objs: PaintObject[]): { rect: Rect; rotation: number; center: Point } {
  if (objs.length === 1 && objs[0].type !== 'line') {
    const o = objs[0]
    const rect = localBounds(o)
    return { rect, rotation: o.rotation, center: rectCenter(rect) }
  }
  const rect = rectUnion(objs.map((o) => worldAABB(o, false)))
  return { rect, rotation: 0, center: rectCenter(rect) }
}

export function strokeLength(s: StrokeObject): number {
  let len = 0
  for (let i = 1; i < s.points.length; i++) len += dist(s.points[i - 1], s.points[i])
  return len
}

/** Ramer–Douglas–Peucker simplification (keeps the look, drops redundant pen samples). */
export function simplifyPoints(points: Point[], epsilon: number): Point[] {
  if (points.length <= 2) return points
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[points.length - 1] = 1
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    let maxD = 0
    let idx = -1
    for (let i = a + 1; i < b; i++) {
      const d = distToSegment(points[i], points[a], points[b])
      if (d > maxD) {
        maxD = d
        idx = i
      }
    }
    if (idx > 0 && maxD > epsilon) {
      keep[idx] = 1
      stack.push([a, idx], [idx, b])
    }
  }
  return points.filter((_, i) => keep[i])
}
