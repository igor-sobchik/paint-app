// The colours of a screen strip, from a BMP screen copy: is a window there drawn or an empty frame?

export interface StripStats {
  colours: number
  /** The most common colour, 0xRRGGBB, and its share of the samples. */
  top: number
  share: number
}

/** Colours in a rectangle of a 24/32-bit BMP, sampled every few pixels. */
export function bmpStats(buf: Buffer, r: { x: number; y: number; width: number; height: number }, step = 6): StripStats {
  const off = buf.readUInt32LE(10)
  const width = buf.readInt32LE(18)
  const hRaw = buf.readInt32LE(22)
  const bpp = buf.readUInt16LE(28) / 8
  const height = Math.abs(hRaw)
  const stride = Math.ceil((width * bpp) / 4) * 4
  const counts = new Map<number, number>()
  let total = 0
  for (let y = Math.max(0, r.y); y < Math.min(height, r.y + r.height); y += step) {
    const row = hRaw > 0 ? height - 1 - y : y
    for (let x = Math.max(0, r.x); x < Math.min(width, r.x + r.width); x += step) {
      const i = off + row * stride + x * bpp
      const c = (buf[i + 2] << 16) | (buf[i + 1] << 8) | buf[i]
      counts.set(c, (counts.get(c) ?? 0) + 1)
      total++
    }
  }
  let top = 0
  let most = 0
  for (const [c, n] of counts) if (n > most) [top, most] = [c, n]
  return { colours: counts.size, top, share: total ? most / total : 0 }
}

/** Empty: a handful of colours, nearly all of it the window's background colour `bg`. */
export function isEmptyStrip(s: StripStats, bg: number): boolean {
  const near = (a: number, b: number) => Math.abs(((a >> 16) & 255) - ((b >> 16) & 255)) <= 3 && Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) <= 3 && Math.abs((a & 255) - (b & 255)) <= 3
  return s.colours <= 4 && s.share >= 0.9 && near(s.top, bg)
}
