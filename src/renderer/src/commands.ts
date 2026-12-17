// Commands: everything the menus, toolbar, shortcuts and command palette can do. Each works on
// the active tab through the store and the editor controller.

import { assetFromBytes, canvasToBytes } from './model/assets'
import { encodeDoc, formatForPath, IMAGE_FILTERS, OPEN_FILTERS, SAVE_FORMATS, saveFilters, type SaveFormat } from './model/formats'
import { flipObjectAbout, localBounds, rectsIntersect, rectUnion, rotateObjectAbout, scaleObjectLocal, translateObject, worldAABB } from './model/geometry'
import { imageObject, makeAsset, parseColor, regionPixelRect, regionToCanvas } from './model/raster'
import { contentBounds } from './model/trim'
import { ctxOf, drawDoc, rasterizeObject, renderDoc, withMeasuredSize } from './model/render'
import { parseProject, PROJECT_EXT } from './model/serialize'
import { emptyDoc, newId, type Asset, type PaintDoc, type PaintObject, type Point, type Rect } from './model/types'
import { saveSessionNow } from './session'
import { flipObjects, isDirty, replaceObjects, rotateObjects, scaleObjects, selectionBounds, useEditor, type DocTab, type ToolId } from './store/editor'
import { editor } from './tools/controller'

const st = () => useEditor.getState()
const api = () => window.api

// ---------------------------------------------------------------------------------------------
// Documents and files
// ---------------------------------------------------------------------------------------------

export function newDocument(width: number, height: number, background: string | null): string {
  const id = st().addTab(emptyDoc(width, height, background))
  requestAnimationFrame(() => editor.fit())
  return id
}

/** Opens image or project bytes as a new tab. */
export async function openBytes(bytes: Uint8Array, name: string, path: string | null): Promise<string | null> {
  const s = st()
  const ext = name.replace(/^.*\./, '').toLowerCase()
  try {
    if (ext === PROJECT_EXT || (bytes[0] === 0x7b && looksLikeProject(bytes))) {
      const { doc, assets } = await parseProject(new TextDecoder().decode(bytes))
      const id = s.addTab(doc, { title: name, path, format: PROJECT_EXT, assets })
      requestAnimationFrame(() => editor.fit())
      return id
    }
    const asset = await assetFromBytes(bytes)
    const doc: PaintDoc = { width: asset.width, height: asset.height, background: '#ffffff', objects: [imageObject(asset, 0, 0, { name: 'Background image' })] }
    const id = s.addTab(doc, { title: name, path, format: path ? ext : null, assets: [asset] })
    requestAnimationFrame(() => editor.fit())
    return id
  } catch (e) {
    s.toast(`Could not open ${name}: ${(e as Error).message}`, 'error')
    return null
  }
}

function looksLikeProject(bytes: Uint8Array): boolean {
  const head = new TextDecoder().decode(bytes.subarray(0, 200))
  return head.includes('"app"') && head.includes('PaintApp')
}

export async function openFiles(): Promise<void> {
  const files = await api().openFiles(OPEN_FILTERS)
  if (!files) return
  for (const f of files) await openBytes(f.bytes, f.name, f.path)
}

export async function openPaths(paths: string[]): Promise<void> {
  for (const p of paths) {
    try {
      const f = await api().readFile(p)
      await openBytes(f.bytes, f.name, f.path)
    } catch (e) {
      st().toast(`Could not read ${p}: ${(e as Error).message}`, 'error')
    }
  }
}

/** Inserts an image into the current document (as an object), enlarging the canvas if needed. */
export async function insertImageBytes(bytes: Uint8Array, name = 'Image', at?: Point): Promise<void> {
  const s = st()
  let tab = s.activeTab()
  try {
    const asset = await assetFromBytes(bytes)
    if (!tab) {
      await openBytes(bytes, name, null)
      return
    }
    placeImage(asset, name, at)
  } catch (e) {
    s.toast(`Could not insert ${name}: ${(e as Error).message}`, 'error')
  }
  void tab
}

/** Adds an image object at a point (or the top-left of the view), growing the canvas like Paint does. */
export function placeImage(asset: Asset, name: string, at?: Point, label = 'Insert image'): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  const vis = editor.visibleWorld()
  const pos = at ?? { x: Math.max(0, Math.round(vis.x + 8)), y: Math.max(0, Math.round(vis.y + 8)) }
  const obj = imageObject(asset, pos.x, pos.y, { name })
  s.commit(label, (doc) => {
    const width = Math.max(doc.width, pos.x + asset.width)
    const height = Math.max(doc.height, pos.y + asset.height)
    return { ...doc, width, height, objects: [...doc.objects, obj] }
  }, { selection: [obj.id], assets: [asset] })
  s.setTool('select')
}

export async function insertImageDialog(): Promise<void> {
  const files = await api().openFiles(IMAGE_FILTERS)
  if (!files) return
  for (const f of files) await insertImageBytes(f.bytes, f.name)
}

