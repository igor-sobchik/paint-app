// Bitmaps in and out: decoding files / clipboard data into assets, encoding canvases.

import { ctxOf, makeCanvas } from './render'
import { makeAsset, type AnyCanvas } from './raster'
import type { Asset } from './types'

/** Decodes image bytes (PNG, JPEG, GIF, WebP, BMP, ICO, SVG, AVIF…) into an asset. */
export async function assetFromBytes(bytes: Uint8Array, mime?: string): Promise<Asset> {
  const type = mime ?? sniffMime(bytes) ?? 'application/octet-stream'
  const blob = new Blob([bytes as BlobPart], { type })
  if (type === 'image/svg+xml') return assetFromImageElement(URL.createObjectURL(blob), true)
  try {
    const bmp = await createImageBitmap(blob)
    const c = makeCanvas(bmp.width, bmp.height)
    ctxOf(c).drawImage(bmp, 0, 0)
    bmp.close()
    return makeAsset(c)
  } catch {
    // Fall back to an <img> (some encodings createImageBitmap refuses).
    return assetFromImageElement(URL.createObjectURL(blob), false)
  }
}

async function assetFromImageElement(url: string, svg: boolean): Promise<Asset> {
  try {
    const img = new Image()
    img.decoding = 'async'
    await new Promise<void>((res, rej) => {
      img.onload = () => res()
      img.onerror = () => rej(new Error('The image could not be decoded.'))
      img.src = url
    })
    let w = img.naturalWidth
    let h = img.naturalHeight
    if (svg && (!w || !h)) {
      w = w || 512
      h = h || 512
    }
    // SVGs render crisp at 2× of their nominal size on high-DPI screens; keep nominal size here.
    const c = makeCanvas(w, h)
    ctxOf(c).drawImage(img, 0, 0, w, h)
    return makeAsset(c)
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function assetFromDataUrl(dataUrl: string): Promise<Asset> {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl)
  if (!m) throw new Error('Not a data URL')
  const mime = m[1] || 'image/png'
  const bytes = m[2] ? base64ToBytes(m[3]) : new TextEncoder().encode(decodeURIComponent(m[3]))
  return assetFromBytes(bytes, mime)
}

export function sniffMime(b: Uint8Array): string | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp'
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp'
  if (b.length >= 4 && b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon'
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'image/avif'
  if (b.length >= 4 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a))) return 'image/tiff'
  const head = new TextDecoder().decode(b.subarray(0, Math.min(512, b.length))).trimStart()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml'
  if (head.startsWith('{')) return 'application/json'
  return null
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function bytesToBase64(bytes: Uint8Array): string {
  let s = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)))
  return btoa(s)
}

/** A canvas as encoded bytes (PNG by default; JPEG / WebP with a quality). */
export async function canvasToBytes(canvas: AnyCanvas, mime = 'image/png', quality?: number): Promise<Uint8Array> {
  const blob = await canvasToBlob(canvas, mime, quality)
  return new Uint8Array(await blob.arrayBuffer())
}

export function canvasToBlob(canvas: AnyCanvas, mime = 'image/png', quality?: number): Promise<Blob> {
  if (canvas instanceof OffscreenCanvas) return canvas.convertToBlob({ type: mime, quality })
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Encoding failed'))), mime, quality))
}

export async function assetToDataUrl(asset: Asset): Promise<string> {
  const bytes = await canvasToBytes(asset.canvas)
  return 'data:image/png;base64,' + bytesToBase64(bytes)
}

/** A copy of the asset's pixels. */
export function imageDataOf(canvas: AnyCanvas): ImageData {
  return ctxOf(canvas, true).getImageData(0, 0, canvas.width, canvas.height)
}

/** Flattens transparency onto a colour (JPEG, BMP without alpha…). */
export function flattenOnto(canvas: AnyCanvas, color: string): AnyCanvas {
  const c = makeCanvas(canvas.width, canvas.height)
  const ctx = ctxOf(c)
  ctx.fillStyle = color
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(canvas as CanvasImageSource, 0, 0)
  return c
}

/** Scales a canvas to a new size (smooth, or nearest-neighbour). */
export function scaleCanvas(canvas: AnyCanvas, w: number, h: number, pixelated = false): AnyCanvas {
  const c = makeCanvas(w, h)
  const ctx = ctxOf(c)
  ctx.imageSmoothingEnabled = !pixelated
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(canvas as CanvasImageSource, 0, 0, w, h)
  return c
}
