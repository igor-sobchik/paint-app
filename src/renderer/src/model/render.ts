// Drawing: every object kind onto a 2D context, the whole document (for the screen and for export),
// text measurement, arrow heads and the brushes.

import { bezierPoint, localBounds, objectCenter, worldAABB } from './geometry'
import { shapePath } from './shapes'
import type { ArrowHead, Asset, LineDash, LineObject, PaintDoc, PaintObject, Point, Rect, ShapeObject, StrokeObject, TextObject } from './types'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export const LINE_HEIGHT = 1.25

export function fontString(t: Pick<TextObject, 'fontFamily' | 'fontSize' | 'bold' | 'italic'>): string {
  return `${t.italic ? 'italic ' : ''}${t.bold ? 'bold ' : ''}${t.fontSize}px "${t.fontFamily}", "Segoe UI", sans-serif`
}

let measureCtx: CanvasRenderingContext2D | null = null
function measurer(): CanvasRenderingContext2D {
  if (!measureCtx) {
    const c = document.createElement('canvas')
    c.width = 1
    c.height = 1
    measureCtx = c.getContext('2d')!
  }
  return measureCtx
}

/** The size of a text object's content (max line width × lines), with 2px of side padding. */
export function measureText(t: Pick<TextObject, 'text' | 'fontFamily' | 'fontSize' | 'bold' | 'italic'>): { w: number; h: number; lines: string[]; lineHeight: number } {
  const ctx = measurer()
  ctx.font = fontString(t)
  const lines = t.text.split('\n')
  let w = 0
  for (const line of lines) w = Math.max(w, ctx.measureText(line || ' ').width)
  const lineHeight = Math.round(t.fontSize * LINE_HEIGHT)
  return { w: Math.ceil(w) + 4, h: lineHeight * Math.max(1, lines.length), lines, lineHeight }
}

export function withMeasuredSize<T extends TextObject>(t: T): T {
  const m = measureText(t)
  return { ...t, w: m.w, h: m.h }
}

export function setDash(ctx: Ctx, dash: LineDash, width: number): void {
  if (dash === 'dashed') ctx.setLineDash([Math.max(4, width * 3), Math.max(3, width * 2)])
  else if (dash === 'dotted') ctx.setLineDash([Math.max(1, width * 0.01), Math.max(3, width * 2)])
  else ctx.setLineDash([])
}

/** Applies the object's rotation and flips about the centre of its bounds. */
export function applyObjectTransform(ctx: Ctx, obj: PaintObject): void {
  if (obj.rotation === 0 && !obj.flipX && !obj.flipY) return
  const c = objectCenter(obj)
  ctx.translate(c.x, c.y)
  ctx.rotate(obj.rotation)
  ctx.scale(obj.flipX ? -1 : 1, obj.flipY ? -1 : 1)
  ctx.translate(-c.x, -c.y)
}

// ---------------------------------------------------------------------------------------------
// Strokes and brushes
// ---------------------------------------------------------------------------------------------

/** The pen path: straight segments, or quadratic curves through the midpoints when smooth. */
export function strokePath(points: Point[], smooth: boolean, closed: boolean): Path2D {
  const path = new Path2D()
  if (!points.length) return path
  const pts = closed && points.length > 2 ? [...points, points[0]] : points
  path.moveTo(pts[0].x, pts[0].y)
  if (!smooth || pts.length < 3) {
    for (let i = 1; i < pts.length; i++) path.lineTo(pts[i].x, pts[i].y)
  } else {
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2
      const my = (pts[i].y + pts[i + 1].y) / 2
      path.quadraticCurveTo(pts[i].x, pts[i].y, mx, my)
    }
    const last = pts[pts.length - 1]
    path.lineTo(last.x, last.y)
  }
  if (closed) path.closePath()
  return path
}