/** Save: to the current path (if it is a format we can write), else Save as. */
export async function save(tabId?: string): Promise<boolean> {
  const s = st()
  const tab = tabId ? s.tabs.find((t) => t.id === tabId) : s.activeTab()
  if (!tab) return false
  if (tab.path) {
    const fmt = formatForPath(tab.path)
    if (fmt) return saveTo(tab, tab.path, fmt)
  }
  return saveAs(tab.id)
}

export async function saveAs(tabId?: string, forceFormat?: SaveFormat): Promise<boolean> {
  const s = st()
  const tab = tabId ? s.tabs.find((t) => t.id === tabId) : s.activeTab()
  if (!tab) return false
  const base = tab.title.replace(/\.[^.]+$/, '')
  const ext = forceFormat?.ext ?? (tab.format && SAVE_FORMATS.some((f) => f.ext === tab.format) ? tab.format : 'png')
  const filters = forceFormat ? [...saveFilters().filter((f) => f.extensions.includes(forceFormat.ext)), ...saveFilters().filter((f) => !f.extensions.includes(forceFormat.ext))] : [...saveFilters().filter((f) => f.extensions.includes(ext)), ...saveFilters().filter((f) => !f.extensions.includes(ext))]
  const path = await api().saveDialog({ suggestedName: `${base}.${ext}`, filters, defaultPath: tab.path ? tab.path.replace(/[^\\/]+$/, `${base}.${ext}`) : undefined })
  if (!path) return false
  let fmt = formatForPath(path)
  if (!fmt) {
    // No or unknown extension: use the chosen filter's format.
    fmt = forceFormat ?? SAVE_FORMATS.find((f) => f.ext === ext) ?? SAVE_FORMATS[0]
    return saveTo(tab, `${path}.${fmt.ext}`, fmt)
  }
  if (fmt.quality) {
    // Ask for the quality first.
    s.openDialog({ kind: 'saveOptions', path, ext: fmt.ext })
    return false
  }
  return saveTo(tab, path, fmt)
}

export async function saveTo(tab: DocTab, path: string, fmt: SaveFormat, opts: { quality?: number; scale?: number } = {}): Promise<boolean> {
  const s = st()
  s.setUi({ busy: `Saving ${fmt.ext.toUpperCase()}` })
  try {
    const bytes = await encodeDoc(tab.doc, tab.assets, fmt, opts)
    await api().writeFile(path, bytes)
    s.markSaved(tab.id, path, fmt.ext)
    if (!fmt.project && hasEditableObjects(tab.doc)) s.toast(`Saved ${path.replace(/^.*[\\/]/, '')}. Objects stay editable in this tab; save a .paint project to keep them editable on disk.`)
    else s.toast(`Saved ${path.replace(/^.*[\\/]/, '')}`)
    return true
  } catch (e) {
    s.toast(`Could not save: ${(e as Error).message}`, 'error')
    return false
  } finally {
    s.setUi({ busy: null })
  }
}

/**
 * Saves the active tab as a PNG in the temp folder (%TEMP%\PaintApp), then copies the full
 * path to the clipboard ('copyPath') or shows the file in Explorer ('reveal'). The tab itself
 * stays as it was: no path, no saved state.
 */
export async function saveToTemp(then: 'copyPath' | 'reveal'): Promise<string | null> {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return null
  try {
    const png = await canvasToBytes(renderDoc(tab.doc, tab.assets, { background: true }))
    const path = await api().writeTempPng(tab.title, png)
    if (then === 'copyPath') {
      await api().clipboardWriteText(path)
      s.toast(`Saved to the temp folder; path copied: ${path}`)
    } else {
      await api().showItem(path)
      s.toast(`Saved ${path.replace(/^.*[\\/]/, '')} to the temp folder`)
    }
    return path
  } catch (e) {
    s.toast(`Could not save to the temp folder: ${(e as Error).message}`, 'error')
    return null
  }
}

function hasEditableObjects(doc: PaintDoc): boolean {
  return doc.objects.some((o) => o.type !== 'image')
}

/** Closes a tab, asking about unsaved changes first. */
export function closeTab(id: string): void {
  closeTabs([id])
}

/**
 * Closes several tabs (Close others / to the right / all): the ones without changes at once, then
 * one question about all the unsaved ones together.
 */
export function closeTabs(ids: string[]): void {
  const s = st()
  const tabs = ids.map((id) => s.tabs.find((t) => t.id === id)).filter((t): t is NonNullable<typeof t> => !!t)
  const dirty = tabs.filter(isDirty)
  for (const t of tabs) if (!isDirty(t)) st().closeTab(t.id)
  if (!dirty.length) return
  st().activateTab(dirty[0].id)
  st().openDialog({ kind: 'confirmClose', tabIds: dirty.map((t) => t.id), then: 'close' })
}

export function closeAllTabs(): void {
  closeTabs(st().tabs.map((t) => t.id))
}

export function closeOtherTabs(id: string): void {
  closeTabs(st().tabs.filter((t) => t.id !== id).map((t) => t.id))
}

export function closeTabsToRight(id: string): void {
  const tabs = st().tabs
  closeTabs(tabs.slice(tabs.findIndex((t) => t.id === id) + 1).map((t) => t.id))
}

