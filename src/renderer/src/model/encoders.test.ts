import { describe, expect, it } from 'vitest'
import { encodeBmp, encodeGif, encodeIco, encodePdfJpeg, encodeTiff } from './encoders'

function pixels(w: number, h: number, fill: (x: number, y: number) => [number, number, number, number]) {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = fill(x, y)
      data.set([r, g, b, a], (y * w + x) * 4)
    }
  return { width: w, height: h, data }
}

describe('BMP', () => {
  it('writes a 32-bit bottom-up bitmap', () => {
    const px = pixels(2, 2, (x, y) => (x === 0 && y === 0 ? [255, 0, 0, 255] : [0, 0, 255, 128]))
    const out = encodeBmp(px)
    const v = new DataView(out.buffer)
    expect(String.fromCharCode(out[0], out[1])).toBe('BM')
    expect(v.getUint32(2, true)).toBe(out.length)
    expect(v.getInt32(18, true)).toBe(2)
    expect(v.getInt32(22, true)).toBe(2)
    expect(v.getUint16(28, true)).toBe(32)
    const off = v.getUint32(10, true)
    // Bottom row first (BGRA): pixel (0,1) is blue; the red top-left pixel is in the second row.
    expect([...out.subarray(off, off + 4)]).toEqual([255, 0, 0, 128])
    expect([...out.subarray(off + 8, off + 12)]).toEqual([0, 0, 255, 255])
  })
})

describe('TIFF', () => {
  it('has a valid, sorted IFD with the image size and RGBA samples', () => {
    const px = pixels(3, 2, () => [1, 2, 3, 4])
    const out = encodeTiff(px)
    const v = new DataView(out.buffer)
    expect(String.fromCharCode(out[0], out[1])).toBe('II')
    expect(v.getUint16(2, true)).toBe(42)
    const ifd = v.getUint32(4, true)
    const n = v.getUint16(ifd, true)
    const tags: Record<number, number> = {}
    for (let i = 0; i < n; i++) {
      const o = ifd + 2 + i * 12
      const tag = v.getUint16(o, true)
      const type = v.getUint16(o + 2, true)
      tags[tag] = type === 3 ? v.getUint16(o + 8, true) : v.getUint32(o + 8, true)
    }
    expect(tags[256]).toBe(3)
    expect(tags[257]).toBe(2)
    expect(tags[277]).toBe(4)
    expect(tags[259]).toBe(1)
    expect(tags[338]).toBe(2)
    expect(tags[279]).toBe(3 * 2 * 4)
    const sorted = Object.keys(tags).map(Number)
    expect(sorted).toEqual([...sorted].sort((a, b) => a - b))
    expect([...out.subarray(8, 12)]).toEqual([1, 2, 3, 4])
    // The IFD's next-IFD pointer is 0 and the extra data lies inside the file.
    expect(v.getUint32(ifd + 2 + n * 12, true)).toBe(0)
    expect(tags[258]).toBeLessThan(out.length)
  })
})

describe('ICO and PDF', () => {
  it('wraps a PNG in an ICO directory', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
    const out = encodeIco(png, 256, 128)
    const v = new DataView(out.buffer)
    expect(v.getUint16(4, true)).toBe(1)
    expect(out[6]).toBe(0)
    expect(out[7]).toBe(128)
    expect(v.getUint32(14, true)).toBe(png.length)
    expect(v.getUint32(18, true)).toBe(22)
    expect([...out.subarray(22)]).toEqual([...png])
  })
  it('writes a PDF whose xref offsets point at the objects', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0xff, 0xd9])
    const out = encodePdfJpeg(jpeg, 10, 20)
    const text = new TextDecoder('latin1').decode(out)
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text).toContain('/MediaBox [0 0 10 20]')
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
    const startxref = Number(/startxref\n(\d+)/.exec(text)![1])
    expect(text.slice(startxref, startxref + 4)).toBe('xref')
    const offsets = [...text.matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]))
    expect(offsets).toHaveLength(5)
    offsets.forEach((off, i) => expect(text.slice(off, off + 8)).toMatch(new RegExp(`^${i + 1} 0 obj`)))
  })
})

/** Offset of the Graphic Control Extension (0x21 0xF9), or -1. */
function findGce(out: Uint8Array): number {
  for (let i = 0; i < out.length - 1; i++) if (out[i] === 0x21 && out[i + 1] === 0xf9) return i
  return -1
}

describe('GIF', () => {
  it('encodes a frame with the image size and transparency', () => {
    const px = pixels(4, 3, (x) => (x < 2 ? [255, 0, 0, 255] : [0, 0, 0, 0]))
    const out = encodeGif(px)
    expect(String.fromCharCode(...out.subarray(0, 6))).toBe('GIF89a')
    const v = new DataView(out.buffer, out.byteOffset)
    expect(v.getUint16(6, true)).toBe(4)
    expect(v.getUint16(8, true)).toBe(3)
    const gce = findGce(out)
    expect(gce).toBeGreaterThan(0)
    expect(out[gce + 3] & 1).toBe(1)
    expect(out[out.length - 1]).toBe(0x3b)
  })
  it('encodes an opaque image without the transparency flag', () => {
    const px = pixels(2, 2, (x, y) => [x * 100, y * 100, 50, 255])
    const out = encodeGif(px)
    const gce = findGce(out)
    expect(gce > 0 ? out[gce + 3] & 1 : 0).toBe(0)
  })
})
