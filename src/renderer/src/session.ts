// The session: every open tab (with its undo history, view and unsaved state) kept in a folder in
// the profile, written a moment after each change and when PaintApp closes, and restored on the
// next start. Closing PaintApp therefore never asks about unsaved images.
//
// session.json holds the documents; every bitmap asset is a PNG file of its own (assets are
// immutable, so each is written once). Documents of one tab share their objects: the history is
// stored as tables of unique objects and documents, referenced by index.

import { assetFromBytes, canvasToBytes } from './model/assets'
import { normalizeObject } from './model/serialize'
import type { Asset, PaintDoc, PaintObject } from './model/types'
import { noteTitle, useEditor, type DocTab, type HistoryEntry, type View } from './store/editor'

const SESSION_VERSION = 1
const AUTOSAVE_MS = 1500

interface StoredDoc {
  width: number
  height: number
  background: string | null
  objects: number[]
}

interface StoredEntry {
  label: string
  doc: number
  selection: string[]
}

interface StoredTab {
  title: string
  path: string | null
  format: string | null
  label: string
  view: View
  selection: string[]
  objects: PaintObject[]
  docs: StoredDoc[]
  current: number
  past: StoredEntry[]
  future: StoredEntry[]
  /** Index of the document that was last saved to disk (-1: not one of these: unsaved). */
  saved: number
  /** Last change (ms since 1970); missing in sessions written before it existed. */
  changedAt?: number
}

interface SessionFile {
  app: 'PaintApp-session'
  version: number
  active: number
  tabs: StoredTab[]
}

export interface SessionPayload {
  json: string
  /** Assets not written yet. */
  assets: { id: string; bytes: Uint8Array }[]
  /** Every asset the session refers to (others may be deleted). */
  keep: string[]
}

/** Assets already in the session folder (written once, never changed). */
const persisted = new Set<string>()

function serializeTab(t: DocTab, assetIds: Set<string>): StoredTab {
  const objIndex = new Map<PaintObject, number>()
  const objects: PaintObject[] = []
  const docIndex = new Map<PaintDoc, number>()
  const docs: StoredDoc[] = []
  const add = (doc: PaintDoc): number => {
    const known = docIndex.get(doc)
    if (known !== undefined) return known
    const ids = doc.objects.map((o) => {
      let i = objIndex.get(o)
      if (i === undefined) {
        i = objects.length
        objects.push(o)
        objIndex.set(o, i)
        if (o.type === 'image') assetIds.add(o.assetId)
      }
      return i
    })
    docs.push({ width: doc.width, height: doc.height, background: doc.background, objects: ids })
    docIndex.set(doc, docs.length - 1)
    return docs.length - 1
  }
  // A drag in progress is not a state anyone chose: keep the state before it.
  const base = t.transientBase?.doc ?? t.doc
  const entry = (e: HistoryEntry): StoredEntry => ({ label: e.label, doc: add(e.doc), selection: e.selection })
  const current = add(base)
  const past = t.past.map(entry)
  const future = t.future.map(entry)
  return {
    title: t.title,
    path: t.path,
    format: t.format,
    label: t.label,
    view: t.view,
    selection: t.transientBase?.selection ?? t.selection,
    objects,
    docs,
    current,
    past,
    future,
    saved: docIndex.get(t.savedDoc) ?? -1,
    changedAt: t.changedAt
  }
}

/** The session as JSON, plus the PNG bytes of assets that are not in the folder yet. */
export async function buildSession(): Promise<SessionPayload> {
  const s = useEditor.getState()
  const assetIds = new Set<string>()
  const tabs = s.tabs.map((t) => serializeTab(t, assetIds))
  const file: SessionFile = { app: 'PaintApp-session', version: SESSION_VERSION, active: Math.max(0, s.tabs.findIndex((t) => t.id === s.activeId)), tabs }
  const assets: SessionPayload['assets'] = []
  for (const id of assetIds) {
    if (persisted.has(id)) continue
    const asset = s.tabs.map((t) => t.assets.get(id)).find((a): a is Asset => !!a)
    if (!asset) continue
    assets.push({ id, bytes: await canvasToBytes(asset.canvas) })
  }
  return { json: JSON.stringify(file), assets, keep: [...assetIds] }
}

let chain: Promise<void> = Promise.resolve()

