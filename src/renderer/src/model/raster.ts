// Pixel operations that turn (parts of) objects into image objects: cutting by a region selection,
// erasing, flood fill, colour picking, and loading / exporting bitmaps.

import { expandRect, hitTest, pointsBounds, rectsIntersect, regionBounds, regionPolygon, roundRect, worldAABB } from './geometry'
import { ctxOf, makeCanvas, rasterizeObject, renderDoc } from './render'
import { newId, type Asset, type ImageObject, type PaintDoc, type PaintObject, type Point, type Rect, type Region } from './types'

export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas

export function makeAsset(canvas: AnyCanvas): Asset {
  return { id: newId('a'), width: canvas.width, height: canvas.height, canvas }
}

export function imageObject(asset: Asset, x: number, y: number, extra: Partial<ImageObject> = {}): ImageObject {
  return { id: newId(), type: 'image', x, y, w: asset.width, h: asset.height, assetId: asset.id, rotation: 0, flipX: false, flipY: false, opacity: 1, ...extra }
}

/** The smallest rectangle of a canvas with non-transparent pixels, or null if it is empty. */
export function opaqueBounds(canvas: AnyCanvas): Rect | null {
  const w = canvas.width
  const h = canvas.height
  if (!w || !h) return null
  const data = ctxOf(canvas, true).getImageData(0, 0, w, h).data
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] !== 0) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  if (x1 < 0) return null
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/** Copies a rectangle of a canvas into a new canvas. */
export function cropCanvas(canvas: AnyCanvas, r: Rect): AnyCanvas {
  const out = makeCanvas(r.w, r.h)
  ctxOf(out).drawImage(canvas as CanvasImageSource, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h)
  return out
}

/** Trims transparent borders; returns the trimmed canvas and its offset, or null for an empty one. */
export function trimmed(canvas: AnyCanvas): { canvas: AnyCanvas; dx: number; dy: number } | null {
  const b = opaqueBounds(canvas)
  if (!b) return null
  if (b.x === 0 && b.y === 0 && b.w === canvas.width && b.h === canvas.height) return { canvas, dx: 0, dy: 0 }
  return { canvas: cropCanvas(canvas, b), dx: b.x, dy: b.y }
}

function regionPath(region: Region, offsetX: number, offsetY: number): Path2D {
  const path = new Path2D()
  if (region.kind === 'rect') {
    const r = region.rect
    path.rect(r.x - offsetX, r.y - offsetY, r.w, r.h)
  } else {
    region.points.forEach((p, i) => (i ? path.lineTo(p.x - offsetX, p.y - offsetY) : path.moveTo(p.x - offsetX, p.y - offsetY)))
    path.closePath()
  }
  return path
}

/** An object rasterised and cut by a region: the piece inside and the piece outside (either may be null). */
export function splitObjectByRegion(obj: PaintObject, region: Region, assets: Map<string, Asset>): { inside: ImageObject | null; outside: ImageObject | null; assets: Asset[] } {
  const raster = rasterizeObject(obj, assets)
  if (!raster) return { inside: null, outside: null, assets: [] }
  const made: Asset[] = []
  const piece = (mode: 'in' | 'out'): ImageObject | null => {
    const c = makeCanvas(raster.rect.w, raster.rect.h)
    const ctx = ctxOf(c)
    ctx.drawImage(raster.canvas as CanvasImageSource, 0, 0)
    ctx.globalCompositeOperation = mode === 'in' ? 'destination-in' : 'destination-out'
    ctx.fillStyle = '#000'
    ctx.fill(regionPath(region, raster.rect.x, raster.rect.y))
    ctx.globalCompositeOperation = 'source-over'
    const t = trimmed(c)
    if (!t) return null
    const asset = makeAsset(t.canvas)
    made.push(asset)
    return imageObject(asset, raster.rect.x + t.dx, raster.rect.y + t.dy, { opacity: 1, name: obj.name, locked: obj.locked })
  }
  return { inside: piece('in'), outside: piece('out'), assets: made }
}