/** The window wants to close: ask about every dirty tab, or allow at once. */
/**
 * The window closes (or PaintApp quits): the open tabs are kept as the session and come back on
 * the next start, so nothing is asked.
 */
export async function requestQuit(): Promise<void> {
  try {
    await saveSessionNow()
  } catch (e) {
    console.error('the session could not be saved', e)
  } finally {
    api().closeReply(true)
  }
}

// ---------------------------------------------------------------------------------------------
// Clipboard
// ---------------------------------------------------------------------------------------------

async function selectionToPng(tab: DocTab, withBackground: boolean): Promise<Uint8Array | null> {
  const objs = st().selectedObjects()
  if (tab.region) {
    const c = regionToCanvas(tab.doc, tab.assets, tab.region, withBackground)
    return c ? canvasToBytes(c) : null
  }
  if (!objs.length) return null
  const b = rectUnion(objs.map((o) => worldAABB(o, true)))
  const rect = { x: Math.floor(b.x), y: Math.floor(b.y), w: Math.ceil(b.x + b.w) - Math.floor(b.x), h: Math.ceil(b.y + b.h) - Math.floor(b.y) }
  if (rect.w < 1 || rect.h < 1) return null
  const only = new Set(objs.map((o) => o.id))
  // Objects can lie outside the canvas: render without the canvas clip.
  const c = document.createElement('canvas')
  c.width = rect.w
  c.height = rect.h
  const ctx = c.getContext('2d')!
  ctx.translate(-rect.x, -rect.y)
  drawDoc(ctx, tab.doc, tab.assets, { background: false, only })
  return canvasToBytes(c)
}

export async function copySelection(cut = false): Promise<void> {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  const objs = s.selectedObjects()
  if (!objs.length && !tab.region) return
  const assets = objs.filter((o) => o.type === 'image').map((o) => tab.assets.get((o as { assetId: string }).assetId)).filter((a): a is Asset => !!a)
  const bounds = selectionBounds(objs) ?? (tab.region ? regionPixelRect(tab.region, tab.doc) : null) ?? { x: 0, y: 0, w: 0, h: 0 }
  s.setClipboard({ objects: objs, assets, bounds })
  try {
    const png = await selectionToPng(tab, !!tab.region)
    if (png) {
      await api().clipboardWriteImage(png)
      // Windows re-encodes the bitmap: remember what the clipboard gives back, not what we wrote.
      lastWrittenPng = (await api().clipboardReadImage().catch(() => null)) ?? png
    }
    else if (objs.length === 1 && objs[0].type === 'text') await api().clipboardWriteText((objs[0] as { text: string }).text)
  } catch {
    /* the internal clipboard still works */
  }
  if (cut && objs.length) {
    const ids = new Set(objs.map((o) => o.id))
    s.commit('Cut', (doc) => ({ ...doc, objects: doc.objects.filter((o) => !ids.has(o.id)) }), { selection: [] })
    s.setRegion(null)
  }
  s.toast(cut ? 'Cut to clipboard' : 'Copied')
}

export async function paste(): Promise<void> {
  const s = st()
  const tab = s.activeTab()
  const internal = s.clipboard
  // The system clipboard wins when it holds an image newer than ours (another app copied one).
  const png = await api().clipboardReadImage().catch(() => null)
  if (png && !(internal && (await sameAsInternal(png, internal)))) {
    const asset = await assetFromBytes(png, 'image/png')
    if (!tab) {
      const doc: PaintDoc = { width: asset.width, height: asset.height, background: '#ffffff', objects: [imageObject(asset, 0, 0, { name: 'Pasted image' })] }
      s.addTab(doc, { assets: [asset], dirty: true, label: 'Paste' })
      requestAnimationFrame(() => editor.fit())
      return
    }
    placeImage(asset, 'Pasted image', undefined, 'Paste')
    return
  }
  if (internal && tab) {
    const offset = 12
    const idMap = new Map<string, string>()
    const copies = internal.objects.map((o) => {
      const id = newId()
      idMap.set(o.id, id)
      return translateObject({ ...o, id }, offset, offset)
    })
    for (const a of internal.assets) if (!tab.assets.has(a.id)) tab.assets.set(a.id, a)
    s.commit('Paste', (doc) => ({ ...doc, objects: [...doc.objects, ...copies] }), { selection: copies.map((c) => c.id), assets: internal.assets })
    // Next paste goes a little further.
    s.setClipboard({ ...internal, objects: copies })
    s.setRegion(null)
    if (s.tool !== 'rectSelect' && s.tool !== 'lasso') s.setTool('select')
    return
  }
  const text = await api().clipboardReadText().catch(() => '')
  if (text && tab) {
    const o = s.options
    const vis = editor.visibleWorld()
    const t = withMeasuredSize({
      id: newId(),
      type: 'text' as const,
      x: Math.round(vis.x + 20),
      y: Math.round(vis.y + 20),
      w: 0,
      h: 0,
      text,
      fontFamily: o.fontFamily,
      fontSize: o.fontSize,
      bold: o.bold,
      italic: o.italic,
      underline: o.underline,
      strike: o.strike,
      align: o.align,
      color: o.stroke,
      background: null,
      rotation: 0,
      flipX: false,
      flipY: false,
      opacity: 1
    })
    s.commit('Paste text', (doc) => ({ ...doc, objects: [...doc.objects, t] }), { selection: [t.id] })
    s.setTool('select')
    return
  }
  if (!tab) s.toast('Nothing to paste', 'warn')
}

