// The editor state: open documents (tabs) with history, selection and view; the active tool and
// its options; UI flags. Tools and commands change documents through `commit` (one undo step) or
// `preview` + `commitTransient` (a drag), never directly.

import { create } from 'zustand'
import { flipObjectAbout, localBounds, objectCenter, rectCenter, rectUnion, rotateObjectAbout, scaleObjectsAbout, worldAABB } from '../model/geometry'
import { withMeasuredSize } from '../model/render'
import type { ArrowHead, Asset, BrushKind, LineDash, PaintDoc, PaintObject, Point, Rect, Region, ShapeKind, TextAlign } from '../model/types'
import { emptyDoc, newId } from '../model/types'

export type ToolId = 'select' | 'rectSelect' | 'lasso' | 'pen' | 'highlight' | 'eraser' | 'fill' | 'picker' | 'text' | 'line' | 'arrow' | 'shape' | 'polygon' | 'zoom' | 'hand'

export const TOOL_INFO: Record<ToolId, { label: string; key: string; hint: string }> = {
  select: { label: 'Select', key: 'V', hint: 'Click an object; drag to move; drag a handle to resize; Shift+click adds; drag on empty space to marquee-select' },
  rectSelect: { label: 'Rectangle select', key: 'M', hint: 'Drag a rectangle; objects it cuts are split into pieces. Delete, Ctrl+X/C, or drag the selection' },
  lasso: { label: 'Free-form select', key: 'Q', hint: 'Draw around an area; objects it cuts are split into pieces' },
  pen: { label: 'Brush', key: 'B', hint: 'Draw freehand. Shift constrains to straight lines' },
  highlight: { label: 'Highlighter', key: 'Y', hint: 'Draw a wide highlighter stroke (own colour and width, kept apart from the brush). Shift constrains to straight lines' },
  eraser: { label: 'Eraser', key: 'E', hint: 'Erase pixels (objects it touches become images), or whole objects' },
  fill: { label: 'Fill', key: 'G', hint: 'Fill an area with the colour; Shift fills the clicked shape itself' },
  picker: { label: 'Colour picker', key: 'I', hint: 'Pick the colour under the cursor (right-click: secondary colour)' },
  text: { label: 'Text', key: 'T', hint: 'Click to place text; double-click text to edit it' },
  line: { label: 'Line', key: 'L', hint: 'Drag a line. Shift snaps to 45°; drag its middle handle to bend it' },
  arrow: { label: 'Arrow', key: 'A', hint: 'Drag an arrow. Shift snaps to 45°' },
  shape: { label: 'Shape', key: 'U', hint: 'Drag a shape. Shift keeps it square; Alt draws from the centre' },
  polygon: { label: 'Polygon', key: 'P', hint: 'Click the corners; double-click, Enter or click the first point to finish; Esc cancels' },
  zoom: { label: 'Zoom', key: 'Z', hint: 'Click to zoom in, Alt+click to zoom out, drag a rectangle to zoom to it' },
  hand: { label: 'Hand', key: 'H', hint: 'Drag to pan (hold Space with any tool)' }
}

export interface Options {
  stroke: string
  fill: string
  strokeWidth: number
  opacity: number
  dash: LineDash
  /** Shapes and polygons: what is painted. */
  fillMode: 'outline' | 'fill' | 'both'
  headStart: ArrowHead
  headEnd: ArrowHead
  radius: number
  brush: BrushKind
  smooth: boolean
  eraserSize: number
  eraserMode: 'pixel' | 'object'
  fillTolerance: number
  fontFamily: string
  fontSize: number
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  align: TextAlign
  textBackground: boolean
}

export const DEFAULT_OPTIONS: Options = {
  stroke: '#1d2330',
  fill: '#ffffff',
  strokeWidth: 4,
  opacity: 1,
  dash: 'solid',
  fillMode: 'outline',
  headStart: 'none',
  headEnd: 'arrow',
  radius: 12,
  brush: 'pen',
  smooth: true,
  eraserSize: 24,
  eraserMode: 'pixel',
  fillTolerance: 10,
  fontFamily: 'Segoe UI',
  fontSize: 28,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  align: 'left',
  textBackground: false
}

