// Encoders for the formats the browser cannot write itself: BMP, TIFF, ICO, PDF, GIF (via gifenc)
// and SVG (the objects as vector graphics). Pure functions over pixels, testable without a DOM.

import { GIFEncoder, quantize, applyPalette } from 'gifenc'
import { fontString, LINE_HEIGHT } from './render'
import { shapePolygon } from './shapes'
import type { Asset, PaintDoc, PaintObject, TextObject } from './types'

export interface Pixels {
  width: number
  height: number
  /** RGBA, row-major, top-down. */
  data: Uint8ClampedArray | Uint8Array
}

function writeU16(v: DataView, o: number, x: number) {
  v.setUint16(o, x, true)
}
function writeU32(v: DataView, o: number, x: number) {
  v.setUint32(o, x, true)
}

/** 32-bit BMP (BITMAPV4HEADER with alpha, bottom-up). */
export function encodeBmp(px: Pixels): Uint8Array {
  const { width, height, data } = px
  const rowBytes = width * 4
  const headerSize = 14 + 108
  const size = headerSize + rowBytes * height
  const buf = new ArrayBuffer(size)
  const v = new DataView(buf)
  const out = new Uint8Array(buf)
  out[0] = 0x42
  out[1] = 0x4d
  writeU32(v, 2, size)
  writeU32(v, 10, headerSize)
  writeU32(v, 14, 108) // BITMAPV4HEADER
  v.setInt32(18, width, true)
  v.setInt32(22, height, true)
  writeU16(v, 26, 1)
  writeU16(v, 28, 32)
  writeU32(v, 30, 3) // BI_BITFIELDS
  writeU32(v, 34, rowBytes * height)
  writeU32(v, 38, 2835)
  writeU32(v, 42, 2835)
  writeU32(v, 54, 0x00ff0000) // R
  writeU32(v, 58, 0x0000ff00) // G
  writeU32(v, 62, 0x000000ff) // B
  writeU32(v, 66, 0xff000000) // A
  writeU32(v, 70, 0x73524742) // sRGB
  let o = headerSize
  for (let y = height - 1; y >= 0; y--) {
    const row = y * width * 4
    for (let x = 0; x < width; x++) {
      const i = row + x * 4
      out[o++] = data[i + 2]
      out[o++] = data[i + 1]
      out[o++] = data[i]
      out[o++] = data[i + 3]
    }
  }
  return out
}

/** Uncompressed little-endian TIFF, RGBA with an associated alpha sample. */
export function encodeTiff(px: Pixels): Uint8Array {
  const { width, height, data } = px
  const pixelBytes = width * height * 4
  const entries = 12
  const ifdOffset = 8 + pixelBytes
  const ifdSize = 2 + entries * 12 + 4
  const extraOffset = ifdOffset + ifdSize
  // Extra data: BitsPerSample (4 shorts), XResolution / YResolution rationals.
  const buf = new ArrayBuffer(extraOffset + 8 + 8 + 8)
  const v = new DataView(buf)
  const out = new Uint8Array(buf)
  out[0] = 0x49
  out[1] = 0x49
  writeU16(v, 2, 42)
  writeU32(v, 4, ifdOffset)
  out.set(data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength), 8)
  let o = ifdOffset
  writeU16(v, o, entries)
  o += 2
  const entry = (tag: number, type: number, count: number, value: number) => {
    writeU16(v, o, tag)
    writeU16(v, o + 2, type)
    writeU32(v, o + 4, count)
    if (type === 3 && count === 1) writeU16(v, o + 8, value)
    else writeU32(v, o + 8, value)
    o += 12
  }
  const bpsOffset = extraOffset
  const xresOffset = extraOffset + 8
  const yresOffset = extraOffset + 16
  entry(256, 4, 1, width) // ImageWidth
  entry(257, 4, 1, height) // ImageLength
  entry(258, 3, 4, bpsOffset) // BitsPerSample
  entry(259, 3, 1, 1) // Compression: none
  entry(262, 3, 1, 2) // Photometric: RGB
  entry(273, 4, 1, 8) // StripOffsets
  entry(277, 3, 1, 4) // SamplesPerPixel
  entry(278, 4, 1, height) // RowsPerStrip
  entry(279, 4, 1, pixelBytes) // StripByteCounts
  entry(282, 5, 1, xresOffset) // XResolution
  entry(283, 5, 1, yresOffset) // YResolution
  entry(338, 3, 1, 2) // ExtraSamples: unassociated alpha
  writeU32(v, o, 0)
  for (let i = 0; i < 4; i++) writeU16(v, bpsOffset + i * 2, 8)
  writeU32(v, xresOffset, 72)
  writeU32(v, xresOffset + 4, 1)
  writeU32(v, yresOffset, 72)
  writeU32(v, yresOffset + 4, 1)
  return out
}