// The PNG last written by a copy here: a system-clipboard image of that size is our own, so the
// internal (editable) objects are pasted instead of the bitmap.
let lastWrittenPng: Uint8Array | null = null
async function sameAsInternal(png: Uint8Array, _internal: NonNullable<ReturnType<typeof st>['clipboard']>): Promise<boolean> {
  void _internal
  if (!lastWrittenPng || lastWrittenPng.length !== png.length) return false
  // Compare a sample of bytes (the header and a few spots) rather than the whole buffer.
  const step = Math.max(1, Math.floor(png.length / 64))
  for (let i = 0; i < png.length; i += step) if (png[i] !== lastWrittenPng[i]) return false
  return true
}

export async function newFromClipboard(): Promise<void> {
  const s = st()
  const png = await api().clipboardReadImage().catch(() => null)
  if (!png) return s.toast('The clipboard holds no image', 'warn')
  const asset = await assetFromBytes(png, 'image/png')
  const doc: PaintDoc = { width: asset.width, height: asset.height, background: '#ffffff', objects: [imageObject(asset, 0, 0, { name: 'Clipboard image' })] }
  s.addTab(doc, { assets: [asset], dirty: true, label: 'Paste' })
  requestAnimationFrame(() => editor.fit())
}

// ---------------------------------------------------------------------------------------------
// Selection commands
// ---------------------------------------------------------------------------------------------

export function deleteSelection(): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  if (!tab.selection.length) {
    if (tab.region) s.setRegion(null)
    return
  }
  const ids = new Set(tab.selection)
  s.commit(ids.size > 1 ? `Delete ${ids.size} objects` : 'Delete', (doc) => ({ ...doc, objects: doc.objects.filter((o) => !ids.has(o.id) || o.locked) }), { selection: [] })
  s.setRegion(null)
}

export function duplicateSelection(): void {
  const s = st()
  const objs = s.selectedObjects()
  if (!objs.length) return
  const copies = objs.map((o) => translateObject({ ...o, id: newId() }, 12, 12))
  s.commit('Duplicate', (doc) => ({ ...doc, objects: [...doc.objects, ...copies] }), { selection: copies.map((c) => c.id) })
  s.setRegion(null)
}

export function selectAll(): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  s.setRegion(null)
  if (s.tool !== 'select' && s.tool !== 'rectSelect' && s.tool !== 'lasso') s.setTool('select')
  s.select(tab.doc.objects.filter((o) => !o.hidden && !o.locked).map((o) => o.id))
}

export function deselect(): void {
  st().select([], { region: null })
}

export function invertSelection(): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  const cur = new Set(tab.selection)
  s.select(tab.doc.objects.filter((o) => !o.hidden && !o.locked && !cur.has(o.id)).map((o) => o.id), { region: null })
  if (s.tool !== 'select') s.setTool('select')
}

export function reorder(action: 'toFront' | 'forward' | 'backward' | 'toBack'): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab || !tab.selection.length) return
  const sel = new Set(tab.selection)
  const labels = { toFront: 'Bring to front', forward: 'Bring forward', backward: 'Send backward', toBack: 'Send to back' }
  s.commit(labels[action], (doc) => {
    const objs = [...doc.objects]
    if (action === 'toFront') {
      const picked = objs.filter((o) => sel.has(o.id))
      return { ...doc, objects: [...objs.filter((o) => !sel.has(o.id)), ...picked] }
    }
    if (action === 'toBack') {
      const picked = objs.filter((o) => sel.has(o.id))
      return { ...doc, objects: [...picked, ...objs.filter((o) => !sel.has(o.id))] }
    }
    if (action === 'forward') {
      for (let i = objs.length - 2; i >= 0; i--) if (sel.has(objs[i].id) && !sel.has(objs[i + 1].id)) [objs[i], objs[i + 1]] = [objs[i + 1], objs[i]]
    } else {
      for (let i = 1; i < objs.length; i++) if (sel.has(objs[i].id) && !sel.has(objs[i - 1].id)) [objs[i], objs[i - 1]] = [objs[i - 1], objs[i]]
    }
    return { ...doc, objects: objs }
  })
}

/** Rotates the selection, or the whole canvas when nothing is selected. */
export function rotate(deg: 90 | -90 | 180): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  const objs = s.selectedObjects()
  const angle = (deg * Math.PI) / 180
  if (objs.length) {
    s.commit(`Rotate ${deg}°`, (doc) => replaceObjects(doc, rotateObjects(objs, angle)))
    s.setRegion(null)
    return
  }
  s.commit(`Rotate canvas ${deg}°`, (doc) => rotateCanvas(doc, deg))
  requestAnimationFrame(() => editor.fit())
}

