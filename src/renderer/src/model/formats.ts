// File formats: what can be opened, what can be saved, and how each is encoded.

import { assetToDataUrl, canvasToBytes, flattenOnto, imageDataOf, scaleCanvas } from './assets'
import { encodeBmp, encodeGif, encodeIco, encodePdfJpeg, encodeSvg, encodeTiff } from './encoders'
import { renderDoc } from './render'
import { serializeProject } from './serialize'
import type { Asset, PaintDoc } from './types'

export interface SaveFormat {
  ext: string
  label: string
  mime: string
  /** Lossy formats ask for a quality. */
  quality?: boolean
  /** Formats without alpha are flattened on this colour (white) when the canvas is transparent. */
  alpha: boolean
  /** Keeps the objects editable. */
  project?: boolean
}

export const SAVE_FORMATS: SaveFormat[] = [
  { ext: 'png', label: 'PNG image', mime: 'image/png', alpha: true },
  { ext: 'jpg', label: 'JPEG image', mime: 'image/jpeg', quality: true, alpha: false },
  { ext: 'webp', label: 'WebP image', mime: 'image/webp', quality: true, alpha: true },
  { ext: 'gif', label: 'GIF image', mime: 'image/gif', alpha: true },
  { ext: 'bmp', label: 'Bitmap (BMP)', mime: 'image/bmp', alpha: true },
  { ext: 'tif', label: 'TIFF image', mime: 'image/tiff', alpha: true },
  { ext: 'ico', label: 'Icon (ICO, up to 256 px)', mime: 'image/x-icon', alpha: true },
  { ext: 'svg', label: 'SVG vector graphic', mime: 'image/svg+xml', alpha: true },
  { ext: 'pdf', label: 'PDF document', mime: 'application/pdf', quality: true, alpha: false },
  { ext: 'paint', label: 'PaintApp project (editable)', mime: 'application/json', alpha: true, project: true }
]

export const OPEN_EXTENSIONS = ['png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'bmp', 'ico', 'svg', 'avif', 'paint']

export const OPEN_FILTERS = [
  { name: 'All supported files', extensions: OPEN_EXTENSIONS },
  { name: 'Images', extensions: OPEN_EXTENSIONS.filter((e) => e !== 'paint') },
  { name: 'PaintApp project', extensions: ['paint'] },
  { name: 'All files', extensions: ['*'] }
]

export const IMAGE_FILTERS = [{ name: 'Images', extensions: OPEN_EXTENSIONS.filter((e) => e !== 'paint') }, { name: 'All files', extensions: ['*'] }]

export function saveFilters(): { name: string; extensions: string[] }[] {
  return SAVE_FORMATS.map((f) => ({ name: f.label, extensions: f.ext === 'jpg' ? ['jpg', 'jpeg'] : f.ext === 'tif' ? ['tif', 'tiff'] : [f.ext] }))
}

export function formatForPath(path: string): SaveFormat | null {
  const ext = path.replace(/^.*\./, '').toLowerCase()
  const norm = ext === 'jpeg' ? 'jpg' : ext === 'tiff' ? 'tif' : ext
  return SAVE_FORMATS.find((f) => f.ext === norm) ?? null
}

export interface EncodeOptions {
  /** 0..1 for lossy formats. */
  quality?: number
  /** Render scale (1 = canvas pixels). */
  scale?: number
  /** Colour the picture is flattened on for formats without alpha (and when asked). */
  flatten?: string | null
}

/** Encodes the document in the format; pure except for canvas work. */
export async function encodeDoc(doc: PaintDoc, assets: Map<string, Asset>, format: SaveFormat, opts: EncodeOptions = {}): Promise<Uint8Array> {
  if (format.project) return new TextEncoder().encode(await serializeProject(doc, assets))
  if (format.ext === 'svg') {
    const urls = new Map<string, string>()
    for (const o of doc.objects) if (o.type === 'image' && !urls.has(o.assetId)) urls.set(o.assetId, await assetToDataUrl(assets.get(o.assetId)!))
    return new TextEncoder().encode(encodeSvg(doc, assets, urls))
  }
  const scale = opts.scale ?? 1
  let canvas = renderDoc(doc, assets, { scale, background: true })
  const needsFlatten = !format.alpha || opts.flatten
  if (needsFlatten && (!doc.background || opts.flatten)) canvas = flattenOnto(canvas, opts.flatten ?? '#ffffff')
  const quality = opts.quality ?? 0.92
  switch (format.ext) {
    case 'png':
    case 'webp':
      return canvasToBytes(canvas, format.mime, format.quality ? quality : undefined)
    case 'jpg':
      return canvasToBytes(canvas, 'image/jpeg', quality)
    case 'gif':
      return encodeGif(imageDataOf(canvas))
    case 'bmp':
      return encodeBmp(imageDataOf(canvas))
    case 'tif':
      return encodeTiff(imageDataOf(canvas))
    case 'ico': {
      const max = Math.max(canvas.width, canvas.height)
      if (max > 256) {
        const k = 256 / max
        canvas = scaleCanvas(canvas, Math.max(1, Math.round(canvas.width * k)), Math.max(1, Math.round(canvas.height * k)))
      }
      return encodeIco(await canvasToBytes(canvas, 'image/png'), canvas.width, canvas.height)
    }
    case 'pdf': {
      const jpeg = await canvasToBytes(canvas, 'image/jpeg', quality)
      return encodePdfJpeg(jpeg, canvas.width, canvas.height)
    }
  }
  throw new Error(`Unsupported format: ${format.ext}`)
}