/** Deterministic pseudo random numbers (spray dots are the same on every redraw). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function drawStroke(ctx: Ctx, s: StrokeObject): void {
  if (!s.points.length) return
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = s.stroke
  ctx.fillStyle = s.fill ?? 'transparent'
  ctx.lineWidth = s.strokeWidth
  setDash(ctx, s.dash, s.strokeWidth)

  if (s.brush === 'spray') {
    drawSpray(ctx, s)
    return
  }
  if (s.brush === 'calligraphy') {
    drawCalligraphy(ctx, s)
    return
  }
  if (s.brush === 'marker') {
    ctx.lineCap = 'square'
    ctx.lineJoin = 'bevel'
    ctx.globalCompositeOperation = 'multiply'
  }
  const path = strokePath(s.points, s.smooth, s.closed)
  if (s.closed && s.fill) ctx.fill(path)
  if (s.points.length === 1) {
    // A tap: a dot.
    ctx.beginPath()
    ctx.arc(s.points[0].x, s.points[0].y, s.strokeWidth / 2, 0, Math.PI * 2)
    ctx.fillStyle = s.stroke
    ctx.fill()
  } else {
    ctx.stroke(path)
  }
  ctx.globalCompositeOperation = 'source-over'
}

function drawCalligraphy(ctx: Ctx, s: StrokeObject): void {
  // A flat nib at 45°: each sample becomes a short diagonal line; consecutive ones form quads.
  const half = s.strokeWidth / 2
  const nx = Math.SQRT1_2 * half
  const ny = -Math.SQRT1_2 * half
  ctx.fillStyle = s.stroke
  const pts = s.points
  if (pts.length === 1) {
    ctx.beginPath()
    ctx.moveTo(pts[0].x - nx, pts[0].y - ny)
    ctx.lineTo(pts[0].x + nx, pts[0].y + ny)
    ctx.lineWidth = Math.max(1, s.strokeWidth / 6)
    ctx.stroke()
    return
  }
  ctx.beginPath()
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    ctx.moveTo(a.x - nx, a.y - ny)
    ctx.lineTo(a.x + nx, a.y + ny)
    ctx.lineTo(b.x + nx, b.y + ny)
    ctx.lineTo(b.x - nx, b.y - ny)
    ctx.closePath()
  }
  ctx.fill()
  // Thin edge so the quads join without hairline gaps.
  ctx.lineWidth = 0.8
  ctx.lineJoin = 'round'
  ctx.setLineDash([])
  ctx.stroke()
}

function drawSpray(ctx: Ctx, s: StrokeObject): void {
  const rnd = mulberry32(s.seed ?? 1)
  const radius = s.strokeWidth
  ctx.fillStyle = s.stroke
  const density = Math.max(6, Math.round(radius * 0.8))
  ctx.beginPath()
  const pts = s.points
  // Dots along the path every ~2px so the density does not depend on the mouse speed.
  let prev = pts[0]
  const emit = (p: Point) => {
    for (let k = 0; k < density; k++) {
      const a = rnd() * Math.PI * 2
      const r = Math.sqrt(rnd()) * radius
      const x = p.x + Math.cos(a) * r
      const y = p.y + Math.sin(a) * r
      ctx.moveTo(x, y)
      ctx.arc(x, y, 0.7, 0, Math.PI * 2)
    }
  }
  emit(prev)
  for (let i = 1; i < pts.length; i++) {
    const cur = pts[i]
    const d = Math.hypot(cur.x - prev.x, cur.y - prev.y)
    const steps = Math.max(1, Math.floor(d / 2))
    for (let j = 1; j <= steps; j++) emit({ x: prev.x + ((cur.x - prev.x) * j) / steps, y: prev.y + ((cur.y - prev.y) * j) / steps })
    prev = cur
  }
  ctx.fill()
}

// ---------------------------------------------------------------------------------------------
// Lines and arrow heads
// ---------------------------------------------------------------------------------------------

/** Size of an arrow head for a line width. */
const headSize = (w: number) => Math.max(8, w * 3.2)

/** How much the line itself is shortened at an end so it does not stick out of the head. */
function headInset(kind: ArrowHead, w: number): number {
  switch (kind) {
    case 'triangle':
    case 'diamond':
      return headSize(w) * 0.9
    case 'circle':
      return headSize(w) * 0.45
    case 'arrow':
      return w * 0.6
    default:
      return 0
  }
}

function drawHead(ctx: Ctx, kind: ArrowHead, tip: Point, from: Point, w: number, color: string): void {
  if (kind === 'none') return
  const size = headSize(w)
  const ang = Math.atan2(tip.y - from.y, tip.x - from.x)
  ctx.save()
  ctx.translate(tip.x, tip.y)
  ctx.rotate(ang)
  ctx.setLineDash([])
  ctx.fillStyle = color
  ctx.strokeStyle = color
  ctx.lineWidth = w
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  switch (kind) {
    case 'arrow':
      ctx.moveTo(-size, -size * 0.5)
      ctx.lineTo(0, 0)
      ctx.lineTo(-size, size * 0.5)
      ctx.stroke()
      break
    case 'triangle':
      ctx.moveTo(0, 0)
      ctx.lineTo(-size, -size * 0.45)
      ctx.lineTo(-size, size * 0.45)
      ctx.closePath()
      ctx.fill()
      break
    case 'diamond':
      ctx.moveTo(0, 0)
      ctx.lineTo(-size * 0.5, -size * 0.4)
      ctx.lineTo(-size, 0)
      ctx.lineTo(-size * 0.5, size * 0.4)
      ctx.closePath()
      ctx.fill()
      break
    case 'circle':
      ctx.arc(-size * 0.45, 0, size * 0.45, 0, Math.PI * 2)
      ctx.fill()
      break
    case 'bar':
      ctx.moveTo(0, -size * 0.5)
      ctx.lineTo(0, size * 0.5)
      ctx.stroke()
      break
  }
  ctx.restore()
}