export function rotateCanvas(doc: PaintDoc, deg: 90 | -90 | 180): PaintDoc {
  const W = doc.width
  const H = doc.height
  const pivot = { x: W / 2, y: H / 2 }
  const angle = (deg * Math.PI) / 180
  if (deg === 180) return { ...doc, objects: doc.objects.map((o) => rotateObjectAbout(o, pivot, angle)) }
  // After rotating about the centre, shift so the new canvas origin is at (0,0).
  const dx = H / 2 - W / 2
  const dy = W / 2 - H / 2
  return { ...doc, width: H, height: W, objects: doc.objects.map((o) => translateObject(rotateObjectAbout(o, pivot, angle), dx, dy)) }
}

export function flip(axis: 'x' | 'y'): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  const objs = s.selectedObjects()
  const label = axis === 'x' ? 'Flip horizontal' : 'Flip vertical'
  if (objs.length) {
    s.commit(label, (doc) => replaceObjects(doc, flipObjects(objs, axis)))
    return
  }
  s.commit(`${label} (canvas)`, (doc) => ({ ...doc, objects: doc.objects.map((o) => flipObjectAbout(o, { x: doc.width / 2, y: doc.height / 2 }, axis)) }))
}

/** Rasterises the selected objects into one image each (their transforms baked in). */
export function rasterizeSelection(): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  const objs = s.selectedObjects().filter((o) => o.type !== 'image' || o.rotation || o.flipX || o.flipY)
  if (!objs.length) return s.toast('Select something that is not already an image', 'warn')
  const assets: Asset[] = []
  const replaced = new Map<string, PaintObject | null>()
  for (const o of objs) {
    const r = rasterizeObject(o, tab.assets)
    if (!r) {
      replaced.set(o.id, null)
      continue
    }
    const asset = makeAsset(r.canvas)
    assets.push(asset)
    replaced.set(o.id, imageObject(asset, r.rect.x, r.rect.y, { name: o.name ?? 'Rasterized', opacity: 1 }))
  }
  s.commit('Rasterize', (doc) => ({ ...doc, objects: doc.objects.map((o) => (replaced.has(o.id) ? replaced.get(o.id) : o)).filter((o): o is PaintObject => !!o) }), {
    assets,
    selection: [...replaced.values()].filter((o): o is PaintObject => !!o).map((o) => o.id)
  })
}

/** Flattens the whole picture into one image object the size of the canvas. */
export function flatten(): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  const c = renderDoc(tab.doc, tab.assets, { background: true })
  const asset = makeAsset(c)
  const obj = imageObject(asset, 0, 0, { name: 'Flattened' })
  s.commit('Flatten', (doc) => ({ ...doc, objects: [obj] }), { assets: [asset], selection: [] })
  s.setRegion(null)
}

// ---------------------------------------------------------------------------------------------
// Canvas commands
// ---------------------------------------------------------------------------------------------

export function cropToSelection(): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  let rect: Rect | null = null
  if (tab.region) rect = regionPixelRect(tab.region, tab.doc)
  else {
    const b = selectionBounds(s.selectedObjects())
    if (b) rect = { x: Math.max(0, Math.floor(b.x)), y: Math.max(0, Math.floor(b.y)), w: 0, h: 0 }
    if (b && rect) {
      rect.w = Math.min(tab.doc.width, Math.ceil(b.x + b.w)) - rect.x
      rect.h = Math.min(tab.doc.height, Math.ceil(b.y + b.h)) - rect.y
    }
  }
  if (!rect || rect.w < 1 || rect.h < 1) return s.toast('Select an area to crop to', 'warn')
  const r = rect
  s.commit('Crop', (doc) => ({ ...doc, width: r.w, height: r.h, objects: doc.objects.map((o) => translateObject(o, -r.x, -r.y)) }))
  s.setRegion(null)
  requestAnimationFrame(() => editor.fit())
}

/** Whether anything visible lies on the canvas (Crop to content is greyed out otherwise). */
export function hasContent(doc: PaintDoc): boolean {
  const canvas = { x: 0, y: 0, w: doc.width, h: doc.height }
  return doc.objects.some((o) => !o.hidden && rectsIntersect(worldAABB(o, true), canvas))
}

/** The canvas shrinks to the content: every edge that is only background is cut away. */
export function cropToContent(): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  const nothing = () => s.toast('There is nothing on the canvas to crop to', 'warn')
  if (!hasContent(tab.doc)) return nothing()
  const flat = renderDoc(tab.doc, tab.assets, { background: true })
  const px = ctxOf(flat, true).getImageData(0, 0, flat.width, flat.height)
  const r = contentBounds(px, tab.doc.background ? parseColor(tab.doc.background) : null)
  if (!r) return nothing()
  if (r.x === 0 && r.y === 0 && r.w === tab.doc.width && r.h === tab.doc.height) return s.toast('The canvas already fits its content')
  s.commit('Crop to content', (doc) => ({ ...doc, width: r.w, height: r.h, objects: doc.objects.map((o) => translateObject(o, -r.x, -r.y)) }))
  s.setRegion(null)
  s.toast(`Cropped to ${r.w} × ${r.h}`)
}