/** The options the highlighter keeps apart from the other tools. */
export const HIGHLIGHT_KEYS = ['stroke', 'strokeWidth', 'opacity', 'brush', 'dash'] as const
export type HighlightOptions = Pick<Options, (typeof HIGHLIGHT_KEYS)[number]>

export const DEFAULT_HIGHLIGHT_OPTIONS: HighlightOptions = {
  stroke: '#ffeb00',
  strokeWidth: 24,
  opacity: 1,
  brush: 'marker',
  dash: 'solid'
}

export function pickHighlight(o: Partial<Options>): Partial<HighlightOptions> {
  const out: Partial<HighlightOptions> = {}
  for (const k of HIGHLIGHT_KEYS) if (o[k] !== undefined) (out as Record<string, unknown>)[k] = o[k]
  return out
}

/** The highlighter's options are in `options` while it (or the colour picker started from it) is active. */
export const highlightActive = (tool: ToolId, previousTool: ToolId): boolean => tool === 'highlight' || (tool === 'picker' && previousTool === 'highlight')

/** The brush tools: freehand strokes with a brush kind. */
export const isBrushTool = (tool: ToolId): boolean => tool === 'pen' || tool === 'highlight'

export interface HistoryEntry {
  label: string
  doc: PaintDoc
  selection: string[]
}

export interface View {
  zoom: number
  /** Screen position (CSS px within the viewport) of the canvas origin. */
  panX: number
  panY: number
}

export interface DocTab {
  id: string
  title: string
  path: string | null
  /** Extension the document was last saved as ('png', 'paint'…). */
  format: string | null
  doc: PaintDoc
  past: HistoryEntry[]
  future: HistoryEntry[]
  /** The document as last saved: dirty = doc !== savedDoc. */
  savedDoc: PaintDoc
  /** What the current state was named (for the History panel). */
  label: string
  assets: Map<string, Asset>
  selection: string[]
  region: Region | null
  view: View
  /** A drag in progress: the document before it (restored on cancel, pushed to history on commit). */
  transientBase: { doc: PaintDoc; selection: string[] } | null
  editingTextId: string | null
  /** When the picture was last changed (edited, saved) or the tab opened, ms since 1970: old tabs close by themselves. */
  changedAt: number
}

export type DialogKind =
  | { kind: 'new' }
  | { kind: 'resize' }
  | { kind: 'canvasSize' }
  | { kind: 'export' }
  | { kind: 'screenshot'; mode: 'window' | 'screen' }
  | { kind: 'shortcuts' }
  | { kind: 'settings' }
  | { kind: 'about' }
  | { kind: 'confirmClose'; tabIds: string[]; then: 'close' | 'quit' }
  | { kind: 'saveOptions'; path: string; ext: string }

export interface ToastMsg {
  text: string
  level: 'info' | 'warn' | 'error'
  at: number
}

export interface UiState {
  sidebarOpen: boolean
  sidebarTab: 'layers' | 'properties' | 'history'
  sidebarWidth: number
  grid: boolean
  rulers: boolean
  dialog: DialogKind | null
  palette: boolean
  toast: ToastMsg | null
  busy: string | null
  /** Close tabs not changed for `autoCloseDays` days (unsaved ones are kept as PNG files). */
  autoCloseTabs: boolean
  autoCloseDays: number
}

export interface ClipboardData {
  objects: PaintObject[]
  assets: Asset[]
  /** The bounds of the copied objects (used to offset pastes). */
  bounds: Rect
}

export interface EditorState {
  tabs: DocTab[]
  activeId: string | null
  tool: ToolId
  /** The tool to return to after a one-shot tool (the colour picker). */
  previousTool: ToolId
  shapeKind: ShapeKind
  /** The options of the active tool slot: the highlighter's while it is active, else everyone else's. */
  options: Options
  /** The highlighter's own options while another tool is active (stale while it is active). */
  highlightOptions: HighlightOptions
  /** Everyone else's values of the highlighter keys while the highlighter is active. */
  stashedOptions: HighlightOptions | null
  ui: UiState
  theme: 'system' | 'light' | 'dark'
  recentColors: string[]
  clipboard: ClipboardData | null
  /** Bumps whenever the canvas must repaint for a reason outside the document (hover, transient). */
  paintTick: number