/** Writes the session now (saves run one after the other). */
export function saveSession(): Promise<void> {
  chain = chain
    .catch(() => undefined)
    .then(async () => {
      const payload = await buildSession()
      await window.api.saveSession(payload)
      for (const a of payload.assets) persisted.add(a.id)
    })
  return chain
}

let timer: number | null = null
let watching = false

/** Saves the session a moment after every change (crash and reboot safety). */
export function startAutosave(): void {
  if (watching) return
  watching = true
  useEditor.subscribe((state, prev) => {
    if (state.tabs === prev.tabs && state.activeId === prev.activeId) return
    if (timer) window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      timer = null
      void saveSession().catch((e) => console.error('session save failed', e))
    }, AUTOSAVE_MS)
  })
}

/** Stops a pending autosave and writes the final state (closing the app). */
export async function saveSessionNow(): Promise<void> {
  if (timer) window.clearTimeout(timer)
  timer = null
  await saveSession()
}

/** Rebuilds the tabs of the last session; false when there is none (or it cannot be read). */
export async function restoreSession(): Promise<boolean> {
  const data = await window.api.loadSession().catch(() => null)
  if (!data) return false
  let file: SessionFile
  try {
    file = JSON.parse(data.json) as SessionFile
  } catch {
    return false
  }
  if (file.app !== 'PaintApp-session' || !Array.isArray(file.tabs) || !file.tabs.length) return false
  const assets = new Map<string, Asset>()
  await Promise.all(
    data.assets.map(async ({ id, bytes }) => {
      try {
        const a = await assetFromBytes(bytes, 'image/png')
        assets.set(id, { ...a, id })
        persisted.add(id)
      } catch {
        /* a broken file shows as a grey box */
      }
    })
  )
  const tabs: DocTab[] = []
  for (const st of file.tabs) {
    try {
      tabs.push(restoreTab(st, assets))
    } catch (e) {
      console.error('a tab of the last session could not be restored', e)
    }
  }
  if (!tabs.length) return false
  const active = tabs[Math.min(tabs.length - 1, Math.max(0, file.active))].id
  useEditor.getState().restoreTabs(tabs, active)
  return true
}

function restoreTab(st: StoredTab, assets: Map<string, Asset>): DocTab {
  const objects = st.objects.map((o) => normalizeObject(o))
  const docs: PaintDoc[] = st.docs.map((d) => ({
    width: Math.max(1, Math.round(d.width)),
    height: Math.max(1, Math.round(d.height)),
    background: d.background ?? null,
    objects: d.objects.map((i) => objects[i]).filter((o): o is PaintObject => !!o)
  }))
  const docAt = (i: number) => docs[i] ?? docs[st.current]
  const entry = (e: StoredEntry): HistoryEntry => ({ label: e.label, doc: docAt(e.doc), selection: Array.isArray(e.selection) ? e.selection : [] })
  const doc = docAt(st.current)
  if (!doc) throw new Error('no document')
  const tabAssets = new Map<string, Asset>()
  for (const d of docs) for (const o of d.objects) if (o.type === 'image' && assets.has(o.assetId)) tabAssets.set(o.assetId, assets.get(o.assetId)!)
  noteTitle(st.title)
  return {
    id: `t${Math.random().toString(36).slice(2, 10)}`,
    title: st.title || 'Untitled',
    path: st.path ?? null,
    format: st.format ?? null,
    doc,
    past: (st.past ?? []).map(entry),
    future: (st.future ?? []).map(entry),
    // Saved to disk in one of these states, or (‑1) unsaved: a state no document is equal to.
    savedDoc: st.saved >= 0 && docs[st.saved] ? docs[st.saved] : { ...doc },
    label: st.label || 'Open',
    assets: tabAssets,
    selection: (st.selection ?? []).filter((id) => doc.objects.some((o) => o.id === id)),
    region: null,
    view: st.view && Number.isFinite(st.view.zoom) && st.view.zoom > 0 ? st.view : { zoom: 1, panX: 0, panY: 0 },
    transientBase: null,
    editingTextId: null,
    // An older session knows no dates: the countdown starts now.
    changedAt: typeof st.changedAt === 'number' && Number.isFinite(st.changedAt) ? st.changedAt : Date.now()
  }
}