export type Anchor = 'nw' | 'n' | 'ne' | 'w' | 'c' | 'e' | 'sw' | 's' | 'se'

/** Changes the canvas size; existing content stays where the anchor says. */
export function resizeCanvas(width: number, height: number, anchor: Anchor = 'nw'): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  width = Math.max(1, Math.round(width))
  height = Math.max(1, Math.round(height))
  const dw = width - tab.doc.width
  const dh = height - tab.doc.height
  const dx = anchor.includes('w') ? 0 : anchor.includes('e') ? dw : Math.round(dw / 2)
  const dy = anchor.includes('n') ? 0 : anchor.includes('s') ? dh : Math.round(dh / 2)
  s.commit('Canvas size', (doc) => ({ ...doc, width, height, objects: doc.objects.map((o) => translateObject(o, dx, dy)) }))
  requestAnimationFrame(() => editor.fit())
}

/** Scales the whole picture (or the selection) to a new size. */
export function resizeImage(sx: number, sy: number, selectionOnly: boolean): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  const objs = selectionOnly ? s.selectedObjects() : tab.doc.objects
  if (selectionOnly && !objs.length) return
  const anchor = selectionOnly ? (selectionBounds(objs) ?? { x: 0, y: 0 }) : { x: 0, y: 0 }
  const scaled = scaleObjects(objs, sx, sy, { x: anchor.x, y: anchor.y }, true)
  s.commit(selectionOnly ? 'Resize selection' : 'Resize image', (doc) => {
    const next = replaceObjects(doc, scaled)
    if (selectionOnly) return next
    return { ...next, width: Math.max(1, Math.round(doc.width * sx)), height: Math.max(1, Math.round(doc.height * sy)) }
  })
  if (!selectionOnly) requestAnimationFrame(() => editor.fit())
}

export function setBackground(background: string | null): void {
  st().commit(background ? 'Background colour' : 'Transparent background', (doc) => (doc.background === background ? null : { ...doc, background }))
}

// ---------------------------------------------------------------------------------------------
// Layers panel helpers
// ---------------------------------------------------------------------------------------------

export function setObjectFlag(id: string, patch: Partial<Pick<PaintObject, 'hidden' | 'locked' | 'name'>>): void {
  const s = st()
  const label = patch.hidden !== undefined ? (patch.hidden ? 'Hide' : 'Show') : patch.locked !== undefined ? (patch.locked ? 'Lock' : 'Unlock') : 'Rename'
  s.commit(label, (doc) => ({ ...doc, objects: doc.objects.map((o) => (o.id === id ? { ...o, ...patch } : o)) }))
  if (patch.hidden || patch.locked) {
    const tab = s.activeTab()
    if (tab?.selection.includes(id)) s.select(tab.selection.filter((x) => x !== id))
  }
}

export function moveObjectTo(id: string, index: number): void {
  st().commit('Reorder', (doc) => {
    const objs = doc.objects.filter((o) => o.id !== id)
    const obj = doc.objects.find((o) => o.id === id)
    if (!obj) return null
    objs.splice(Math.max(0, Math.min(objs.length, index)), 0, obj)
    return { ...doc, objects: objs }
  })
}

/** Sets numeric geometry from the Properties panel. */
export function setObjectGeometry(id: string, patch: { x?: number; y?: number; w?: number; h?: number; rotation?: number }): void {
  const s = st()
  s.commit('Edit properties', (doc) => {
    const o = doc.objects.find((x) => x.id === id)
    if (!o) return null
    let next: PaintObject = o
    if (patch.rotation !== undefined) next = { ...next, rotation: (patch.rotation * Math.PI) / 180 }
    const b = localBounds(next)
    const nx = patch.x ?? b.x
    const ny = patch.y ?? b.y
    const nw = Math.max(1, patch.w ?? b.w)
    const nh = Math.max(1, patch.h ?? b.h)
    if (nw !== b.w || nh !== b.h) next = scaleObjectLocal(next, b, { x: nx, y: ny, w: nw, h: nh })
    else if (nx !== b.x || ny !== b.y) next = translateObject(next, nx - b.x, ny - b.y)
    return replaceObjects(doc, [next])
  })
}

export function alignSelection(how: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'): void {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  const objs = s.selectedObjects()
  if (!objs.length) return
  // One object aligns to the canvas, several to their common bounds.
  const ref: Rect = objs.length === 1 ? { x: 0, y: 0, w: tab.doc.width, h: tab.doc.height } : selectionBounds(objs)!
  const moved = objs.map((o) => {
    const b = worldAABB(o, false)
    let dx = 0
    let dy = 0
    if (how === 'left') dx = ref.x - b.x
    if (how === 'hcenter') dx = ref.x + ref.w / 2 - (b.x + b.w / 2)
    if (how === 'right') dx = ref.x + ref.w - (b.x + b.w)
    if (how === 'top') dy = ref.y - b.y
    if (how === 'vcenter') dy = ref.y + ref.h / 2 - (b.y + b.h / 2)
    if (how === 'bottom') dy = ref.y + ref.h - (b.y + b.h)
    return translateObject(o, dx, dy)
  })
  s.commit('Align', (doc) => replaceObjects(doc, moved))
}

