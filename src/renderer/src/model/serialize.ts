// The project format (.paint): the document as JSON with every bitmap asset embedded as a PNG data
// URL. Everything stays editable across save / load.

import { assetFromDataUrl, assetToDataUrl } from './assets'
import type { Asset, PaintDoc, PaintObject } from './types'

export const PROJECT_EXT = 'paint'
export const PROJECT_VERSION = 1

interface ProjectFile {
  app: 'PaintApp'
  version: number
  doc: PaintDoc
  assets: Record<string, string>
}

/** Asset ids the document's objects refer to. */
export function usedAssetIds(doc: PaintDoc): Set<string> {
  const ids = new Set<string>()
  for (const o of doc.objects) if (o.type === 'image') ids.add(o.assetId)
  return ids
}

export async function serializeProject(doc: PaintDoc, assets: Map<string, Asset>): Promise<string> {
  const used = usedAssetIds(doc)
  const out: Record<string, string> = {}
  for (const id of used) {
    const a = assets.get(id)
    if (a) out[id] = await assetToDataUrl(a)
  }
  const file: ProjectFile = { app: 'PaintApp', version: PROJECT_VERSION, doc, assets: out }
  return JSON.stringify(file)
}

export async function parseProject(text: string): Promise<{ doc: PaintDoc; assets: Asset[] }> {
  const file = JSON.parse(text) as Partial<ProjectFile>
  if (file.app !== 'PaintApp' || !file.doc || typeof file.doc !== 'object') throw new Error('Not a PaintApp project file.')
  const doc = normalizeDoc(file.doc)
  const assets: Asset[] = []
  for (const [id, url] of Object.entries(file.assets ?? {})) {
    const a = await assetFromDataUrl(url)
    assets.push({ ...a, id })
  }
  return { doc, assets }
}

/** Fills defaults for fields older files may lack and drops anything unknown. */
export function normalizeDoc(d: Partial<PaintDoc>): PaintDoc {
  const width = Math.max(1, Math.round(Number(d.width) || 1280))
  const height = Math.max(1, Math.round(Number(d.height) || 720))
  const background = d.background === null ? null : typeof d.background === 'string' ? d.background : '#ffffff'
  const objects = Array.isArray(d.objects) ? d.objects.map(normalizeObject).filter((o): o is PaintObject => !!o) : []
  return { width, height, background, objects }
}

export function normalizeObject(o: PaintObject): PaintObject | null {
  if (!o || typeof o !== 'object' || !o.id || !o.type) return null
  const base = { rotation: Number(o.rotation) || 0, flipX: !!o.flipX, flipY: !!o.flipY, opacity: typeof o.opacity === 'number' ? o.opacity : 1 }
  switch (o.type) {
    case 'stroke':
      return { ...o, ...base, points: Array.isArray(o.points) ? o.points : [], dash: o.dash ?? 'solid', brush: o.brush ?? 'pen', smooth: o.smooth ?? true, closed: !!o.closed, fill: o.fill ?? null }
    case 'line':
      return { ...o, ...base, bend: o.bend ?? null, dash: o.dash ?? 'solid', headStart: o.headStart ?? 'none', headEnd: o.headEnd ?? 'none' }
    case 'shape':
      return { ...o, ...base, dash: o.dash ?? 'solid', radius: o.radius ?? 0, stroke: o.stroke ?? null, fill: o.fill ?? null }
    case 'text':
      return { ...o, ...base, text: String(o.text ?? ''), align: o.align ?? 'left', background: o.background ?? null, bold: !!o.bold, italic: !!o.italic, underline: !!o.underline, strike: !!o.strike }
    case 'image':
      return { ...o, ...base }
    default:
      return null
  }
}
