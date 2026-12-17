// Text recognition ("Recognize text", Ctrl+Shift+T): the canvas, or the selected part of it, goes
// to the OCR helper of the main process (the Snipping Tool's engine, or Windows OCR); the words
// come back as a selectable layer over the canvas (TextLayer.tsx). Drag across words to select
// them, Ctrl+C copies (everything when nothing is selected), Ctrl+A selects all, Esc closes.
// The layer belongs to one picture: editing it, switching tabs or tools closes the layer.

import { create } from 'zustand'
import type { OcrResult } from '../../preload/api'
import { defaultShotOptions, screenshotRegion } from './commands'
import { canvasToBytes } from './model/assets'
import { allText, layoutText, textOfRange, type TextLayout } from './model/ocrText'
import { regionPixelRect } from './model/raster'
import { renderDoc } from './model/render'
import type { PaintDoc, Rect } from './model/types'
import { useEditor } from './store/editor'
import { isMod } from './lib/platform'

export interface TextLayerState {
  status: 'idle' | 'busy' | 'ready'
  tabId: string | null
  /** The picture the text was read from (the layer closes when it changes). */
  doc: PaintDoc | null
  /** The part of the canvas that was read. */
  area: Rect | null
  layout: TextLayout | null
  engine: OcrResult['engine'] | null
  ms: number
  /** Selected words: anchor..focus in reading order; -1 = none. */
  anchor: number
  focus: number
  /** The text panel is expanded. */
  panel: boolean
}

const IDLE: TextLayerState = { status: 'idle', tabId: null, doc: null, area: null, layout: null, engine: null, ms: 0, anchor: -1, focus: -1, panel: false }

export const useTextLayer = create<TextLayerState>()(() => IDLE)

const st = () => useEditor.getState()
let runId = 0

/** The layer is up (or being read) for the tab on screen. */
export function textLayerActive(): boolean {
  const t = useTextLayer.getState()
  return t.status !== 'idle' && t.tabId === st().activeId
}

export function closeTextLayer(): void {
  runId++
  if (useTextLayer.getState().status === 'busy') st().setUi({ busy: null })
  useTextLayer.setState(IDLE)
}

/** What to read: the region selection (rectangle / free-form select), else the whole canvas. */
function areaToRead(): Rect | null {
  const tab = st().activeTab()
  if (!tab) return null
  if (tab.region) return regionPixelRect(tab.region, tab.doc)
  return { x: 0, y: 0, w: tab.doc.width, h: tab.doc.height }
}

const cleanError = (e: unknown) => String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/**
 * Reads the text of the active picture (or its selected part) and shows the text layer.
 * Run again while the layer is up: closes it.
 */
export async function recognizeText(opts: { panel?: boolean } = {}): Promise<void> {
  const s = st()
  const tab = s.activeTab()
  if (!tab) return
  if (textLayerActive()) {
    closeTextLayer()
    return
  }
  const area = areaToRead()
  if (!area) return
  const id = ++runId
  const doc = tab.doc
  useTextLayer.setState({ ...IDLE, status: 'busy', tabId: tab.id, doc, area, panel: !!opts.panel })
  s.setUi({ busy: 'Recognizing text' })
  try {
    // Pictures already rendered through the screen get no sharper by scaling up; small ones
    // (a few words) are read more reliably at twice the size.
    const scale = Math.max(area.w, area.h) < 600 ? 2 : 1
    const png = await canvasToBytes(renderDoc(doc, tab.assets, { rect: area, background: true, scale }))
    const result = await window.api.recognizeText(png)
    if (id !== runId) return
    const k = 1 / scale
    const scaled = scale === 1 ? result : { ...result, lines: result.lines.map((l) => ({ ...l, box: l.box.map((v) => v * k), words: l.words.map((w) => ({ ...w, box: w.box.map((v) => v * k) })) })) }
    const layout = layoutText(scaled, area.x, area.y)
    useTextLayer.setState({ status: 'ready', layout, engine: result.engine, ms: result.ms })
    if (!layout.words.length) st().toast('No text found', 'warn')
  } catch (e) {
    if (id !== runId) return
    useTextLayer.setState(IDLE)
    st().toast(`Text recognition failed: ${cleanError(e)}`, 'error')
  } finally {
    if (id === runId) st().setUi({ busy: null })
  }
}

export function selectedText(): string {
  const t = useTextLayer.getState()
  if (!t.layout || t.anchor < 0) return ''
  return textOfRange(t.layout, t.anchor, t.focus)
}

/** Copies the selected words, or all the text when none are selected. */
export async function copyRecognized(which: 'selection' | 'all' = 'selection'): Promise<void> {
  const t = useTextLayer.getState()
  if (!t.layout) return
  const text = which === 'selection' && t.anchor >= 0 ? selectedText() : allText(t.layout)
  if (!text) {
    st().toast('No text to copy', 'warn')
    return
  }
  await window.api.clipboardWriteText(text)
  const words = text.split(/\s+/).filter(Boolean).length
  st().toast(`Copied ${words} word${words === 1 ? '' : 's'}`)
}

export function selectAllRecognized(): void {
  const t = useTextLayer.getState()
  if (t.layout?.words.length) useTextLayer.setState({ anchor: 0, focus: t.layout.words.length - 1 })
}

export function selectWords(anchor: number, focus: number): void {
  useTextLayer.setState({ anchor, focus })
}

/** Keys of the text layer; true when handled. */
export function textLayerKey(e: KeyboardEvent): boolean {
  if (!textLayerActive()) return false
  if (e.key === 'Escape') {
    if (useTextLayer.getState().anchor >= 0) selectWords(-1, -1)
    else closeTextLayer()
    return true
  }
  if (isMod(e) && !e.shiftKey && !e.altKey && e.code === 'KeyC') {
    void copyRecognized('selection')
    return true
  }
  if (isMod(e) && !e.shiftKey && !e.altKey && e.code === 'KeyA') {
    selectAllRecognized()
    return true
  }
  return false
}

// The layer belongs to one picture as it was read: a change, another tab or another tool closes it.
useEditor.subscribe((s, prev) => {
  const t = useTextLayer.getState()
  if (t.status === 'idle') return
  const tab = s.tabs.find((x) => x.id === t.tabId)
  if (!tab || s.activeId !== t.tabId || tab.doc !== t.doc || s.tool !== prev.tool) closeTextLayer()
})

/** Screenshot of a region into a new tab, its text read at once (the text panel open). */
export async function screenshotText(): Promise<void> {
  const before = st().tabs.length
  await screenshotRegion({ ...defaultShotOptions, target: 'newTab' })
  if (st().tabs.length > before) await recognizeText({ panel: true })
}
