import { describe, expect, it } from 'vitest'
import { bmpStats, isEmptyStrip } from './stripStats'

/** A 32-bit bottom-up BMP, w×h, with each pixel from `px(x, y)` (0xRRGGBB). */
function bmp(w: number, h: number, px: (x: number, y: number) => number): Buffer {
  const off = 54
  const buf = Buffer.alloc(off + w * h * 4)
  buf.write('BM', 0)
  buf.writeUInt32LE(buf.length, 2)
  buf.writeUInt32LE(off, 10)
  buf.writeUInt32LE(40, 14)
  buf.writeInt32LE(w, 18)
  buf.writeInt32LE(h, 22)
  buf.writeUInt16LE(1, 26)
  buf.writeUInt16LE(32, 28)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = px(x, y)
      const i = off + (h - 1 - y) * w * 4 + x * 4
      buf[i] = c & 255
      buf[i + 1] = (c >> 8) & 255
      buf[i + 2] = (c >> 16) & 255
      buf[i + 3] = 255
    }
  return buf
}

const BG = 0xf4f5f7

describe('strip stats', () => {
  it('reads colours top-down from a bottom-up BMP, inside the rectangle only', () => {
    const b = bmp(20, 10, (x, y) => (y < 5 ? 0xff0000 : x < 10 ? 0x00ff00 : 0x0000ff))
    expect(bmpStats(b, { x: 0, y: 0, width: 20, height: 5 }, 1)).toEqual({ colours: 1, top: 0xff0000, share: 1 })
    const s = bmpStats(b, { x: 0, y: 5, width: 20, height: 5 }, 1)
    expect(s.colours).toBe(2)
    expect(s.share).toBe(0.5)
  })

  it('an empty frame in the window colour is empty; a drawn toolbar or another flat window is not', () => {
    const empty = bmpStats(bmp(100, 40, () => BG), { x: 0, y: 0, width: 100, height: 40 }, 1)
    expect(isEmptyStrip(empty, BG)).toBe(true)
    // Toolbar: icons and text in many colours.
    const toolbar = bmpStats(bmp(100, 40, (x, y) => (x % 10 < 3 && y > 10 && y < 30 ? (x * 2500 + y * 37) & 0xffffff : BG)), { x: 0, y: 0, width: 100, height: 40 }, 1)
    expect(isEmptyStrip(toolbar, BG)).toBe(false)
    // A flat dark editor (another program) in front of PaintApp's strip.
    const other = bmpStats(bmp(100, 40, () => 0x1e1e1e), { x: 0, y: 0, width: 100, height: 40 }, 1)
    expect(isEmptyStrip(other, BG)).toBe(false)
    // The dark theme's empty frame.
    expect(isEmptyStrip(bmpStats(bmp(50, 20, () => 0x15171c), { x: 0, y: 0, width: 50, height: 20 }, 1), 0x15171c)).toBe(true)
  })
})