/** An ICO with one PNG-compressed entry (the image must be at most 256×256). */
export function encodeIco(png: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(6 + 16 + png.length)
  const v = new DataView(out.buffer)
  writeU16(v, 2, 1)
  writeU16(v, 4, 1)
  out[6] = width >= 256 ? 0 : width
  out[7] = height >= 256 ? 0 : height
  writeU16(v, 10, 1)
  writeU16(v, 12, 32)
  writeU32(v, 14, png.length)
  writeU32(v, 18, 22)
  out.set(png, 22)
  return out
}

/** A one-page PDF with the image (JPEG data, DCTDecode) fitted to the page at 72 dpi. */
export function encodePdfJpeg(jpeg: Uint8Array, width: number, height: number): Uint8Array {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (s: string | Uint8Array) => {
    const b = typeof s === 'string' ? enc.encode(s) : s
    parts.push(b)
    length += b.length
  }
  const obj = (n: number, body: string, stream?: Uint8Array) => {
    offsets[n] = length
    push(`${n} 0 obj\n${body}\n`)
    if (stream) {
      push('stream\n')
      push(stream)
      push('\nendstream\n')
    }
    push('endobj\n')
  }
  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`)
  obj(4, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg)
  const content = enc.encode(`q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`)
  obj(5, `<< /Length ${content.length} >>`, content)
  const xref = length
  push(`xref\n0 6\n0000000000 65535 f \n`)
  for (let i = 1; i <= 5; i++) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`)
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(length)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

/** A GIF (one frame) with a 256-colour palette; fully transparent pixels stay transparent. */
export function encodeGif(px: Pixels): Uint8Array {
  const data = px.data instanceof Uint8ClampedArray ? px.data : new Uint8ClampedArray(px.data.buffer, px.data.byteOffset, px.data.byteLength)
  const hasAlpha = (() => {
    for (let i = 3; i < data.length; i += 4) if (data[i] < 128) return true
    return false
  })()
  const format = hasAlpha ? 'rgba4444' : 'rgb565'
  const palette = quantize(data, 256, { format, oneBitAlpha: true })
  const index = applyPalette(data, palette, format)
  const gif = GIFEncoder()
  let transparentIndex = -1
  if (hasAlpha) {
    // gifenc keeps a transparent colour in rgba4444 mode when one is present; find its index.
    for (let i = 0; i < palette.length; i++) {
      const p = palette[i]
      if (p.length > 3 && p[3] === 0) {
        transparentIndex = i
        break
      }
    }
    // Force every pixel with alpha < 128 onto that index.
    if (transparentIndex >= 0) for (let i = 0; i < index.length; i++) if (data[i * 4 + 3] < 128) index[i] = transparentIndex
  }
  gif.writeFrame(index, px.width, px.height, { palette, transparent: transparentIndex >= 0, transparentIndex: Math.max(0, transparentIndex) })
  gif.finish()
  return gif.bytes()
}

// ---------------------------------------------------------------------------------------------
// SVG
// ---------------------------------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const n = (x: number) => (Math.round(x * 100) / 100).toString()

function dashAttr(dash: string, w: number): string {
  if (dash === 'dashed') return ` stroke-dasharray="${n(Math.max(4, w * 3))} ${n(Math.max(3, w * 2))}"`
  if (dash === 'dotted') return ` stroke-dasharray="${n(Math.max(1, w * 0.01))} ${n(Math.max(3, w * 2))}"`
  return ''
}