export function drawLine(ctx: Ctx, l: LineObject): void {
  const a = { x: l.x1, y: l.y1 }
  const b = { x: l.x2, y: l.y2 }
  ctx.strokeStyle = l.stroke
  ctx.lineWidth = l.strokeWidth
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  setDash(ctx, l.dash, l.strokeWidth)
  // Directions at the ends (for a bend: tangents of the curve).
  const dirA = l.bend ? bezierPoint(a, l.bend, b, 0.05) : b
  const dirB = l.bend ? bezierPoint(a, l.bend, b, 0.95) : a
  const insetA = headInset(l.headStart, l.strokeWidth)
  const insetB = headInset(l.headEnd, l.strokeWidth)
  const shorten = (p: Point, towards: Point, by: number): Point => {
    const d = Math.hypot(towards.x - p.x, towards.y - p.y)
    if (!d || !by) return p
    const k = Math.min(by, d) / d
    return { x: p.x + (towards.x - p.x) * k, y: p.y + (towards.y - p.y) * k }
  }
  const sa = shorten(a, dirA, insetA)
  const sb = shorten(b, dirB, insetB)
  ctx.beginPath()
  ctx.moveTo(sa.x, sa.y)
  if (l.bend) ctx.quadraticCurveTo(l.bend.x, l.bend.y, sb.x, sb.y)
  else ctx.lineTo(sb.x, sb.y)
  ctx.stroke()
  drawHead(ctx, l.headStart, a, dirA, l.strokeWidth, l.stroke)
  drawHead(ctx, l.headEnd, b, dirB, l.strokeWidth, l.stroke)
}

// ---------------------------------------------------------------------------------------------
// Shapes, text, images
// ---------------------------------------------------------------------------------------------

export function drawShape(ctx: Ctx, s: ShapeObject): void {
  ctx.save()
  ctx.translate(s.x, s.y)
  const path = shapePath(s.kind, s.w, s.h, s.radius)
  if (s.fill) {
    ctx.fillStyle = s.fill
    ctx.fill(path)
  }
  if (s.stroke && s.strokeWidth > 0) {
    ctx.strokeStyle = s.stroke
    ctx.lineWidth = s.strokeWidth
    ctx.lineJoin = 'round'
    setDash(ctx, s.dash, s.strokeWidth)
    ctx.stroke(path)
  }
  ctx.restore()
}

export function drawText(ctx: Ctx, t: TextObject): void {
  const m = measureText(t)
  if (t.background) {
    ctx.fillStyle = t.background
    ctx.fillRect(t.x, t.y, t.w, t.h)
  }
  ctx.font = fontString(t)
  ctx.fillStyle = t.color
  ctx.textBaseline = 'top'
  ctx.textAlign = t.align
  const lineHeight = m.lineHeight
  const xBase = t.align === 'left' ? t.x + 2 : t.align === 'right' ? t.x + t.w - 2 : t.x + t.w / 2
  m.lines.forEach((line, i) => {
    const y = t.y + i * lineHeight + Math.round(lineHeight - t.fontSize) / 2
    ctx.fillText(line, xBase, y)
    if (t.underline || t.strike) {
      const w = ctx.measureText(line).width
      const x0 = t.align === 'left' ? xBase : t.align === 'right' ? xBase - w : xBase - w / 2
      ctx.fillRect(x0, y + (t.underline ? t.fontSize * 0.93 : t.fontSize * 0.55), w, Math.max(1, t.fontSize / 14))
    }
  })
}

export function drawImage(ctx: Ctx, o: PaintObject & { type: 'image' }, assets: Map<string, Asset>): void {
  const asset = assets.get(o.assetId)
  if (!asset) {
    ctx.fillStyle = 'rgba(128,128,128,0.25)'
    ctx.fillRect(o.x, o.y, o.w, o.h)
    return
  }
  ctx.imageSmoothingEnabled = !o.pixelated
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(asset.canvas as CanvasImageSource, o.x, o.y, o.w, o.h)
  ctx.imageSmoothingEnabled = true
}

export function drawObject(ctx: Ctx, obj: PaintObject, assets: Map<string, Asset>): void {
  if (obj.hidden) return
  ctx.save()
  ctx.globalAlpha = obj.opacity
  applyObjectTransform(ctx, obj)
  switch (obj.type) {
    case 'stroke':
      drawStroke(ctx, obj)
      break
    case 'line':
      drawLine(ctx, obj)
      break
    case 'shape':
      drawShape(ctx, obj)
      break
    case 'text':
      drawText(ctx, obj)
      break
    case 'image':
      drawImage(ctx, obj, assets)
      break
  }
  ctx.restore()
}