  // tabs
  addTab(doc: PaintDoc, opts?: { title?: string; path?: string | null; format?: string | null; assets?: Asset[]; label?: string; dirty?: boolean }): string
  closeTab(id: string): void
  /** Replaces all tabs (the session of the last run). */
  restoreTabs(tabs: DocTab[], activeId: string): void
  activateTab(id: string): void
  activeTab(): DocTab | null
  updateTab(id: string, patch: Partial<DocTab> | ((t: DocTab) => Partial<DocTab>)): void
  markSaved(id: string, path: string, format: string): void

  // document edits
  commit(label: string, fn: (doc: PaintDoc, tab: DocTab) => PaintDoc | null, opts?: { selection?: string[]; assets?: Asset[] }): void
  preview(fn: (doc: PaintDoc, tab: DocTab) => PaintDoc, selection?: string[]): void
  commitTransient(label: string, assets?: Asset[]): void
  cancelTransient(): void
  addAssets(assets: Asset[]): void
  undo(): void
  redo(): void
  jumpHistory(index: number): void

  // selection
  select(ids: string[], opts?: { region?: Region | null }): void
  setRegion(region: Region | null): void
  selectedObjects(): PaintObject[]

  // tools and options
  setTool(tool: ToolId): void
  setShapeKind(kind: ShapeKind): void
  setOption<K extends keyof Options>(key: K, value: Options[K], opts?: { apply?: boolean }): void
  setOptions(patch: Partial<Options>, opts?: { apply?: boolean }): void
  swapColors(): void
  addRecentColor(color: string): void

  // view
  setView(id: string, view: View): void

  // ui
  setUi(patch: Partial<UiState>): void
  openDialog(d: DialogKind | null): void
  toast(text: string, level?: ToastMsg['level']): void
  setTheme(theme: 'system' | 'light' | 'dark'): void
  setClipboard(c: ClipboardData | null): void
  repaint(): void
}

const MAX_HISTORY = 100
let untitledCounter = 0

/** New "Untitled N" tabs continue after the numbers already in use (a restored session). */
export function noteTitle(title: string): void {
  const m = /^Untitled (\d+)$/.exec(title)
  if (m) untitledCounter = Math.max(untitledCounter, Number(m[1]))
}