/** A polyline path for an eraser trail of the given width (round caps and joins). */
function trailPath(points: Point[], offsetX: number, offsetY: number): Path2D {
  const path = new Path2D()
  points.forEach((p, i) => (i ? path.lineTo(p.x - offsetX, p.y - offsetY) : path.moveTo(p.x - offsetX, p.y - offsetY)))
  if (points.length === 1) path.lineTo(points[0].x - offsetX + 0.01, points[0].y - offsetY)
  return path
}

/** Whether the eraser trail touches the object. */
export function trailTouches(obj: PaintObject, points: Point[], width: number, assets: Map<string, Asset>): boolean {
  const pb = expandRect(pointsBounds(points), width / 2)
  if (!rectsIntersect(worldAABB(obj), pb)) return false
  // Sample the trail densely enough for the eraser radius.
  const step = Math.max(1, width / 3)
  let prev = points[0]
  if (hitTest(obj, prev, width / 2, assets)) return true
  for (let i = 1; i < points.length; i++) {
    const cur = points[i]
    const d = Math.hypot(cur.x - prev.x, cur.y - prev.y)
    const n = Math.max(1, Math.ceil(d / step))
    for (let j = 1; j <= n; j++) {
      const p = { x: prev.x + ((cur.x - prev.x) * j) / n, y: prev.y + ((cur.y - prev.y) * j) / n }
      if (hitTest(obj, p, width / 2, assets)) return true
    }
    prev = cur
  }
  return false
}

/**
 * Erases a trail from the objects it touches: each becomes an image object (its transform baked in)
 * with the trail punched out. Objects the trail misses stay as they are.
 */
export function eraseTrail(objects: PaintObject[], points: Point[], width: number, assets: Map<string, Asset>): { objects: PaintObject[]; assets: Asset[]; touched: number } {
  const made: Asset[] = []
  let touched = 0
  const out: PaintObject[] = []
  for (const obj of objects) {
    if (obj.hidden || obj.locked || !trailTouches(obj, points, width, assets)) {
      out.push(obj)
      continue
    }
    touched++
    const raster = rasterizeObject(obj, assets)
    if (!raster) continue
    const ctx = ctxOf(raster.canvas)
    ctx.globalCompositeOperation = 'destination-out'
    ctx.strokeStyle = '#000'
    ctx.lineWidth = width
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.stroke(trailPath(points, raster.rect.x, raster.rect.y))
    ctx.globalCompositeOperation = 'source-over'
    const t = trimmed(raster.canvas)
    if (!t) continue // erased completely
    const asset = makeAsset(t.canvas)
    made.push(asset)
    out.push(imageObject(asset, raster.rect.x + t.dx, raster.rect.y + t.dy, { name: obj.name }))
  }
  return { objects: out, assets: made, touched }
}

export function parseColor(color: string): [number, number, number, number] {
  const c = makeCanvas(1, 1)
  const ctx = ctxOf(c, true)
  ctx.clearRect(0, 0, 1, 1)
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 1, 1)
  const d = ctx.getImageData(0, 0, 1, 1).data
  return [d[0], d[1], d[2], d[3]]
}

/**
 * Flood fill of the flattened document from a point: the connected area of similar colour becomes
 * an image object filled with `color`. Returns null outside the canvas or when nothing changes.
 */
