// Recognized text on the canvas: the words in reading order, which word is under a point, and the
// text of a selected range of words (what Ctrl+C copies). Pure functions over the OCR result.

import type { OcrLine, OcrResult } from '../../../preload/api'
import type { Point } from './types'

export interface TextWord {
  /** Index in reading order (all lines, all words). */
  index: number
  line: number
  text: string
  /** Corners in canvas pixels: top-left, top-right, bottom-right, bottom-left. */
  quad: Point[]
  conf: number
}

export interface TextLayout {
  lines: { text: string; quad: Point[]; first: number; last: number }[]
  words: TextWord[]
}

const quadOf = (b: number[], dx: number, dy: number): Point[] => [0, 1, 2, 3].map((i) => ({ x: (b[i * 2] ?? 0) + dx, y: (b[i * 2 + 1] ?? 0) + dy }))

/** The words and lines of a result, moved by (dx, dy) (a result for a part of the canvas). */
export function layoutText(result: Pick<OcrResult, 'lines'>, dx = 0, dy = 0): TextLayout {
  const lines: TextLayout['lines'] = []
  const words: TextWord[] = []
  result.lines.forEach((l: OcrLine) => {
    // A line without words (should not happen) still counts as one word.
    const ws = l.words.length ? l.words : [{ text: l.text, box: l.box, conf: 1 }]
    const first = words.length
    for (const w of ws) {
      if (!w.text.trim()) continue
      words.push({ index: words.length, line: lines.length, text: w.text, quad: quadOf(w.box, dx, dy), conf: w.conf })
    }
    if (words.length === first) return
    lines.push({ text: l.text, quad: quadOf(l.box, dx, dy), first, last: words.length - 1 })
  })
  return { lines, words }
}

/** Inside a convex quad (either winding). */
export function inQuad(p: Point, q: Point[]): boolean {
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i]
    const b = q[(i + 1) % 4]
    const c = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
    if (c === 0) continue
    const s = c > 0 ? 1 : -1
    if (sign === 0) sign = s
    else if (s !== sign) return false
  }
  return true
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = dx * dx + dy * dy
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** Distance from a point to a quad (0 inside). */
export function distToQuad(p: Point, q: Point[]): number {
  if (inQuad(p, q)) return 0
  let d = Infinity
  for (let i = 0; i < 4; i++) d = Math.min(d, distToSegment(p, q[i], q[(i + 1) % 4]))
  return d
}

/**
 * The word at a canvas point: the word it is on; on a line between words, the nearest word of
 * that line; elsewhere the nearest word within `maxDist` (canvas px), or -1.
 */
export function wordAt(layout: TextLayout, p: Point, maxDist = Infinity): number {
  for (const w of layout.words) if (inQuad(p, w.quad)) return w.index
  for (const l of layout.lines) {
    if (!inQuad(p, l.quad)) continue
    let best = -1
    let bd = Infinity
    for (let i = l.first; i <= l.last; i++) {
      const d = distToQuad(p, layout.words[i].quad)
      if (d < bd) [best, bd] = [i, d]
    }
    return best
  }
  let best = -1
  let bd = maxDist
  for (const w of layout.words) {
    const d = distToQuad(p, w.quad)
    if (d < bd) [best, bd] = [w.index, d]
  }
  return best
}

/**
 * The text of the words from `a` to `b` (either order, inclusive): words of one line joined by
 * spaces (a whole line as the engine wrote it), lines by line breaks.
 */
export function textOfRange(layout: TextLayout, a: number, b: number): string {
  if (!layout.words.length) return ''
  const lo = Math.max(0, Math.min(a, b))
  const hi = Math.min(layout.words.length - 1, Math.max(a, b))
  const out: string[] = []
  for (const l of layout.lines) {
    if (l.last < lo || l.first > hi) continue
    if (lo <= l.first && hi >= l.last) out.push(l.text)
    else
      out.push(
        layout.words
          .slice(Math.max(lo, l.first), Math.min(hi, l.last) + 1)
          .map((w) => w.text)
          .join(' ')
      )
  }
  return out.join('\n')
}

/** All the text: one line per recognized line. */
export function allText(layout: TextLayout): string {
  return layout.lines.map((l) => l.text).join('\n')
}

/** The axis-aligned bounds of a quad. */
export function quadBounds(q: Point[]): { x: number; y: number; w: number; h: number } {
  const xs = q.map((p) => p.x)
  const ys = q.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}