function transformAttr(o: PaintObject, cx: number, cy: number): string {
  if (!o.rotation && !o.flipX && !o.flipY) return ''
  const parts = [`translate(${n(cx)} ${n(cy)})`]
  if (o.rotation) parts.push(`rotate(${n((o.rotation * 180) / Math.PI)})`)
  if (o.flipX || o.flipY) parts.push(`scale(${o.flipX ? -1 : 1} ${o.flipY ? -1 : 1})`)
  parts.push(`translate(${n(-cx)} ${n(-cy)})`)
  return ` transform="${parts.join(' ')}"`
}

function textSvg(t: TextObject): string {
  const lines = t.text.split('\n')
  const lh = Math.round(t.fontSize * LINE_HEIGHT)
  const anchor = t.align === 'left' ? 'start' : t.align === 'right' ? 'end' : 'middle'
  const x = t.align === 'left' ? t.x + 2 : t.align === 'right' ? t.x + t.w - 2 : t.x + t.w / 2
  const deco = [t.underline ? 'underline' : '', t.strike ? 'line-through' : ''].filter(Boolean).join(' ')
  const bg = t.background ? `<rect x="${n(t.x)}" y="${n(t.y)}" width="${n(t.w)}" height="${n(t.h)}" fill="${t.background}"/>` : ''
  const spans = lines
    .map((line, i) => `<tspan x="${n(x)}" y="${n(t.y + i * lh + (lh - t.fontSize) / 2)}">${esc(line) || ' '}</tspan>`)
    .join('')
  return `${bg}<text font-family="${esc(t.fontFamily)}, Segoe UI, sans-serif" font-size="${n(t.fontSize)}"${t.bold ? ' font-weight="bold"' : ''}${t.italic ? ' font-style="italic"' : ''}${deco ? ` text-decoration="${deco}"` : ''} fill="${t.color}" text-anchor="${anchor}" dominant-baseline="text-before-edge">${spans}</text>`
}

/** The document as SVG; image assets are embedded as PNG data URLs (resolved by the caller). */
export function encodeSvg(doc: PaintDoc, assets: Map<string, Asset>, dataUrls: Map<string, string>): string {
  const parts: string[] = []
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}">`)
  if (doc.background) parts.push(`<rect width="100%" height="100%" fill="${doc.background}"/>`)
  const defsIndex = parts.length
  parts.push('')
  const markers = new Map<string, string>()
  for (const o of doc.objects) {
    if (o.hidden) continue
    const op = o.opacity < 1 ? ` opacity="${n(o.opacity)}"` : ''
    const b = boundsOf(o)
    const tr = transformAttr(o, b.cx, b.cy)
    const open = tr || op ? `<g${tr}${op}>` : ''
    const close = open ? '</g>' : ''
    switch (o.type) {
      case 'stroke': {
        const d = o.points.map((p, i) => `${i ? 'L' : 'M'}${n(p.x)} ${n(p.y)}`).join(' ') + (o.closed ? ' Z' : '')
        const blend = o.brush === 'marker' ? ' style="mix-blend-mode:multiply"' : ''
        parts.push(`${open}<path d="${d}" fill="${o.closed && o.fill ? o.fill : 'none'}" stroke="${o.stroke}" stroke-width="${n(o.strokeWidth)}" stroke-linecap="${o.brush === 'marker' ? 'square' : 'round'}" stroke-linejoin="round"${dashAttr(o.dash, o.strokeWidth)}${blend}/>${close}`)
        break
      }
      case 'line': {
        const d = o.bend ? `M${n(o.x1)} ${n(o.y1)} Q${n(o.bend.x)} ${n(o.bend.y)} ${n(o.x2)} ${n(o.y2)}` : `M${n(o.x1)} ${n(o.y1)} L${n(o.x2)} ${n(o.y2)}`
        const ms = o.headStart !== 'none' ? ` marker-start="url(#${markerId(markers, o.headStart, 'start', o.stroke)})"` : ''
        const me = o.headEnd !== 'none' ? ` marker-end="url(#${markerId(markers, o.headEnd, 'end', o.stroke)})"` : ''
        parts.push(`${open}<path d="${d}" fill="none" stroke="${o.stroke}" stroke-width="${n(o.strokeWidth)}" stroke-linecap="round"${dashAttr(o.dash, o.strokeWidth)}${ms}${me}/>${close}`)
        break
      }
      case 'shape': {
        const fill = o.fill ?? 'none'
        const stroke = o.stroke ? ` stroke="${o.stroke}" stroke-width="${n(o.strokeWidth)}" stroke-linejoin="round"${dashAttr(o.dash, o.strokeWidth)}` : ''
        if (o.kind === 'ellipse') parts.push(`${open}<ellipse cx="${n(o.x + o.w / 2)}" cy="${n(o.y + o.h / 2)}" rx="${n(o.w / 2)}" ry="${n(o.h / 2)}" fill="${fill}"${stroke}/>${close}`)
        else if (o.kind === 'roundRect') parts.push(`${open}<rect x="${n(o.x)}" y="${n(o.y)}" width="${n(o.w)}" height="${n(o.h)}" rx="${n(Math.min(o.radius, o.w / 2, o.h / 2))}" fill="${fill}"${stroke}/>${close}`)
        else {
          const pts = shapePolygon(o.kind, o.w, o.h, o.radius).map((p) => `${n(p.x + o.x)},${n(p.y + o.y)}`).join(' ')
          parts.push(`${open}<polygon points="${pts}" fill="${fill}"${stroke}/>${close}`)
        }
        break
      }
      case 'text':
        parts.push(`${open}${textSvg(o)}${close}`)
        break
      case 'image': {
        const url = dataUrls.get(o.assetId)
        if (!url) break
        const render = o.pixelated ? ' style="image-rendering:pixelated"' : ''
        parts.push(`${open}<image x="${n(o.x)}" y="${n(o.y)}" width="${n(o.w)}" height="${n(o.h)}" preserveAspectRatio="none" xlink:href="${url}"${render}/>${close}`)
        break
      }
    }
  }
  parts.push('</svg>')
  void assets
  return parts.join('\n')
}