export function floodFill(doc: PaintDoc, assets: Map<string, Asset>, p: Point, color: string, tolerance: number): { object: ImageObject; asset: Asset } | null {
  const sx = Math.floor(p.x)
  const sy = Math.floor(p.y)
  if (sx < 0 || sy < 0 || sx >= doc.width || sy >= doc.height) return null
  const w = doc.width
  const h = doc.height
  const flat = renderDoc(doc, assets, { background: true })
  const data = ctxOf(flat, true).getImageData(0, 0, w, h).data
  const i0 = (sy * w + sx) * 4
  const r0 = data[i0],
    g0 = data[i0 + 1],
    b0 = data[i0 + 2],
    a0 = data[i0 + 3]
  const tol = Math.max(0, Math.min(255, Math.round((tolerance / 100) * 255)))
  const similar = (i: number) => {
    const da = Math.abs(data[i + 3] - a0)
    if (a0 === 0 && data[i + 3] === 0) return true
    return Math.abs(data[i] - r0) <= tol && Math.abs(data[i + 1] - g0) <= tol && Math.abs(data[i + 2] - b0) <= tol && da <= tol
  }
  const mask = new Uint8Array(w * h)
  const stack: number[] = [sy * w + sx]
  mask[sy * w + sx] = 1
  let minX = sx,
    maxX = sx,
    minY = sy,
    maxY = sy
  while (stack.length) {
    const idx = stack.pop()!
    const x = idx % w
    const y = (idx - x) / w
    // Scanline: walk left and right.
    let lx = x
    while (lx > 0 && !mask[idx - (x - lx) - 1] && similar((idx - (x - lx) - 1) * 4)) lx--
    let rx = x
    while (rx < w - 1 && !mask[idx + (rx - x) + 1] && similar((idx + (rx - x) + 1) * 4)) rx++
    for (let cx = lx; cx <= rx; cx++) {
      const ci = y * w + cx
      mask[ci] = 1
      if (y > 0) {
        const up = ci - w
        if (!mask[up] && similar(up * 4)) {
          mask[up] = 1
          stack.push(up)
        }
      }
      if (y < h - 1) {
        const dn = ci + w
        if (!mask[dn] && similar(dn * 4)) {
          mask[dn] = 1
          stack.push(dn)
        }
      }
    }
    if (lx < minX) minX = lx
    if (rx > maxX) maxX = rx
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const bw = maxX - minX + 1
  const bh = maxY - minY + 1
  const [cr, cg, cb, ca] = parseColor(color)
  const out = new ImageData(bw, bh)
  const od = out.data
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      if (mask[(y + minY) * w + (x + minX)]) {
        const o = (y * bw + x) * 4
        od[o] = cr
        od[o + 1] = cg
        od[o + 2] = cb
        od[o + 3] = ca
      }
    }
  }
  const c = makeCanvas(bw, bh)
  ctxOf(c).putImageData(out, 0, 0)
  const asset = makeAsset(c)
  return { object: imageObject(asset, minX, minY, { name: 'Fill' }), asset }
}

/** The flattened colour under a point as #rrggbb (alpha ignored; transparent → null). */
export function pickColor(doc: PaintDoc, assets: Map<string, Asset>, p: Point): string | null {
  const x = Math.floor(p.x)
  const y = Math.floor(p.y)
  if (x < 0 || y < 0 || x >= doc.width || y >= doc.height) return null
  const flat = renderDoc(doc, assets, { background: true, rect: { x, y, w: 1, h: 1 } })
  const d = ctxOf(flat, true).getImageData(0, 0, 1, 1).data
  if (d[3] === 0) return null
  return rgbToHex(d[0], d[1], d[2])
}

export function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
}

/** The canvas pixel-aligned rectangle of a region (what Crop uses). */
export function regionPixelRect(region: Region, doc: PaintDoc): Rect | null {
  const b = roundRect(regionBounds(region))
  const x0 = Math.max(0, b.x)
  const y0 = Math.max(0, b.y)
  const x1 = Math.min(doc.width, b.x + b.w)
  const y1 = Math.min(doc.height, b.y + b.h)
  if (x1 <= x0 || y1 <= y0) return null
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** The flattened pixels inside a region as a canvas (for the system clipboard). */
export function regionToCanvas(doc: PaintDoc, assets: Map<string, Asset>, region: Region, withBackground: boolean): AnyCanvas | null {
  const r = regionPixelRect(region, doc)
  if (!r) return null
  const flat = renderDoc(doc, assets, { background: withBackground, rect: r })
  if (region.kind === 'lasso') {
    const ctx = ctxOf(flat)
    ctx.globalCompositeOperation = 'destination-in'
    ctx.fill(regionPath(region, r.x, r.y))
    ctx.globalCompositeOperation = 'source-over'
  }
  return flat
}

export const regionOutline = regionPolygon