export const useEditor = create<EditorState>()((set, get) => {
  const tabOf = (id: string) => get().tabs.find((t) => t.id === id)
  const active = () => {
    const s = get()
    return s.tabs.find((t) => t.id === s.activeId) ?? null
  }
  const patchTab = (id: string, patch: Partial<DocTab> | ((t: DocTab) => Partial<DocTab>)) =>
    set((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...(typeof patch === 'function' ? patch(t) : patch) } : t)) }))

  return {
    tabs: [],
    activeId: null,
    tool: 'pen',
    previousTool: 'pen',
    shapeKind: 'rect',
    options: DEFAULT_OPTIONS,
    highlightOptions: DEFAULT_HIGHLIGHT_OPTIONS,
    stashedOptions: null,
    ui: { sidebarOpen: true, sidebarTab: 'properties', sidebarWidth: 280, grid: false, rulers: false, dialog: null, palette: false, toast: null, busy: null, autoCloseTabs: true, autoCloseDays: 7 },
    theme: 'system',
    recentColors: [],
    clipboard: null,
    paintTick: 0,

    addTab(doc, opts = {}) {
      const id = newId('t')
      const assets = new Map<string, Asset>()
      for (const a of opts.assets ?? []) assets.set(a.id, a)
      const title = opts.title ?? `Untitled ${++untitledCounter}`
      const tab: DocTab = {
        id,
        title,
        path: opts.path ?? null,
        format: opts.format ?? null,
        doc,
        past: [],
        future: [],
        // A tab with unsaved content (a screenshot, the clipboard) starts dirty.
        savedDoc: opts.dirty ? { ...doc } : doc,
        label: opts.label ?? (opts.path ? 'Open' : 'New'),
        assets,
        selection: [],
        region: null,
        view: { zoom: 1, panX: 0, panY: 0 },
        transientBase: null,
        editingTextId: null,
        changedAt: Date.now()
      }
      set((s) => ({ tabs: [...s.tabs, tab], activeId: id }))
      return id
    },

    restoreTabs(tabs, activeId) {
      set({ tabs, activeId })
    },

    closeTab(id) {
      set((s) => {
        const i = s.tabs.findIndex((t) => t.id === id)
        if (i < 0) return {}
        const tabs = s.tabs.filter((t) => t.id !== id)
        let activeId = s.activeId
        if (activeId === id) activeId = tabs[Math.min(i, tabs.length - 1)]?.id ?? null
        return { tabs, activeId }
      })
    },

    activateTab(id) {
      if (tabOf(id)) set({ activeId: id })
    },

    activeTab: active,
    updateTab: patchTab,

    markSaved(id, path, format) {
      patchTab(id, (t) => ({ savedDoc: t.doc, path, format, title: path.replace(/^.*[\\/]/, '') }))
    },

    commit(label, fn, opts = {}) {
      const tab = active()
      if (!tab) return
      const next = fn(tab.doc, tab)
      if (!next || next === tab.doc) {
        if (opts.selection) patchTab(tab.id, { selection: opts.selection })
        return
      }
      const assets = tab.assets
      if (opts.assets?.length) for (const a of opts.assets) assets.set(a.id, a)
      const past = [...tab.past, { label: tab.label, doc: tab.doc, selection: tab.selection }].slice(-MAX_HISTORY)
      patchTab(tab.id, { doc: next, past, future: [], label, selection: opts.selection ?? tab.selection.filter((id) => next.objects.some((o) => o.id === id)) })
    },

    preview(fn, selection) {
      const tab = active()
      if (!tab) return
      const base = tab.transientBase ?? { doc: tab.doc, selection: tab.selection }
      const next = fn(tab.doc, tab)
      patchTab(tab.id, { doc: next, transientBase: base, ...(selection ? { selection } : {}) })
    },

    commitTransient(label, assets) {
      const tab = active()
      if (!tab) return
      const base = tab.transientBase
      if (!base) return
      if (assets?.length) for (const a of assets) tab.assets.set(a.id, a)
      if (base.doc === tab.doc) {
        patchTab(tab.id, { transientBase: null })
        return
      }
      const past = [...tab.past, { label: tab.label, doc: base.doc, selection: base.selection }].slice(-MAX_HISTORY)
      patchTab(tab.id, { past, future: [], label, transientBase: null })
    },

    cancelTransient() {
      const tab = active()
      if (!tab?.transientBase) return
      patchTab(tab.id, { doc: tab.transientBase.doc, selection: tab.transientBase.selection, transientBase: null })
    },

    addAssets(assets) {
      const tab = active()
      if (!tab) return
      for (const a of assets) tab.assets.set(a.id, a)
    },

    undo() {
      const tab = active()
      if (!tab || !tab.past.length) return
      const entry = tab.past[tab.past.length - 1]
      patchTab(tab.id, {
        doc: entry.doc,
        selection: entry.selection.filter((id) => entry.doc.objects.some((o) => o.id === id)),
        past: tab.past.slice(0, -1),
        future: [{ label: tab.label, doc: tab.doc, selection: tab.selection }, ...tab.future],
        label: entry.label,
        region: null,
        transientBase: null,
        editingTextId: null
      })
    },

    redo() {
      const tab = active()
      if (!tab || !tab.future.length) return
      const entry = tab.future[0]
      patchTab(tab.id, {
        doc: entry.doc,
        selection: entry.selection.filter((id) => entry.doc.objects.some((o) => o.id === id)),
        past: [...tab.past, { label: tab.label, doc: tab.doc, selection: tab.selection }],
        future: tab.future.slice(1),
        label: entry.label,
        region: null,
        transientBase: null,
        editingTextId: null
      })
    },

    jumpHistory(index) {
      // index 0..past.length+future.length; past.length is the current state.
      const tab = active()
      if (!tab) return
      const cur = tab.past.length
      let steps = index - cur
      while (steps < 0) {
        get().undo()
        steps++
      }
      while (steps > 0) {
        get().redo()
        steps--
      }
    },

    select(ids, opts = {}) {
      const tab = active()
      if (!tab) return
      const valid = ids.filter((id) => tab.doc.objects.some((o) => o.id === id))
      patchTab(tab.id, { selection: valid, ...(opts.region !== undefined ? { region: opts.region } : {}) })
      // Reflect the first selected object's style in the options bar.
      const first = tab.doc.objects.find((o) => o.id === valid[0])
      if (first) {
        const s = get()
        const patch = optionsFromObject(first)
        // With the highlighter active the object's style is meant for the other tools' slot.
        if (s.stashedOptions) set({ options: { ...s.options, ...patch, ...pickHighlight(s.options) }, stashedOptions: { ...s.stashedOptions, ...pickHighlight(patch) } })
        else set({ options: { ...s.options, ...patch } })
      }
    },

    setRegion(region) {
      const tab = active()
      if (tab) patchTab(tab.id, { region })
    },

    selectedObjects() {
      const tab = active()
      if (!tab) return []
      const set = new Set(tab.selection)
      return tab.doc.objects.filter((o) => set.has(o.id))
    },

    setTool(tool) {
      const s = get()
      if (s.tool === tool) return
      const tab = active()
      // Leaving a region tool drops the region; leaving text editing commits it (the canvas does).
      if (tab && tool !== 'rectSelect' && tool !== 'lasso' && tab.region) patchTab(tab.id, { region: null })
      const was = highlightActive(s.tool, s.previousTool)
      const now = highlightActive(tool, s.tool)
      if (was && !now) {
        // Leaving the highlighter: keep its options, bring back everyone else's.
        set({ tool, previousTool: s.tool, highlightOptions: { ...s.highlightOptions, ...pickHighlight(s.options) }, options: { ...s.options, ...(s.stashedOptions ?? {}) }, stashedOptions: null })
      } else if (!was && now) {
        set({ tool, previousTool: s.tool, stashedOptions: pickHighlight(s.options) as HighlightOptions, options: { ...s.options, ...s.highlightOptions } })
      } else set({ tool, previousTool: s.tool })
    },

    setShapeKind(kind) {
      set({ shapeKind: kind })
      get().setOption('fillMode', get().options.fillMode)
    },

    setOption(key, value, opts) {
      get().setOptions({ [key]: value } as Partial<Options>, opts)
    },

    setOptions(patch, opts = {}) {
      set((s) => ({ options: { ...s.options, ...patch } }))
      if (patch.stroke) get().addRecentColor(patch.stroke)
      if (patch.fill) get().addRecentColor(patch.fill)
      if (opts.apply === false) return
      const tab = active()
      if (!tab || !tab.selection.length) return
      const sel = new Set(tab.selection)
      const current = get().options
      get().commit(labelForOptions(patch), (doc) => {
        let changed = false
        const objects = doc.objects.map((o) => {
          if (!sel.has(o.id)) return o
          const n = applyOptionsToObject(o, patch, current)
          if (n !== o) changed = true
          return n
        })
        return changed ? { ...doc, objects } : null
      })
    },

    swapColors() {
      const o = get().options
      get().setOptions({ stroke: o.fill, fill: o.stroke }, { apply: false })
    },

    addRecentColor(color) {
      set((s) => {
        if (s.recentColors[0] === color) return {}
        return { recentColors: [color, ...s.recentColors.filter((c) => c !== color)].slice(0, 14) }
      })
    },

    setView(id, view) {
      patchTab(id, { view })
    },

    setUi(patch) {
      set((s) => ({ ui: { ...s.ui, ...patch } }))
    },

    openDialog(d) {
      set((s) => ({ ui: { ...s.ui, dialog: d, palette: false } }))
    },

    toast(text, level = 'info') {
      set((s) => ({ ui: { ...s.ui, toast: { text, level, at: Date.now() } } }))
    },

    setTheme(theme) {
      set({ theme })
    },

    setClipboard(c) {
      set({ clipboard: c })
    },

    repaint() {
      set((s) => ({ paintTick: s.paintTick + 1 }))
    }
  }
})