// ---------------------------------------------------------------------------------------------
// Screenshots
// ---------------------------------------------------------------------------------------------

export interface ShotOptions {
  hideWindow: boolean
  delayMs: number
  target: 'insert' | 'newTab'
  /** From the global hotkey: a cancelled capture leaves the window as it was (e.g. in the tray). */
  quiet?: boolean
  /** Also put the capture on the system clipboard (the global hotkey does). */
  copy?: boolean
  /** Stay in the background: a Windows notification says the capture is done (the global hotkey). */
  notify?: boolean
}

export const defaultShotOptions: ShotOptions = { hideWindow: true, delayMs: 0, target: 'insert' }

/** Grabs one frame of a desktop source at native resolution (one retry: the first stream can stall). */
export async function grabSource(sourceId: string): Promise<HTMLCanvasElement> {
  try {
    return await grabSourceOnce(sourceId)
  } catch (e) {
    await new Promise((r) => setTimeout(r, 300))
    try {
      return await grabSourceOnce(sourceId)
    } catch {
      throw e
    }
  }
}

async function grabSourceOnce(sourceId: string): Promise<HTMLCanvasElement> {
  const constraints = {
    audio: false,
    video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId, minWidth: 1, maxWidth: 16384, minHeight: 1, maxHeight: 16384, maxFrameRate: 5 } }
  } as unknown as MediaStreamConstraints
  const stream = await navigator.mediaDevices.getUserMedia(constraints)
  try {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    await new Promise<void>((res, rej) => {
      video.onloadedmetadata = () => res()
      video.onerror = () => rej(new Error('The capture stream failed.'))
      setTimeout(() => rej(new Error('The capture timed out.')), 10000)
    })
    await video.play()
    // Let the first real frame arrive (a frame callback, or a short wait when none comes).
    await new Promise<void>((res) => {
      const v = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => void }
      const done = () => res()
      const hasCallback = typeof v.requestVideoFrameCallback === 'function'
      if (hasCallback) v.requestVideoFrameCallback!(done)
      setTimeout(done, hasCallback ? 1500 : 150)
    })
    if (!video.videoWidth || !video.videoHeight) throw new Error('The capture produced no frame.')
    const c = document.createElement('canvas')
    c.width = video.videoWidth
    c.height = video.videoHeight
    c.getContext('2d')!.drawImage(video, 0, 0)
    video.pause()
    video.srcObject = null
    return c
  } finally {
    for (const t of stream.getTracks()) t.stop()
  }
}

/** Puts the capture in a new tab or on the canvas; returns the tab it went to. */
function deliverShot(canvas: HTMLCanvasElement, name: string, target: ShotOptions['target']): string | null {
  const s = st()
  const asset = makeAsset(canvas)
  if (target === 'newTab' || !s.activeTab()) {
    const doc: PaintDoc = { width: asset.width, height: asset.height, background: '#ffffff', objects: [imageObject(asset, 0, 0, { name })] }
    s.addTab(doc, { title: name, assets: [asset], dirty: true, label: 'Screenshot' })
    requestAnimationFrame(() => editor.fit())
  } else {
    placeImage(asset, name, undefined, 'Screenshot')
    requestAnimationFrame(() => editor.fit())
  }
  s.toast(`Captured ${asset.width} × ${asset.height}`)
  return st().activeId
}

export async function screenshotSource(sourceId: string, name: string, opts: ShotOptions): Promise<void> {
  const s = st()
  s.openDialog(null)
  if (captureInProgress) return
  captureInProgress = true
  try {
    await withTimeout(api().capturePrepare({ hideWindow: opts.hideWindow, delayMs: opts.delayMs }), 15_000 + opts.delayMs, 'Preparing the capture')
    const c = await withTimeout(grabSource(sourceId), 25_000, `Capturing ${name}`)
    deliverShot(c, name, opts.target)
  } catch (e) {
    s.toast(`Screenshot failed: ${(e as Error).message}`, 'error')
  } finally {
    captureInProgress = false
    await api().captureRestore().catch(() => undefined)
  }
}

/** A capture is running (the main window may be hidden, overlays may be up). */
export let captureInProgress = false

/** Cancels a running capture from the main window (Escape) and brings the window back. */
export function cancelCapture(): void {
  if (!captureInProgress) return
  void api().captureRestore()
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`${what} took longer than ${Math.round(ms / 1000)} s`)), ms)
    p.then(
      (v) => {
        clearTimeout(t)
        res(v)
      },
      (e) => {
        clearTimeout(t)
        rej(e)
      }
    )
  })
}