function boundsOf(o: PaintObject): { cx: number; cy: number } {
  if (o.type === 'stroke') {
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity
    for (const p of o.points) {
      x0 = Math.min(x0, p.x)
      y0 = Math.min(y0, p.y)
      x1 = Math.max(x1, p.x)
      y1 = Math.max(y1, p.y)
    }
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }
  }
  if (o.type === 'line') {
    const xs = [o.x1, o.x2]
    const ys = [o.y1, o.y2]
    if (o.bend) {
      xs.push(0.25 * o.x1 + 0.5 * o.bend.x + 0.25 * o.x2)
      ys.push(0.25 * o.y1 + 0.5 * o.bend.y + 0.25 * o.y2)
    }
    return { cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2 }
  }
  return { cx: o.x + o.w / 2, cy: o.y + o.h / 2 }
}

const HEAD_BODIES: Record<string, (c: string) => string> = {
  arrow: (c) => `<path d="M0 0 L10 5 L0 10" fill="none" stroke="${c}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`,
  triangle: (c) => `<path d="M0 0.5 L10 5 L0 9.5 Z" fill="${c}"/>`,
  diamond: (c) => `<path d="M0 5 L5 1 L10 5 L5 9 Z" fill="${c}"/>`,
  circle: (c) => `<circle cx="5" cy="5" r="4.5" fill="${c}"/>`,
  bar: (c) => `<path d="M9 0 L9 10" stroke="${c}" stroke-width="1.6"/>`
}

/** A marker definition per head kind, end and colour; returns its id. */
function markerId(markers: Map<string, string>, kind: string, end: 'start' | 'end', color: string): string {
  const id = `head-${kind}-${end}-${color.replace(/[^a-zA-Z0-9]/g, '')}`
  if (!markers.has(id)) {
    const refX = kind === 'arrow' || kind === 'triangle' || kind === 'diamond' ? 9 : 5
    const body = HEAD_BODIES[kind]?.(color) ?? ''
    markers.set(id, `<marker id="${id}" viewBox="0 0 10 10" refX="${refX}" refY="5" markerWidth="3.2" markerHeight="3.2" orient="${end === 'start' ? 'auto-start-reverse' : 'auto'}" markerUnits="strokeWidth">${body}</marker>`)
  }
  return id
}

export { fontString }