/** The options to persist: the other tools' and the highlighter's, whichever slot is active. */
export function persistedOptions(s: Pick<EditorState, 'options' | 'highlightOptions' | 'stashedOptions'>): { options: Options; highlightOptions: HighlightOptions } {
  if (!s.stashedOptions) return { options: s.options, highlightOptions: s.highlightOptions }
  return { options: { ...s.options, ...s.stashedOptions }, highlightOptions: { ...s.highlightOptions, ...pickHighlight(s.options) } }
}

// ---------------------------------------------------------------------------------------------
// Options <-> objects
// ---------------------------------------------------------------------------------------------

export function optionsFromObject(o: PaintObject): Partial<Options> {
  const out: Partial<Options> = { opacity: o.opacity }
  switch (o.type) {
    case 'stroke':
      out.stroke = o.stroke
      out.strokeWidth = o.strokeWidth
      out.dash = o.dash
      out.brush = o.brush
      if (o.closed) {
        out.fillMode = o.fill ? 'both' : 'outline'
        if (o.fill) out.fill = o.fill
      }
      break
    case 'line':
      out.stroke = o.stroke
      out.strokeWidth = o.strokeWidth
      out.dash = o.dash
      out.headStart = o.headStart
      out.headEnd = o.headEnd
      break
    case 'shape':
      if (o.stroke) out.stroke = o.stroke
      if (o.fill) out.fill = o.fill
      out.strokeWidth = o.strokeWidth
      out.dash = o.dash
      out.radius = o.radius
      out.fillMode = o.stroke && o.fill ? 'both' : o.fill ? 'fill' : 'outline'
      break
    case 'text':
      out.stroke = o.color
      out.fontFamily = o.fontFamily
      out.fontSize = o.fontSize
      out.bold = o.bold
      out.italic = o.italic
      out.underline = o.underline
      out.strike = o.strike
      out.align = o.align
      out.textBackground = !!o.background
      if (o.background) out.fill = o.background
      break
  }
  return out
}

