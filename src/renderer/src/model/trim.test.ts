import { describe, expect, it } from 'vitest'
import { contentBounds, trimBounds, type Rgba } from './trim'

function picture(w: number, h: number, bg: Rgba, paint: [number, number, number, number, Rgba][] = []) {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) data.set(bg, i * 4)
  for (const [x0, y0, x1, y1, c] of paint) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) data.set(c, (y * w + x) * 4)
  return { width: w, height: h, data }
}
const WHITE: Rgba = [255, 255, 255, 255]
const RED: Rgba = [237, 28, 36, 255]
const CLEAR: Rgba = [0, 0, 0, 0]

describe('trimBounds', () => {
  it('finds the drawing on a white canvas', () => {
    const px = picture(100, 80, WHITE, [[10, 20, 39, 29, RED]])
    expect(trimBounds(px, WHITE)).toEqual({ x: 10, y: 20, w: 30, h: 10 })
  })
  it('handles several pieces and edges', () => {
    const px = picture(50, 50, WHITE, [
      [0, 5, 0, 5, RED],
      [40, 49, 49, 49, RED]
    ])
    expect(trimBounds(px, WHITE)).toEqual({ x: 0, y: 5, w: 50, h: 45 })
  })
  it('is null for an empty picture', () => {
    expect(trimBounds(picture(20, 20, WHITE), WHITE)).toBeNull()
    expect(trimBounds(picture(20, 20, CLEAR), CLEAR)).toBeNull()
  })
  it('on a transparent canvas only alpha counts (white strokes are content)', () => {
    const px = picture(30, 30, CLEAR, [[5, 6, 7, 8, WHITE]])
    expect(trimBounds(px, CLEAR)).toEqual({ x: 5, y: 6, w: 3, h: 3 })
  })
  it('ignores near-background noise within the tolerance (antialiasing, JPEG)', () => {
    const px = picture(30, 30, WHITE, [
      [0, 0, 29, 0, [250, 252, 251, 255]],
      [10, 10, 12, 12, RED]
    ])
    expect(trimBounds(px, WHITE)).toEqual({ x: 10, y: 10, w: 3, h: 3 })
  })
})

describe('contentBounds', () => {
  it('uses the canvas colour', () => {
    expect(contentBounds(picture(60, 40, WHITE, [[3, 4, 5, 6, RED]]), WHITE)).toEqual({ x: 3, y: 4, w: 3, h: 3 })
  })
  it('falls back to a uniform border colour (a screenshot with a grey margin)', () => {
    const GREY: Rgba = [200, 200, 200, 255]
    const px = picture(60, 40, GREY, [[10, 10, 19, 14, RED]])
    expect(contentBounds(px, WHITE)).toEqual({ x: 10, y: 10, w: 10, h: 5 })
  })
  it('keeps the whole picture when the corners differ', () => {
    const px = picture(10, 10, [10, 20, 30, 255], [[0, 0, 0, 0, RED]])
    expect(contentBounds(px, WHITE)).toEqual({ x: 0, y: 0, w: 10, h: 10 })
  })
  it('is null when there is nothing but background', () => {
    expect(contentBounds(picture(10, 10, WHITE), WHITE)).toBeNull()
    expect(contentBounds(picture(10, 10, CLEAR), null)).toBeNull()
  })
})
