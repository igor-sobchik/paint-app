// "Crop to content": the smallest rectangle outside of which a picture is only background.
// Pure functions over RGBA pixels (unit-tested without a DOM).

import type { Rect } from './types'

export interface Pixels {
  width: number
  height: number
  data: Uint8ClampedArray | Uint8Array
}

export type Rgba = [number, number, number, number]

/** Whether the pixel at byte offset i counts as background `ref` (transparent ref: alpha only). */
function isBackground(d: Pixels['data'], i: number, ref: Rgba, tol: number): boolean {
  if (ref[3] === 0) return d[i + 3] <= tol
  return Math.abs(d[i] - ref[0]) <= tol && Math.abs(d[i + 1] - ref[1]) <= tol && Math.abs(d[i + 2] - ref[2]) <= tol && Math.abs(d[i + 3] - ref[3]) <= tol
}

/** The bounds of every pixel that is not `ref`, or null when the whole picture is `ref`. */
export function trimBounds(px: Pixels, ref: Rgba, tol = 8): Rect | null {
  const { width: w, height: h, data: d } = px
  const rowEmpty = (y: number) => {
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) if (!isBackground(d, i, ref, tol)) return false
    return true
  }
  const colEmpty = (x: number, y0: number, y1: number) => {
    for (let y = y0; y <= y1; y++) if (!isBackground(d, (y * w + x) * 4, ref, tol)) return false
    return true
  }
  let top = 0
  while (top < h && rowEmpty(top)) top++
  if (top === h) return null
  let bottom = h - 1
  while (bottom > top && rowEmpty(bottom)) bottom--
  let left = 0
  while (left < w - 1 && colEmpty(left, top, bottom)) left++
  let right = w - 1
  while (right > left && colEmpty(right, top, bottom)) right--
  return { x: left, y: top, w: right - left + 1, h: bottom - top + 1 }
}

export function pixelAt(px: Pixels, x: number, y: number): Rgba {
  const i = (y * px.width + x) * 4
  return [px.data[i], px.data[i + 1], px.data[i + 2], px.data[i + 3]]
}

const same = (a: Rgba, b: Rgba, tol: number) => a.every((v, i) => Math.abs(v - b[i]) <= tol)

/**
 * The content rectangle of a flattened picture whose canvas background is `background` (null:
 * transparent). When that trims nothing but all four corners share another colour (a screenshot
 * with a uniform border), that colour counts as the background instead.
 */
export function contentBounds(px: Pixels, background: Rgba | null, tol = 8): Rect | null {
  const ref: Rgba = background ?? [0, 0, 0, 0]
  const r = trimBounds(px, ref, tol)
  if (!r) return null
  const full = r.x === 0 && r.y === 0 && r.w === px.width && r.h === px.height
  if (!full) return r
  const corners = [pixelAt(px, 0, 0), pixelAt(px, px.width - 1, 0), pixelAt(px, 0, px.height - 1), pixelAt(px, px.width - 1, px.height - 1)]
  const c = corners[0]
  if (corners.every((k) => same(k, c, tol)) && !same(c, ref, tol)) return trimBounds(px, c[3] <= tol ? [0, 0, 0, 0] : c, tol) ?? r
  return r
}