/**
 * Applies option changes to one object; returns the same object when nothing applies. `current`
 * supplies the colours when a change needs one the patch does not carry (turning a fill on).
 */
export function applyOptionsToObject(o: PaintObject, p: Partial<Options>, current: Pick<Options, 'stroke' | 'fill'> = { stroke: '#1d2330', fill: '#ffffff' }): PaintObject {
  let n: PaintObject = o
  const setIf = <T extends PaintObject>(obj: T, patch: Partial<T>): T => {
    for (const k of Object.keys(patch) as (keyof T)[]) if (obj[k] !== patch[k]) return { ...obj, ...patch }
    return obj
  }
  if (p.opacity !== undefined) n = setIf(n, { opacity: p.opacity })
  switch (n.type) {
    case 'stroke': {
      const patch: Partial<typeof n> = {}
      if (p.stroke !== undefined) patch.stroke = p.stroke
      if (p.strokeWidth !== undefined) patch.strokeWidth = p.strokeWidth
      if (p.dash !== undefined) patch.dash = p.dash
      if (p.brush !== undefined) patch.brush = p.brush
      if (n.closed) {
        if (p.fillMode !== undefined) patch.fill = p.fillMode === 'outline' ? null : (p.fill ?? n.fill ?? current.fill)
        if (p.fill !== undefined && n.fill) patch.fill = p.fill
      }
      n = setIf(n, patch)
      break
    }
    case 'line': {
      const patch: Partial<typeof n> = {}
      if (p.stroke !== undefined) patch.stroke = p.stroke
      if (p.strokeWidth !== undefined) patch.strokeWidth = p.strokeWidth
      if (p.dash !== undefined) patch.dash = p.dash
      if (p.headStart !== undefined) patch.headStart = p.headStart
      if (p.headEnd !== undefined) patch.headEnd = p.headEnd
      n = setIf(n, patch)
      break
    }
    case 'shape': {
      const patch: Partial<typeof n> = {}
      if (p.stroke !== undefined && n.stroke) patch.stroke = p.stroke
      if (p.fill !== undefined && n.fill) patch.fill = p.fill
      if (p.strokeWidth !== undefined) patch.strokeWidth = p.strokeWidth
      if (p.dash !== undefined) patch.dash = p.dash
      if (p.radius !== undefined) patch.radius = p.radius
      if (p.fillMode !== undefined) {
        patch.stroke = p.fillMode === 'fill' ? null : (n.stroke ?? p.stroke ?? current.stroke)
        patch.fill = p.fillMode === 'outline' ? null : (n.fill ?? p.fill ?? current.fill)
      }
      n = setIf(n, patch)
      break
    }
    case 'text': {
      const patch: Partial<typeof n> = {}
      if (p.stroke !== undefined) patch.color = p.stroke
      if (p.fontFamily !== undefined) patch.fontFamily = p.fontFamily
      if (p.fontSize !== undefined) patch.fontSize = p.fontSize
      if (p.bold !== undefined) patch.bold = p.bold
      if (p.italic !== undefined) patch.italic = p.italic
      if (p.underline !== undefined) patch.underline = p.underline
      if (p.strike !== undefined) patch.strike = p.strike
      if (p.align !== undefined) patch.align = p.align
      if (p.textBackground !== undefined) patch.background = p.textBackground ? (n.background ?? p.fill ?? current.fill) : null
      if (p.fill !== undefined && n.background) patch.background = p.fill
      const t = setIf(n, patch)
      n = t !== n ? withMeasuredSize(t) : t
      break
    }
    case 'image':
      break
  }
  return n
}