export async function screenshotRegion(opts: ShotOptions = defaultShotOptions): Promise<void> {
  const s = st()
  s.openDialog(null)
  if (captureInProgress) return
  captureInProgress = true
  // Bring the window forward afterwards unless a quiet (hotkey) capture was cancelled; a notifying
  // one stays in the background whatever happens.
  let show = !opts.quiet
  const done = async (tabId: string | null, png: Uint8Array, width: number, height: number) => {
    const copied = opts.copy ? await copyShot(png, width, height) : false
    if (opts.notify) await api().shotNotify({ tabId, png, width, height, copied }).catch(() => undefined)
    show = !opts.notify
  }
  try {
    await withTimeout(api().capturePrepare({ hideWindow: opts.hideWindow, delayMs: opts.delayMs }), 15_000 + opts.delayMs, 'Preparing the capture')
    // Fast path (Windows): the screens are copied natively and the region comes back as PNG.
    const native = await api()
      .captureRegionNative()
      .catch(() => ({ status: 'unavailable' as const }))
    if (native.status === 'cancelled') return
    if (native.status === 'picked') {
      const asset = await assetFromBytes(native.png, 'image/png')
      const tabId = deliverShot(asset.canvas as HTMLCanvasElement, 'Screenshot', opts.target)
      await done(tabId, native.png, asset.width, asset.height)
      return
    }
    const [sources, displays] = await withTimeout(Promise.all([api().captureSources(['screen']), api().displays()]), 15_000, 'Listing the screens')
    // All screens at once (one after the other took twice as long).
    const grabbed = await Promise.all(
      sources.map(async (src) => {
        const display = displays.find((d) => d.id === src.displayId) ?? (sources.length === 1 ? displays.find((d) => d.primary) : undefined)
        if (!display) return null
        const canvas = await withTimeout(grabSource(src.id), 25_000, `Capturing ${src.name}`)
        // JPEG keeps the frozen frame small enough to hand to the overlay quickly (the crop is cut
        // from the lossless canvas, not from this preview).
        return { displayId: display.id, canvas, dataUrl: canvas.toDataURL('image/jpeg', 0.9) }
      })
    )
    const frames = grabbed.filter((f): f is { displayId: string; canvas: HTMLCanvasElement; dataUrl: string } => !!f)
    if (!frames.length) throw new Error('No screen could be captured.')
    const pick = await api().pickRegion(frames.map((f) => ({ displayId: f.displayId, dataUrl: f.dataUrl })))
    if (!pick) return
    const frame = frames.find((f) => f.displayId === pick.displayId) ?? frames[0]
    const display = displays.find((d) => d.id === pick.displayId)!
    // The frame is in physical pixels, the rectangle in DIPs of that display.
    // The overlay shows the frame stretched over its whole viewport; map by that viewport (its
    // real size), not by the display bounds the window was asked for.
    const kx = frame.canvas.width / (pick.rect.vw || display.bounds.width)
    const ky = frame.canvas.height / (pick.rect.vh || display.bounds.height)
    const x0 = Math.max(0, Math.round(pick.rect.x * kx))
    const y0 = Math.max(0, Math.round(pick.rect.y * ky))
    const x1 = Math.min(frame.canvas.width, Math.round((pick.rect.x + pick.rect.w) * kx))
    const y1 = Math.min(frame.canvas.height, Math.round((pick.rect.y + pick.rect.h) * ky))
    const r = { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) }
    const out = document.createElement('canvas')
    out.width = r.w
    out.height = r.h
    out.getContext('2d')!.drawImage(frame.canvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h)
    const tabId = deliverShot(out, 'Screenshot', opts.target)
    await done(tabId, await canvasToBytes(out), r.w, r.h)
  } catch (e) {
    show = !opts.notify
    s.toast(`Screenshot failed: ${(e as Error).message}`, 'error')
    if (opts.notify) await api().shotNotify({ error: (e as Error).message }).catch(() => undefined)
  } finally {
    captureInProgress = false
    await api().captureRestore({ show }).catch(() => undefined)
  }
}

/** Puts a screenshot on the system clipboard, ready to paste anywhere; false when that failed. */
async function copyShot(png: Uint8Array, width: number, height: number): Promise<boolean> {
  try {
    await api().clipboardWriteImage(png)
    // Ctrl+V here pastes this picture now, not objects copied earlier.
    lastWrittenPng = null
    st().toast(`Captured ${width} × ${height} and copied to the clipboard`)
    return true
  } catch (e) {
    st().toast(`The screenshot could not be copied to the clipboard: ${(e as Error).message}`, 'warn')
    return false
  }
}

/**
 * The global hotkey: freeze the screen as it is, capture a region into a new tab and the
 * clipboard; PaintApp stays where it was and a notification says it is done.
 */
export const hotkeyShotOptions: ShotOptions = { hideWindow: false, delayMs: 0, target: 'newTab', quiet: true, copy: true, notify: true }

// ---------------------------------------------------------------------------------------------
// Tools and view
// ---------------------------------------------------------------------------------------------

export function setTool(tool: ToolId): void {
  st().setTool(tool)
  editor.requestDraw()
}

export const zoomIn = () => editor.zoomStep(1)
export const zoomOut = () => editor.zoomStep(-1)
export const zoomActual = () => editor.zoomActual()
export const zoomFit = () => editor.fit()