/** A checkerboard for transparent areas (tile size in device px of the target). */
export function drawCheckerboard(ctx: Ctx, r: Rect, tile = 8, light = '#ffffff', dark = '#cfd3da'): void {
  ctx.save()
  ctx.beginPath()
  ctx.rect(r.x, r.y, r.w, r.h)
  ctx.clip()
  ctx.fillStyle = light
  ctx.fillRect(r.x, r.y, r.w, r.h)
  ctx.fillStyle = dark
  const x0 = Math.floor(r.x / tile) * tile
  const y0 = Math.floor(r.y / tile) * tile
  for (let y = y0, j = Math.floor(y0 / tile); y < r.y + r.h; y += tile, j++) {
    for (let x = x0, i = Math.floor(x0 / tile); x < r.x + r.w; x += tile, i++) {
      if ((i + j) % 2 === 0) ctx.fillRect(x, y, tile, tile)
    }
  }
  ctx.restore()
}

export interface DrawDocOptions {
  /** Paint the background colour (false: objects only). */
  background?: boolean
  /** Leave these objects out. */
  skip?: Set<string>
  /** Only paint these objects. */
  only?: Set<string>
}

/** Draws the document at 1:1 in the current transform of `ctx` (the caller scales / offsets). */
export function drawDoc(ctx: Ctx, doc: PaintDoc, assets: Map<string, Asset>, opts: DrawDocOptions = {}): void {
  if (opts.background !== false && doc.background) {
    ctx.fillStyle = doc.background
    ctx.fillRect(0, 0, doc.width, doc.height)
  }
  for (const o of doc.objects) {
    if (opts.skip?.has(o.id)) continue
    if (opts.only && !opts.only.has(o.id)) continue
    drawObject(ctx, o, assets)
  }
}

export function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  w = Math.max(1, Math.round(w))
  h = Math.max(1, Math.round(h))
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    return c
  }
  return new OffscreenCanvas(w, h)
}

export function ctxOf(c: HTMLCanvasElement | OffscreenCanvas, readFrequently = false): Ctx {
  return c.getContext('2d', { willReadFrequently: readFrequently }) as Ctx
}

/**
 * The whole document (or a rectangle of it) as a bitmap at `scale`×, clipped to the canvas,
 * with or without the background.
 */
export function renderDoc(doc: PaintDoc, assets: Map<string, Asset>, opts: { scale?: number; rect?: Rect; background?: boolean | string; skip?: Set<string>; only?: Set<string> } = {}): HTMLCanvasElement | OffscreenCanvas {
  const scale = opts.scale ?? 1
  const rect = opts.rect ?? { x: 0, y: 0, w: doc.width, h: doc.height }
  const c = makeCanvas(rect.w * scale, rect.h * scale)
  const ctx = ctxOf(c)
  ctx.scale(scale, scale)
  ctx.translate(-rect.x, -rect.y)
  ctx.beginPath()
  ctx.rect(0, 0, doc.width, doc.height)
  ctx.clip()
  if (typeof opts.background === 'string') {
    ctx.fillStyle = opts.background
    ctx.fillRect(0, 0, doc.width, doc.height)
    drawDoc(ctx, doc, assets, { background: false, skip: opts.skip, only: opts.only })
  } else {
    drawDoc(ctx, doc, assets, { background: opts.background !== false, skip: opts.skip, only: opts.only })
  }
  return c
}

/** Renders one object (with its transform) into a bitmap covering its world bounds. */
export function rasterizeObject(obj: PaintObject, assets: Map<string, Asset>): { canvas: HTMLCanvasElement | OffscreenCanvas; rect: Rect } | null {
  const aabb = worldAABB(obj, true)
  const rect = { x: Math.floor(aabb.x), y: Math.floor(aabb.y), w: Math.ceil(aabb.x + aabb.w) - Math.floor(aabb.x), h: Math.ceil(aabb.y + aabb.h) - Math.floor(aabb.y) }
  if (rect.w <= 0 || rect.h <= 0) return null
  const c = makeCanvas(rect.w, rect.h)
  const ctx = ctxOf(c)
  // Leave the context untransformed afterwards: callers paint into the canvas in its own pixels.
  ctx.save()
  ctx.translate(-rect.x, -rect.y)
  drawObject(ctx, { ...obj, hidden: false }, assets)
  ctx.restore()
  return { canvas: c, rect }
}

export { localBounds }