function labelForOptions(p: Partial<Options>): string {
  const keys = Object.keys(p)
  if (keys.length === 1) {
    const k = keys[0] as keyof Options
    const names: Partial<Record<keyof Options, string>> = {
      stroke: 'Change colour',
      fill: 'Change fill colour',
      strokeWidth: 'Change width',
      opacity: 'Change opacity',
      dash: 'Change line style',
      fillMode: 'Change fill',
      headStart: 'Change arrow head',
      headEnd: 'Change arrow head',
      radius: 'Change corner radius',
      fontFamily: 'Change font',
      fontSize: 'Change font size',
      bold: 'Toggle bold',
      italic: 'Toggle italic',
      underline: 'Toggle underline',
      strike: 'Toggle strikethrough',
      align: 'Change alignment',
      textBackground: 'Toggle text background',
      brush: 'Change brush'
    }
    return names[k] ?? 'Change style'
  }
  return 'Change style'
}

// ---------------------------------------------------------------------------------------------
// Selection helpers used by commands and tools
// ---------------------------------------------------------------------------------------------

export const isDirty = (t: DocTab) => t.doc !== t.savedDoc

export function selectionBounds(objs: PaintObject[]): Rect | null {
  if (!objs.length) return null
  return rectUnion(objs.map((o) => worldAABB(o, false)))
}

export function selectionCenter(objs: PaintObject[]): Point {
  if (objs.length === 1) return objectCenter(objs[0])
  return rectCenter(selectionBounds(objs) ?? { x: 0, y: 0, w: 0, h: 0 })
}

/** Rotates every selected object about the selection's centre. */
export function rotateObjects(objs: PaintObject[], angle: number): PaintObject[] {
  const c = selectionCenter(objs)
  return objs.map((o) => rotateObjectAbout(o, c, angle))
}

export function flipObjects(objs: PaintObject[], axis: 'x' | 'y'): PaintObject[] {
  const c = selectionCenter(objs)
  return objs.map((o) => flipObjectAbout(o, c, axis))
}

export function scaleObjects(objs: PaintObject[], sx: number, sy: number, anchor?: Point, scaleStrokes = false): PaintObject[] {
  const a = anchor ?? (selectionBounds(objs) ?? { x: 0, y: 0, w: 0, h: 0 })
  const scaled = scaleObjectsAbout(objs, 'w' in a ? { x: a.x, y: a.y } : a, sx, sy)
  if (!scaleStrokes) return scaled
  const k = Math.sqrt(Math.abs(sx * sy))
  return scaled.map((o) => {
    switch (o.type) {
      case 'stroke':
      case 'line':
        return { ...o, strokeWidth: Math.max(0.5, o.strokeWidth * k) }
      case 'shape':
        return { ...o, strokeWidth: Math.max(0.5, o.strokeWidth * k), radius: o.radius * k }
      default:
        return o
    }
  })
}

/** Replaces objects by id (keeps order), used after transforming a selection. */
export function replaceObjects(doc: PaintDoc, replacements: PaintObject[]): PaintDoc {
  const map = new Map(replacements.map((o) => [o.id, o]))
  return { ...doc, objects: doc.objects.map((o) => map.get(o.id) ?? o) }
}

export { localBounds }

/** A fresh document for the New dialog and the first tab. */
export const defaultDoc = () => emptyDoc(1280, 720, '#ffffff')
