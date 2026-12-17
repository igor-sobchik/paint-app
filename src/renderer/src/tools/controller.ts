// The editor controller: pointer and key handling for every tool, the transient state of a drag,
// and painting of the scene and the overlay (selection frame, handles, marquee, region, grid,
// rulers). It lives outside React; the canvas component wires events in and asks it to draw.

import { create } from 'zustand'
import {
  classifyAgainstRegion,
  dist,
  handlePoint,
  HANDLES,
  hitTest,
  localBounds,
  normalizeRect,
  objectCenter,
  objectsInRect,
  rectCenter,
  rectContainsPoint,
  regionBounds,
  regionPolygon,
  resizeObject,
  rotateObjectAbout,
  scaleObjectsAbout,
  selectionFrame,
  simplifyPoints,
  toLocal,
  topObjectAt,
  toWorld,
  worldOutline,
  type Handle
} from '../model/geometry'
import { eraseTrail, floodFill, pickColor, splitObjectByRegion } from '../model/raster'
import { drawCheckerboard, drawDoc, drawObject, withMeasuredSize } from '../model/render'
import { newId, type Asset, type LineObject, type PaintDoc, type PaintObject, type Point, type Rect, type Region, type ShapeObject, type StrokeObject, type TextObject } from '../model/types'
import { applyOptionsToObject, replaceObjects, useEditor, type DocTab, type Options, type ToolId, type View } from '../store/editor'

export interface PointerInfo {
  screen: Point
  world: Point
  button: number
  buttons: number
  shift: boolean
  alt: boolean
  ctrl: boolean
  pressure: number
}

/** Cursor position for the status bar (its own store so only the status bar re-renders). */
export const useCursor = create<{ pos: Point | null; set: (p: Point | null) => void }>()((set) => ({ pos: null, set: (pos) => set({ pos }) }))

type FrameHandle = Handle | 'rotate'
type Hover =
  | { kind: 'handle'; handle: FrameHandle }
  | { kind: 'lineEnd'; end: 'start' | 'end' | 'bend' }
  | { kind: 'vertex'; index: number }
  | { kind: 'object'; id: string }
  | { kind: 'region' }
  | null

type Drag =
  | { kind: 'move'; start: Point; last: Point; moved: boolean; ids: string[]; duplicated: boolean }
  | { kind: 'resize'; handle: Handle; ids: string[]; base: PaintObject[]; frame: ReturnType<typeof selectionFrame> }
  | { kind: 'rotate'; ids: string[]; base: PaintObject[]; center: Point; startAngle: number; baseRotation: number }
  | { kind: 'lineEnd'; id: string; end: 'start' | 'end' | 'bend'; base: LineObject }
  | { kind: 'vertex'; id: string; index: number; base: StrokeObject }
  | { kind: 'marquee'; start: Point; rect: Rect; additive: boolean }
  | { kind: 'lasso'; points: Point[] }
  | { kind: 'regionRect'; start: Point; rect: Rect }
  | { kind: 'draw'; obj: PaintObject; start: Point; lastPoint: Point }
  | { kind: 'eraser'; points: Point[]; width: number; erased: Set<string> }
  | { kind: 'pan'; startScreen: Point; startView: View }
  | { kind: 'zoomRect'; start: Point; rect: Rect }
  | { kind: 'canvasResize'; edge: CanvasEdge; base: { w: number; h: number }; size: { w: number; h: number }; grab: Point }

/** The canvas resize handles, as in Win 98 Paint: right edge, bottom edge, bottom-right corner. */
export type CanvasEdge = 'e' | 's' | 'se'
const CANVAS_EDGES: CanvasEdge[] = ['e', 's', 'se']
const CANVAS_HANDLE = 7
const MAX_CANVAS = 16384

const HANDLE_PX = 8
const ROTATE_OFFSET = 26
const MOVE_THRESHOLD = 3

export class EditorController {
  canvas: HTMLCanvasElement | null = null
  overlay: HTMLCanvasElement | null = null
  private layer: HTMLCanvasElement | null = null
  width = 0
  height = 0
  dpr = 1
  hover: Hover = null
  /** The canvas resize handle under the pointer. */
  canvasHover: CanvasEdge | null = null
  drag: Drag | null = null
  /** The next canvas size change keeps the view (a handle drag) instead of fitting the canvas. */
  private keepViewOnce = false
  spaceDown = false
  /** Polygon tool: the vertices placed so far and the rubber-band end. */
  polygon: { points: Point[]; cursor: Point } | null = null
  private raf = 0
  private antsOffset = 0
  private antsTimer: number | null = null
  private lastPointer: PointerInfo | null = null
  /** The last pen / eraser trail point in screen px, to thin out samples. */
  private colors = { bg: '#15171c', accent: '#5b9dff', text: '#dfe3ea', panel: '#1b1e24', border: '#3a404c' }
  cursor = 'default'
  onCursorChange: ((c: string) => void) | null = null

  // ------------------------------------------------------------------------------------------
  // Setup
  // ------------------------------------------------------------------------------------------

  attach(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement): void {
    this.canvas = canvas
    this.overlay = overlay
    this.layer = document.createElement('canvas')
    this.readColors()
  }

  readColors(): void {
    const cs = getComputedStyle(document.documentElement)
    const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback
    this.colors = { bg: v('--canvas-area', this.colors.bg), accent: v('--accent', this.colors.accent), text: v('--text', this.colors.text), panel: v('--panel', this.colors.panel), border: v('--border-strong', this.colors.border) }
  }

  resize(width: number, height: number): void {
    const [oldW, oldH] = [this.width, this.height]
    this.width = width
    this.height = height
    // The viewport changed (window maximized or restored, side panel toggled): the point in the
    // middle stays in the middle, and a canvas that fits stays centred.
    const v = this.tab?.view
    if (v && oldW && oldH && (oldW !== width || oldH !== height) && !(v.zoom === 1 && v.panX === 0 && v.panY === 0)) {
      useEditor.getState().setView(this.tab!.id, this.clampView({ zoom: v.zoom, panX: v.panX + (width - oldW) / 2, panY: v.panY + (height - oldH) / 2 }))
    }
    this.dpr = window.devicePixelRatio || 1
    for (const c of [this.canvas, this.overlay, this.layer]) {
      if (!c) continue
      c.width = Math.max(1, Math.round(width * this.dpr))
      c.height = Math.max(1, Math.round(height * this.dpr))
    }
    this.requestDraw()
  }

  get tab(): DocTab | null {
    return useEditor.getState().activeTab()
  }

  get view(): View {
    return this.tab?.view ?? { zoom: 1, panX: 0, panY: 0 }
  }

  setView(view: View): void {
    const tab = this.tab
    if (!tab) return
    useEditor.getState().setView(tab.id, view)
    this.requestDraw()
  }

  screenToWorld(p: Point, view = this.view): Point {
    return { x: (p.x - view.panX) / view.zoom, y: (p.y - view.panY) / view.zoom }
  }

  worldToScreen(p: Point, view = this.view): Point {
    return { x: p.x * view.zoom + view.panX, y: p.y * view.zoom + view.panY }
  }

  /** Hit tolerance in world units: ~6 screen px. */
  get tol(): number {
    return 6 / this.view.zoom
  }

  // ------------------------------------------------------------------------------------------
  // View: zoom and pan
  // ------------------------------------------------------------------------------------------

  zoomTo(zoom: number, aroundScreen?: Point): void {
    const v = this.view
    zoom = Math.max(0.05, Math.min(64, zoom))
    const pivot = aroundScreen ?? { x: this.width / 2, y: this.height / 2 }
    const w = this.screenToWorld(pivot, v)
    this.setView(this.clampView({ zoom, panX: pivot.x - w.x * zoom, panY: pivot.y - w.y * zoom }))
  }

  zoomBy(factor: number, aroundScreen?: Point): void {
    this.zoomTo(this.view.zoom * factor, aroundScreen)
  }

  zoomStep(dir: 1 | -1): void {
    const steps = [0.05, 0.1, 0.125, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64]
    const z = this.view.zoom
    const next = dir > 0 ? steps.find((s) => s > z * 1.001) : [...steps].reverse().find((s) => s < z * 0.999)
    if (next) this.zoomTo(next)
  }

  fit(padding = 40): void {
    const tab = this.tab
    if (!tab || !this.width || !this.height) return
    const zoom = Math.min((this.width - padding * 2) / tab.doc.width, (this.height - padding * 2) / tab.doc.height)
    const z = Math.max(0.05, Math.min(zoom, 8))
    this.setView({ zoom: z, panX: (this.width - tab.doc.width * z) / 2, panY: (this.height - tab.doc.height * z) / 2 })
  }

  zoomActual(): void {
    const tab = this.tab
    if (!tab) return
    const z = 1
    const v = this.view
    const center = this.screenToWorld({ x: this.width / 2, y: this.height / 2 }, v)
    this.setView(this.clampView({ zoom: z, panX: this.width / 2 - center.x * z, panY: this.height / 2 - center.y * z }))
  }

  /** Centres the canvas on each axis where it fits in the viewport (and keeps it otherwise in view). */
  centerView(): void {
    const v = this.tab?.view
    if (!v || !this.width || !this.height) return
    const c = this.clampView(v)
    if (c.panX !== v.panX || c.panY !== v.panY) this.setView(c)
  }

  /** Keeps at least a margin of the canvas in view; centres it when it is smaller than the viewport. */
  clampView(v: View): View {
    const tab = this.tab
    if (!tab) return v
    const cw = tab.doc.width * v.zoom
    const ch = tab.doc.height * v.zoom
    let { panX, panY } = v
    const margin = 48
    if (cw <= this.width - margin * 2) panX = (this.width - cw) / 2
    else panX = Math.min(margin, Math.max(this.width - margin - cw, panX))
    if (ch <= this.height - margin * 2) panY = (this.height - ch) / 2
    else panY = Math.min(margin, Math.max(this.height - margin - ch, panY))
    return { zoom: v.zoom, panX, panY }
  }

  /** Zooms the view so the world rectangle fills the viewport. */
  zoomToRect(r: Rect): void {
    if (r.w < 2 || r.h < 2) return
    const zoom = Math.max(0.05, Math.min(64, Math.min(this.width / r.w, this.height / r.h) * 0.95))
    const c = rectCenter(r)
    this.setView({ zoom, panX: this.width / 2 - c.x * zoom, panY: this.height / 2 - c.y * zoom })
  }

  panBy(dx: number, dy: number): void {
    const v = this.view
    this.setView(this.clampView({ ...v, panX: v.panX + dx, panY: v.panY + dy }))
  }

  wheel(e: WheelEvent): void {
    const rect = this.overlay?.getBoundingClientRect()
    if (!rect) return
    const screen = { x: e.clientX - rect.left, y: e.clientY - rect.top }
    if (e.ctrlKey || e.metaKey) {
      const factor = Math.exp(-e.deltaY * 0.0015)
      this.zoomBy(factor, screen)
    } else if (e.shiftKey) {
      this.panBy(-(e.deltaY || e.deltaX), 0)
    } else {
      this.panBy(-e.deltaX, -e.deltaY)
    }
  }

  /** The visible part of the canvas in world coordinates. */
  visibleWorld(): Rect {
    const a = this.screenToWorld({ x: 0, y: 0 })
    const b = this.screenToWorld({ x: this.width, y: this.height })
    return normalizeRect(a, b)
  }

  // ------------------------------------------------------------------------------------------
  // Pointer handling
  // ------------------------------------------------------------------------------------------

  private pointerInfo(e: PointerEvent | MouseEvent): PointerInfo {
    const rect = this.overlay!.getBoundingClientRect()
    const screen = { x: e.clientX - rect.left, y: e.clientY - rect.top }
    return {
      screen,
      world: this.screenToWorld(screen),
      button: e.button,
      buttons: e.buttons,
      shift: e.shiftKey,
      alt: e.altKey,
      ctrl: e.ctrlKey || e.metaKey,
      pressure: 'pressure' in e ? (e as PointerEvent).pressure : 0.5
    }
  }

  private get state() {
    return useEditor.getState()
  }

  private get tool(): ToolId {
    return this.state.tool
  }

  private get options(): Options {
    return this.state.options
  }

  private get selected(): PaintObject[] {
    return this.state.selectedObjects()
  }

  pointerDown(e: PointerEvent): void {
    const tab = this.tab
    if (!tab) return
    this.overlay?.setPointerCapture(e.pointerId)
    const p = this.pointerInfo(e)
    this.lastPointer = p
    if (tab.editingTextId) return // the text editor handles its own events; a click outside commits (CanvasView)
    // Panning: middle button, or Space with any tool, or the hand tool.
    if (p.button === 1 || this.spaceDown || this.tool === 'hand') {
      this.drag = { kind: 'pan', startScreen: p.screen, startView: this.view }
      this.updateCursor(p)
      return
    }
    if (p.button === 2) {
      // Right button: the picker picks the secondary colour; fill fills with it; others open the menu.
      if (this.tool === 'picker') return this.pick(p, 'fill')
      if (this.tool === 'fill') return this.fillAt(p, this.options.fill)
      return
    }
    if (p.button !== 0) return
    // The canvas resize handles work with every tool.
    const edge = this.canvasHandleAt(p.screen)
    if (edge) {
      const size = { w: tab.doc.width, h: tab.doc.height }
      this.drag = { kind: 'canvasResize', edge, base: size, size: { ...size }, grab: p.world }
      this.updateCursor(p)
      this.requestDraw()
      return
    }
    switch (this.tool) {
      case 'select':
        return this.selectDown(p)
      case 'rectSelect':
      case 'lasso':
        return this.regionDown(p)
      case 'pen':
      case 'highlight':
        return this.penDown(p)
      case 'eraser':
        return this.eraserDown(p)
      case 'fill':
        return this.fillAt(p, this.options.stroke, p.shift)
      case 'picker':
        return this.pick(p, 'stroke')
      case 'text':
        return this.textDown(p)
      case 'line':
      case 'arrow':
        return this.lineDown(p)
      case 'shape':
        return this.shapeDown(p)
      case 'polygon':
        return this.polygonDown(p)
      case 'zoom':
        this.drag = { kind: 'zoomRect', start: p.world, rect: { x: p.world.x, y: p.world.y, w: 0, h: 0 } }
        return
    }
  }

  pointerMove(e: PointerEvent): void {
    const tab = this.tab
    if (!tab) return
    const p = this.pointerInfo(e)
    this.lastPointer = p
    useCursor.getState().set(p.world)
    if (this.drag) {
      // Coalesced events give smoother pen strokes.
      if (this.drag.kind === 'draw' || this.drag.kind === 'eraser' || this.drag.kind === 'lasso') {
        const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
        if (events.length > 1) {
          for (const ce of events) this.dragMove(this.pointerInfo(ce))
          this.requestDraw()
          return
        }
      }
      this.dragMove(p)
    } else {
      this.canvasHover = this.canvasHandleAt(p.screen)
      this.updateHover(p)
      if (this.polygon) {
        this.polygon.cursor = p.shift ? snapAngle(this.polygon.points[this.polygon.points.length - 1], p.world) : p.world
      }
    }
    this.updateCursor(p)
    this.requestDraw()
  }

  pointerUp(e: PointerEvent): void {
    const p = this.pointerInfo(e)
    this.lastPointer = p
    const drag = this.drag
    if (!drag) return
    this.drag = null
    this.dragEnd(drag, p)
    this.updateHover(p)
    this.updateCursor(p)
    this.requestDraw()
  }

  pointerLeave(): void {
    useCursor.getState().set(null)
    if (!this.drag) {
      this.hover = null
      this.requestDraw()
    }
  }

  doubleClick(e: MouseEvent): void {
    const tab = this.tab
    if (!tab) return
    const p = this.pointerInfo(e)
    if (this.tool === 'polygon') {
      this.finishPolygon(false)
      return
    }
    if (this.tool === 'select' || this.tool === 'text') {
      const hit = topObjectAt(tab.doc.objects, p.world, this.tol, tab.assets)
      if (hit?.type === 'text') this.startTextEdit(hit.id)
    }
  }

  // ------------------------------------------------------------------------------------------
  // Select tool
  // ------------------------------------------------------------------------------------------

  /** The frame handle, line handle or vertex under the pointer, if any. */
  private handleAt(p: PointerInfo): Hover {
    const tab = this.tab
    if (!tab) return null
    const sel = this.selected
    if (!sel.length) return null
    const hp = HANDLE_PX / this.view.zoom
    if (sel.length === 1) {
      const o = sel[0]
      if (o.locked) return null
      if (o.type === 'line') {
        const ends: ['start' | 'end' | 'bend', Point][] = [
          ['start', toWorld(o, { x: o.x1, y: o.y1 })],
          ['end', toWorld(o, { x: o.x2, y: o.y2 })],
          ['bend', toWorld(o, this.bendHandle(o))]
        ]
        for (const [end, pt] of ends) if (dist(pt, p.world) <= hp) return { kind: 'lineEnd', end }
        return null
      }
      if (o.type === 'stroke' && !o.smooth && o.points.length <= 200) {
        for (let i = 0; i < o.points.length; i++) if (dist(toWorld(o, o.points[i]), p.world) <= hp) return { kind: 'vertex', index: i }
      }
    }
    const frame = selectionFrame(sel)
    const local = frame.rotation ? toLocal(sel[0], p.world) : p.world
    // Rotation handle above the top centre.
    const rot = this.rotateHandlePoint(frame)
    if (dist(rot, p.world) <= hp) return { kind: 'handle', handle: 'rotate' }
    for (const h of HANDLES) {
      const hpnt = handlePoint(frame.rect, h)
      if (Math.abs(hpnt.x - local.x) <= hp && Math.abs(hpnt.y - local.y) <= hp) return { kind: 'handle', handle: h }
    }
    return null
  }

  private rotateHandlePoint(frame: ReturnType<typeof selectionFrame>): Point {
    const top = { x: frame.rect.x + frame.rect.w / 2, y: frame.rect.y - ROTATE_OFFSET / this.view.zoom }
    if (!frame.rotation) return top
    const sel = this.selected
    return toWorld(sel[0], top)
  }

  private bendHandle(o: LineObject): Point {
    if (o.bend) {
      // The point on the curve at t = 0.5.
      return { x: 0.25 * o.x1 + 0.5 * o.bend.x + 0.25 * o.x2, y: 0.25 * o.y1 + 0.5 * o.bend.y + 0.25 * o.y2 }
    }
    return { x: (o.x1 + o.x2) / 2, y: (o.y1 + o.y2) / 2 }
  }

  private updateHover(p: PointerInfo): void {
    const tab = this.tab
    if (!tab) {
      this.hover = null
      return
    }
    const tool = this.tool
    if (tool === 'select' || tool === 'rectSelect' || tool === 'lasso') {
      const h = this.handleAt(p)
      if (h) return void (this.hover = h)
      if (tool !== 'select') {
        if (tab.region && rectContainsPoint(regionBounds(tab.region), p.world)) return void (this.hover = { kind: 'region' })
        return void (this.hover = null)
      }
      const hit = topObjectAt(tab.doc.objects, p.world, this.tol, tab.assets)
      this.hover = hit ? { kind: 'object', id: hit.id } : null
      return
    }
    if (tool === 'text' || tool === 'fill' || tool === 'eraser') {
      const hit = topObjectAt(tab.doc.objects, p.world, this.tol, tab.assets)
      this.hover = hit && (tool !== 'text' || hit.type === 'text') ? { kind: 'object', id: hit.id } : null
      return
    }
    this.hover = null
  }

  private selectDown(p: PointerInfo): void {
    const tab = this.tab!
    const st = this.state
    const h = this.handleAt(p)
    const sel = this.selected
    if (h?.kind === 'handle') {
      if (h.handle === 'rotate') {
        const frame = selectionFrame(sel)
        const center = frame.rotation ? objectCenter(sel[0]) : rectCenter(frame.rect)
        this.drag = { kind: 'rotate', ids: sel.map((o) => o.id), base: sel, center, startAngle: Math.atan2(p.world.y - center.y, p.world.x - center.x), baseRotation: sel.length === 1 ? sel[0].rotation : 0 }
      } else {
        this.drag = { kind: 'resize', handle: h.handle, ids: sel.map((o) => o.id), base: sel, frame: selectionFrame(sel) }
      }
      return
    }
    if (h?.kind === 'lineEnd') {
      this.drag = { kind: 'lineEnd', id: sel[0].id, end: h.end, base: sel[0] as LineObject }
      return
    }
    if (h?.kind === 'vertex') {
      this.drag = { kind: 'vertex', id: sel[0].id, index: h.index, base: sel[0] as StrokeObject }
      return
    }
    const hit = topObjectAt(tab.doc.objects, p.world, this.tol, tab.assets)
    if (hit) {
      let ids = tab.selection
      if (p.shift || p.ctrl) {
        ids = ids.includes(hit.id) ? ids.filter((id) => id !== hit.id) : [...ids, hit.id]
        st.select(ids)
        if (!ids.includes(hit.id)) return
      } else if (!ids.includes(hit.id)) {
        ids = [hit.id]
        st.select(ids)
      }
      const movable = ids.filter((id) => !tab.doc.objects.find((o) => o.id === id)?.locked)
      this.drag = { kind: 'move', start: p.world, last: p.world, moved: false, ids: movable, duplicated: false }
      return
    }
    // Empty space: marquee (additive with Shift).
    if (!p.shift && !p.ctrl && tab.selection.length) st.select([])
    this.drag = { kind: 'marquee', start: p.world, rect: { x: p.world.x, y: p.world.y, w: 0, h: 0 }, additive: p.shift || p.ctrl }
  }

  // ------------------------------------------------------------------------------------------
  // Region tools (Paint-style rectangle / free-form selection)
  // ------------------------------------------------------------------------------------------

  private regionDown(p: PointerInfo): void {
    const tab = this.tab!
    const st = this.state
    const h = this.handleAt(p)
    const sel = this.selected
    if (h?.kind === 'handle' && sel.length) {
      if (h.handle === 'rotate') {
        const frame = selectionFrame(sel)
        const center = frame.rotation ? objectCenter(sel[0]) : rectCenter(frame.rect)
        this.drag = { kind: 'rotate', ids: sel.map((o) => o.id), base: sel, center, startAngle: Math.atan2(p.world.y - center.y, p.world.x - center.x), baseRotation: sel.length === 1 ? sel[0].rotation : 0 }
      } else this.drag = { kind: 'resize', handle: h.handle, ids: sel.map((o) => o.id), base: sel, frame: selectionFrame(sel) }
      return
    }
    // Inside the region: move the selected pieces (and the region).
    if (tab.region && this.pointInRegion(tab.region, p.world) && tab.selection.length) {
      this.drag = { kind: 'move', start: p.world, last: p.world, moved: false, ids: tab.selection, duplicated: false }
      return
    }
    // A new region.
    if (tab.selection.length || tab.region) st.select([], { region: null })
    if (this.tool === 'rectSelect') this.drag = { kind: 'regionRect', start: p.world, rect: { x: p.world.x, y: p.world.y, w: 0, h: 0 } }
    else this.drag = { kind: 'lasso', points: [p.world] }
  }

  private pointInRegion(r: Region, p: Point): boolean {
    return r.kind === 'rect' ? rectContainsPoint(r.rect, p) : rectContainsPoint(regionBounds(r), p)
  }

  /** Turns a drawn region into a selection: whole objects inside, pieces cut from the ones it crosses. */
  liftRegion(region: Region): void {
    const tab = this.tab
    if (!tab) return
    const st = this.state
    const snapped: Region = region.kind === 'rect' ? { kind: 'rect', rect: snapRect(region.rect) } : region
    const b = regionBounds(snapped)
    if (b.w < 1 || b.h < 1) {
      st.select([], { region: null })
      return
    }
    const newAssets: Asset[] = []
    const selected: string[] = []
    let changed = false
    const objects: PaintObject[] = []
    for (const o of tab.doc.objects) {
      if (o.hidden || o.locked) {
        objects.push(o)
        continue
      }
      const rel = classifyAgainstRegion(o, snapped, tab.assets)
      if (rel === 'inside') {
        selected.push(o.id)
        objects.push(o)
      } else if (rel === 'partial') {
        const { inside, outside, assets } = splitObjectByRegion(o, snapped, tab.assets)
        newAssets.push(...assets)
        changed = true
        if (outside) objects.push(outside)
        if (inside) {
          objects.push(inside)
          selected.push(inside.id)
        }
      } else objects.push(o)
    }
    if (changed) {
      st.commit('Select region', (doc) => ({ ...doc, objects }), { selection: selected, assets: newAssets })
      st.setRegion(snapped)
    } else {
      st.select(selected, { region: snapped })
    }
  }

  // ------------------------------------------------------------------------------------------
  // Drawing tools
  // ------------------------------------------------------------------------------------------

  private baseObject() {
    return { id: newId(), rotation: 0, flipX: false, flipY: false, opacity: this.options.opacity }
  }

  private penDown(p: PointerInfo): void {
    const o = this.options
    const obj: StrokeObject = {
      ...this.baseObject(),
      type: 'stroke',
      points: [p.world],
      stroke: o.stroke,
      strokeWidth: o.strokeWidth,
      brush: o.brush,
      smooth: o.brush !== 'calligraphy',
      closed: false,
      fill: null,
      dash: o.brush === 'pen' ? o.dash : 'solid',
      seed: o.brush === 'spray' ? Math.floor(Math.random() * 1e9) : undefined
    }
    this.drag = { kind: 'draw', obj, start: p.world, lastPoint: p.world }
  }

  private eraserDown(p: PointerInfo): void {
    const tab = this.tab!
    const width = this.options.eraserSize
    if (this.options.eraserMode === 'object') {
      const erased = new Set<string>()
      const hit = topObjectAt(tab.doc.objects, p.world, width / 2 / this.view.zoom, tab.assets)
      if (hit) erased.add(hit.id)
      this.drag = { kind: 'eraser', points: [p.world], width, erased }
      this.previewObjectErase(erased)
      return
    }
    this.drag = { kind: 'eraser', points: [p.world], width: width / this.view.zoom, erased: new Set() }
  }

  private previewObjectErase(erased: Set<string>): void {
    if (!erased.size) return
    this.state.preview((doc) => ({ ...doc, objects: doc.objects.map((o) => (erased.has(o.id) && !o.hidden ? { ...o, hidden: true } : o)) }))
  }

  private fillAt(p: PointerInfo, color: string, shapeOnly = false): void {
    const tab = this.tab!
    const st = this.state
    const hit = topObjectAt(tab.doc.objects, p.world, 0, tab.assets)
    // A click inside a vector object recolours it (its fill, or the line colour); Shift forces that.
    if (hit && (shapeOnly || hit.type !== 'image')) {
      st.commit('Fill object', (doc) =>
        replaceObjects(doc, [
          hit.type === 'shape' || (hit.type === 'stroke' && hit.closed)
            ? ({ ...hit, fill: color } as PaintObject)
            : hit.type === 'text'
              ? { ...hit, color }
              : applyOptionsToObject(hit, { stroke: color })
        ])
      )
      st.addRecentColor(color)
      return
    }
    if (hit && !shapeOnly && hit.type === 'image') {
      // Fall through to the flood fill on the flattened pixels.
    }
    st.setUi({ busy: 'Filling' })
    requestAnimationFrame(() => {
      try {
        const res = floodFill(tab.doc, tab.assets, p.world, color, this.options.fillTolerance)
        if (res) st.commit('Fill', (doc) => ({ ...doc, objects: [...doc.objects, res.object] }), { selection: [], assets: [res.asset] })
        st.addRecentColor(color)
      } finally {
        st.setUi({ busy: null })
      }
    })
  }

  private pick(p: PointerInfo, which: 'stroke' | 'fill'): void {
    const tab = this.tab!
    const st = this.state
    const color = pickColor(tab.doc, tab.assets, p.world)
    if (color) {
      st.setOption(which, color, { apply: false })
      st.toast(`${which === 'stroke' ? 'Colour' : 'Secondary colour'} ${color}`)
    }
    if (!p.shift) st.setTool(st.previousTool === 'picker' ? 'pen' : st.previousTool)
  }

  private textDown(p: PointerInfo): void {
    const tab = this.tab!
    const hit = topObjectAt(tab.doc.objects, p.world, this.tol, tab.assets)
    if (hit?.type === 'text') return this.startTextEdit(hit.id)
    this.startNewText(p.world)
  }

  startTextEdit(id: string): void {
    const tab = this.tab
    if (!tab) return
    this.state.select([id])
    this.state.updateTab(tab.id, { editingTextId: id })
    this.requestDraw()
  }

  startNewText(at: Point): void {
    const tab = this.tab
    if (!tab) return
    const o = this.options
    const t: TextObject = withMeasuredSize({
      ...this.baseObject(),
      type: 'text',
      x: Math.round(at.x),
      y: Math.round(at.y - (o.fontSize * 1.25) / 2),
      w: 0,
      h: 0,
      text: '',
      fontFamily: o.fontFamily,
      fontSize: o.fontSize,
      bold: o.bold,
      italic: o.italic,
      underline: o.underline,
      strike: o.strike,
      align: o.align,
      color: o.stroke,
      background: o.textBackground ? o.fill : null
    })
    // The object is added to the document only when the editor commits non-empty text.
    this.state.preview((doc) => ({ ...doc, objects: [...doc.objects, t] }), [t.id])
    this.state.updateTab(tab.id, { editingTextId: t.id })
  }

  /** The text editor finished: keep the text (new or edited) or drop an empty new one. */
  finishTextEdit(id: string, text: string, cancel = false): void {
    const tab = this.tab
    if (!tab) return
    const st = this.state
    st.updateTab(tab.id, { editingTextId: null })
    const live = tab.doc.objects.find((o) => o.id === id) as TextObject | undefined
    const base = tab.transientBase
    // While typing, the editor previews every change; the base holds the document before the edit.
    const baseObj = base?.doc.objects.find((o) => o.id === id) as TextObject | undefined
    const isNew = !!base && !baseObj
    const original = baseObj ?? live
    if (!live) {
      if (base) st.cancelTransient()
      return
    }
    if (cancel || !text.trim()) {
      if (base) st.cancelTransient()
      if (!isNew && !text.trim() && !cancel) st.commit('Delete text', (doc) => ({ ...doc, objects: doc.objects.filter((o) => o.id !== id) }), { selection: [] })
      this.requestDraw()
      return
    }
    if (!isNew && original && original.text === text) {
      // Nothing changed: no history step.
      if (base) st.cancelTransient()
      this.requestDraw()
      return
    }
    st.preview((doc) => replaceObjects(doc, [withMeasuredSize({ ...live, text })]), [id])
    st.commitTransient(isNew ? 'Add text' : 'Edit text')
    this.requestDraw()
  }

  private lineDown(p: PointerInfo): void {
    const o = this.options
    const arrow = this.tool === 'arrow'
    const obj: LineObject = {
      ...this.baseObject(),
      type: 'line',
      x1: p.world.x,
      y1: p.world.y,
      x2: p.world.x,
      y2: p.world.y,
      bend: null,
      stroke: o.stroke,
      strokeWidth: o.strokeWidth,
      dash: o.dash,
      headStart: arrow ? o.headStart : 'none',
      headEnd: arrow ? (o.headEnd === 'none' ? 'arrow' : o.headEnd) : 'none'
    }
    this.drag = { kind: 'draw', obj, start: p.world, lastPoint: p.world }
  }

  private shapeDown(p: PointerInfo): void {
    const o = this.options
    const kind = this.state.shapeKind
    const obj: ShapeObject = {
      ...this.baseObject(),
      type: 'shape',
      kind,
      x: p.world.x,
      y: p.world.y,
      w: 0,
      h: 0,
      stroke: o.fillMode === 'fill' ? null : o.stroke,
      strokeWidth: o.strokeWidth,
      fill: o.fillMode === 'outline' ? null : o.fill,
      dash: o.dash,
      radius: o.radius
    }
    this.drag = { kind: 'draw', obj, start: p.world, lastPoint: p.world }
  }

  private polygonDown(p: PointerInfo): void {
    const pt = p.world
    if (!this.polygon) {
      this.polygon = { points: [pt], cursor: pt }
      return
    }
    const first = this.polygon.points[0]
    if (this.polygon.points.length >= 3 && dist(first, pt) <= this.tol * 1.5) {
      this.finishPolygon(true)
      return
    }
    const last = this.polygon.points[this.polygon.points.length - 1]
    const next = p.shift ? snapAngle(last, pt) : pt
    if (dist(last, next) >= 0.5) this.polygon.points.push(next)
    this.polygon.cursor = next
  }

  finishPolygon(close: boolean): void {
    const poly = this.polygon
    this.polygon = null
    if (!poly || poly.points.length < 2) return void this.requestDraw()
    const o = this.options
    const closed = close || o.fillMode !== 'outline'
    const obj: StrokeObject = {
      ...this.baseObject(),
      type: 'stroke',
      points: poly.points,
      stroke: o.stroke,
      strokeWidth: o.strokeWidth,
      brush: 'pen',
      smooth: false,
      closed,
      fill: closed && o.fillMode !== 'outline' ? o.fill : null,
      dash: o.dash
    }
    this.state.commit('Draw polygon', (doc) => ({ ...doc, objects: [...doc.objects, obj] }), { selection: [] })
    this.requestDraw()
  }

  cancelPolygon(): void {
    this.polygon = null
    this.requestDraw()
  }

  // ------------------------------------------------------------------------------------------
  // Drag updates
  // ------------------------------------------------------------------------------------------

  private dragMove(p: PointerInfo): void {
    const d = this.drag
    const tab = this.tab
    if (!d || !tab) return
    const st = this.state
    switch (d.kind) {
      case 'canvasResize': {
        const { w: w0, h: h0 } = d.base
        // By how far the pointer moved (the handle sits a few px outside the edge: no jump).
        let w = d.edge === 's' ? w0 : Math.round(w0 + p.world.x - d.grab.x)
        let h = d.edge === 'e' ? h0 : Math.round(h0 + p.world.y - d.grab.y)
        if (d.edge === 'se' && p.shift && w0 > 0 && h0 > 0) {
          // Shift keeps the proportions of the canvas.
          const k = Math.max(w / w0, h / h0)
          w = Math.round(w0 * k)
          h = Math.round(h0 * k)
        }
        d.size = { w: Math.max(1, Math.min(MAX_CANVAS, w)), h: Math.max(1, Math.min(MAX_CANVAS, h)) }
        return
      }
      case 'pan': {
        const v = d.startView
        this.setView(this.clampView({ ...v, panX: v.panX + (p.screen.x - d.startScreen.x), panY: v.panY + (p.screen.y - d.startScreen.y) }))
        return
      }
      case 'move': {
        if (!d.moved) {
          const ds = dist(this.worldToScreen(d.start), p.screen)
          if (ds < MOVE_THRESHOLD) return
          d.moved = true
          if (p.alt && !d.duplicated) {
            // Alt+drag: move a copy, leave the originals.
            d.duplicated = true
            const copies = this.selected.map((o) => ({ ...o, id: newId() }))
            const idMap = new Map(this.selected.map((o, i) => [o.id, copies[i].id]))
            d.ids = d.ids.map((id) => idMap.get(id) ?? id)
            st.preview((doc) => ({ ...doc, objects: [...doc.objects, ...copies] }), copies.map((c) => c.id))
          }
        }
        let target = p.world
        if (p.shift) {
          // Constrain to the dominant axis.
          const dx = target.x - d.start.x
          const dy = target.y - d.start.y
          target = Math.abs(dx) > Math.abs(dy) ? { x: target.x, y: d.start.y } : { x: d.start.x, y: target.y }
        }
        const dx = target.x - d.last.x
        const dy = target.y - d.last.y
        if (!dx && !dy) return
        d.last = target
        const ids = new Set(d.ids)
        st.preview((doc) => ({ ...doc, objects: doc.objects.map((o) => (ids.has(o.id) ? translate(o, dx, dy) : o)) }))
        if (tab.region) st.setRegion(translateRegion(tab.region, dx, dy))
        return
      }
      case 'resize': {
        const ids = new Set(d.ids)
        let updated: PaintObject[]
        if (d.base.length === 1) {
          updated = [resizeObject(d.base[0], d.handle, p.world, { keepAspect: p.shift, fromCenter: p.alt })]
        } else {
          // Group: scale about the opposite corner (or the centre) of the group frame.
          const from = d.frame.rect
          const to = resizeRectForGroup(from, d.handle, p.world, p.shift, p.alt)
          const anchor = p.alt ? rectCenter(from) : handlePoint(from, oppositeOf(d.handle))
          const sx = from.w ? to.w / from.w : 1
          const sy = from.h ? to.h / from.h : 1
          updated = scaleObjectsAbout(d.base, anchor, sx, sy)
        }
        st.preview((doc) => ({ ...doc, objects: doc.objects.map((o) => (ids.has(o.id) ? (updated.find((u) => u.id === o.id) ?? o) : o)) }))
        if (tab.region && updated.length) {
          const b0 = selectionFrame(d.base).rect
          const b1 = selectionFrame(updated).rect
          st.setRegion(scaleRegion(tab.region, b0, b1))
        }
        return
      }
      case 'rotate': {
        let angle = Math.atan2(p.world.y - d.center.y, p.world.x - d.center.x) - d.startAngle
        if (p.shift) {
          const step = Math.PI / 12
          const total = d.baseRotation + angle
          angle = Math.round(total / step) * step - d.baseRotation
        }
        const ids = new Set(d.ids)
        const rotated = d.base.map((o) => rotateObjectAbout(o, d.center, angle))
        st.preview((doc) => ({ ...doc, objects: doc.objects.map((o) => (ids.has(o.id) ? (rotated.find((u) => u.id === o.id) ?? o) : o)) }))
        return
      }
      case 'lineEnd': {
        const base = d.base
        const local = toLocal(base, p.world)
        let next: LineObject
        if (d.end === 'bend') {
          // Control point so the curve passes through the dragged point at t = 0.5.
          const mid = local
          const bend = { x: 2 * mid.x - 0.5 * (base.x1 + base.x2), y: 2 * mid.y - 0.5 * (base.y1 + base.y2) }
          const straightMid = { x: (base.x1 + base.x2) / 2, y: (base.y1 + base.y2) / 2 }
          next = { ...base, bend: dist(mid, straightMid) < 1.5 ? null : bend }
        } else {
          let pt = local
          if (p.shift) pt = snapAngle(d.end === 'start' ? { x: base.x2, y: base.y2 } : { x: base.x1, y: base.y1 }, local)
          next = d.end === 'start' ? { ...base, x1: pt.x, y1: pt.y } : { ...base, x2: pt.x, y2: pt.y }
        }
        st.preview((doc) => replaceObjects(doc, [next]))
        return
      }
      case 'vertex': {
        const base = d.base
        const local = toLocal(base, p.world)
        const points = base.points.map((pt, i) => (i === d.index ? local : pt))
        st.preview((doc) => replaceObjects(doc, [{ ...base, points }]))
        return
      }
      case 'marquee':
      case 'regionRect':
      case 'zoomRect':
        d.rect = normalizeRect(d.start, p.shift && d.kind === 'regionRect' ? squareEnd(d.start, p.world) : p.world)
        return
      case 'lasso':
        if (dist(d.points[d.points.length - 1], p.world) >= 1 / this.view.zoom) d.points.push(p.world)
        return
      case 'draw':
        this.drawMove(d, p)
        return
      case 'eraser': {
        const last = d.points[d.points.length - 1]
        if (dist(last, p.world) < 0.5 / this.view.zoom) return
        d.points.push(p.world)
        if (this.options.eraserMode === 'object') {
          const hit = topObjectAt(tab.doc.objects, p.world, d.width / 2 / this.view.zoom, tab.assets)
          if (hit && !d.erased.has(hit.id)) {
            d.erased.add(hit.id)
            this.previewObjectErase(d.erased)
          }
        }
        return
      }
    }
  }

  private drawMove(d: Extract<Drag, { kind: 'draw' }>, p: PointerInfo): void {
    const obj = d.obj
    switch (obj.type) {
      case 'stroke': {
        if (p.shift) {
          // Straight line from the start.
          obj.points = [d.start, p.world]
        } else {
          if (obj.points.length === 2 && obj.points[0] === d.start && d.lastPoint !== obj.points[1]) obj.points = [d.start]
          const last = obj.points[obj.points.length - 1]
          if (dist(last, p.world) >= 0.75 / this.view.zoom) obj.points.push(p.world)
        }
        d.lastPoint = p.world
        return
      }
      case 'line': {
        const end = p.shift ? snapAngle(d.start, p.world) : p.world
        obj.x2 = end.x
        obj.y2 = end.y
        return
      }
      case 'shape': {
        let r = normalizeRect(d.start, p.shift ? squareEnd(d.start, p.world) : p.world)
        if (p.alt) {
          // From the centre: the start point is the middle of the shape.
          const hw = Math.abs(p.world.x - d.start.x)
          const hh = p.shift ? hw : Math.abs(p.world.y - d.start.y)
          r = { x: d.start.x - hw, y: d.start.y - hh, w: hw * 2, h: hh * 2 }
        }
        obj.x = r.x
        obj.y = r.y
        obj.w = r.w
        obj.h = r.h
        return
      }
    }
  }

  private dragEnd(d: Drag, p: PointerInfo): void {
    const tab = this.tab
    if (!tab) return
    const st = this.state
    switch (d.kind) {
      case 'canvasResize': {
        const { w, h } = d.size
        if (w === tab.doc.width && h === tab.doc.height) return
        // Win 98 style: the picture stays at the top-left and the zoom stays; the canvas is centred
        // again (no fit to the window).
        this.keepViewOnce = true
        st.commit('Canvas size', (doc) => ({ ...doc, width: w, height: h }))
        return
      }
      case 'pan':
        return
      case 'move':
        if (d.moved) st.commitTransient(d.duplicated ? 'Duplicate' : d.ids.length > 1 ? `Move ${d.ids.length} objects` : 'Move')
        else if (tab.transientBase) st.cancelTransient()
        return
      case 'resize':
        st.commitTransient('Resize')
        return
      case 'rotate':
        st.commitTransient('Rotate')
        return
      case 'lineEnd':
        st.commitTransient(d.end === 'bend' ? 'Bend line' : 'Edit line')
        return
      case 'vertex':
        st.commitTransient('Move point')
        return
      case 'marquee': {
        if (d.rect.w < 1 && d.rect.h < 1) return
        const hits = objectsInRect(tab.doc.objects, d.rect).map((o) => o.id)
        st.select(d.additive ? [...new Set([...tab.selection, ...hits])] : hits)
        return
      }
      case 'regionRect':
        if (d.rect.w < 1 || d.rect.h < 1) return void st.select([], { region: null })
        this.liftRegion({ kind: 'rect', rect: d.rect })
        return
      case 'lasso':
        if (d.points.length < 3) return void st.select([], { region: null })
        this.liftRegion({ kind: 'lasso', points: simplifyPoints(d.points, 0.5 / this.view.zoom) })
        return
      case 'zoomRect':
        if (d.rect.w > 4 / this.view.zoom && d.rect.h > 4 / this.view.zoom) this.zoomToRect(d.rect)
        else this.zoomBy(p.alt ? 0.5 : 2, p.screen)
        return
      case 'draw':
        return this.finishDraw(d)
      case 'eraser': {
        if (this.options.eraserMode === 'object') {
          if (!d.erased.size) return void (tab.transientBase && st.cancelTransient())
          const erased = d.erased
          st.preview((doc) => ({ ...doc, objects: doc.objects.filter((o) => !erased.has(o.id)) }))
          st.commitTransient(`Erase ${erased.size} object${erased.size > 1 ? 's' : ''}`)
          return
        }
        const res = eraseTrail(tab.doc.objects, d.points, d.width, tab.assets)
        if (!res.touched) return
        st.commit('Erase', (doc) => ({ ...doc, objects: res.objects }), { assets: res.assets, selection: [] })
        return
      }
    }
  }

  private finishDraw(d: Extract<Drag, { kind: 'draw' }>): void {
    const st = this.state
    let obj = d.obj
    switch (obj.type) {
      case 'stroke': {
        if (obj.points.length > 2 && obj.brush !== 'spray') obj = { ...obj, points: simplifyPoints(obj.points, 0.35 / this.view.zoom) }
        st.commit('Draw', (doc) => ({ ...doc, objects: [...doc.objects, obj] }), { selection: [] })
        return
      }
      case 'line': {
        if (dist({ x: obj.x1, y: obj.y1 }, { x: obj.x2, y: obj.y2 }) < 2 / this.view.zoom) return
        st.commit(this.tool === 'arrow' ? 'Draw arrow' : 'Draw line', (doc) => ({ ...doc, objects: [...doc.objects, obj] }), { selection: [] })
        return
      }
      case 'shape': {
        if (obj.w < 2 / this.view.zoom || obj.h < 2 / this.view.zoom) return
        st.commit('Draw shape', (doc) => ({ ...doc, objects: [...doc.objects, obj] }), { selection: [] })
        return
      }
    }
  }

  /** Cancels whatever is in progress (Escape). Returns true when something was cancelled. */
  cancel(): boolean {
    const tab = this.tab
    if (this.polygon) {
      this.cancelPolygon()
      return true
    }
    if (this.drag) {
      const d = this.drag
      this.drag = null
      // (A canvas resize changed nothing yet: dropping the drag cancels it.)
      if (d.kind === 'move' || d.kind === 'resize' || d.kind === 'rotate' || d.kind === 'lineEnd' || d.kind === 'vertex' || d.kind === 'eraser') this.state.cancelTransient()
      this.requestDraw()
      return true
    }
    if (tab?.region || tab?.selection.length) {
      this.state.select([], { region: null })
      this.requestDraw()
      return true
    }
    return false
  }

  /** Arrow keys move the selection by 1 px (10 with Shift). */
  nudge(dx: number, dy: number): void {
    const tab = this.tab
    if (!tab || !tab.selection.length) return
    const ids = new Set(tab.selection)
    this.state.commit('Move', (doc) => ({ ...doc, objects: doc.objects.map((o) => (ids.has(o.id) && !o.locked ? translate(o, dx, dy) : o)) }))
    if (tab.region) this.state.setRegion(translateRegion(tab.region, dx, dy))
  }

  // ------------------------------------------------------------------------------------------
  // Cursor
  // ------------------------------------------------------------------------------------------

  private updateCursor(p: PointerInfo): void {
    let c = 'default'
    const tool = this.tool
    const d = this.drag
    if (d?.kind === 'pan' || this.spaceDown || tool === 'hand') c = d?.kind === 'pan' ? 'grabbing' : 'grab'
    else if (tool === 'pen' || tool === 'highlight' || tool === 'line' || tool === 'arrow' || tool === 'shape' || tool === 'polygon' || tool === 'rectSelect' || tool === 'lasso') c = 'crosshair'
    else if (tool === 'eraser') c = 'none'
    else if (tool === 'text') c = 'text'
    else if (tool === 'zoom') c = p.alt ? 'zoom-out' : 'zoom-in'
    else if (tool === 'fill' || tool === 'picker') c = 'crosshair'
    if (tool === 'select' || tool === 'rectSelect' || tool === 'lasso') {
      const h = d ? null : this.hover
      const activeHandle = d?.kind === 'resize' ? d.handle : d?.kind === 'rotate' ? 'rotate' : h?.kind === 'handle' ? h.handle : null
      if (activeHandle) c = activeHandle === 'rotate' ? 'alias' : this.resizeCursor(activeHandle)
      else if (d?.kind === 'move') c = 'move'
      else if (h?.kind === 'lineEnd' || h?.kind === 'vertex') c = 'pointer'
      else if (h?.kind === 'object' || h?.kind === 'region') c = 'move'
      else if (tool === 'select') c = 'default'
    }
    const canvasEdge = d?.kind === 'canvasResize' ? d.edge : d ? null : this.canvasHover
    if (canvasEdge) c = canvasEdge === 'e' ? 'ew-resize' : canvasEdge === 's' ? 'ns-resize' : 'nwse-resize'
    if (c !== this.cursor) {
      this.cursor = c
      this.onCursorChange?.(c)
    }
  }

  // ------------------------------------------------------------------------------------------
  // Canvas resize handles
  // ------------------------------------------------------------------------------------------

  /** Screen positions of the handles, just outside the canvas (for a size, during a drag). */
  private canvasHandlePoints(tab: DocTab, size = { w: tab.doc.width, h: tab.doc.height }): Record<CanvasEdge, Point> {
    const v = tab.view
    const right = v.panX + size.w * v.zoom
    const bottom = v.panY + size.h * v.zoom
    const off = CANVAS_HANDLE / 2 + 1
    return {
      e: { x: right + off, y: v.panY + (size.h * v.zoom) / 2 },
      s: { x: v.panX + (size.w * v.zoom) / 2, y: bottom + off },
      se: { x: right + off, y: bottom + off }
    }
  }

  canvasHandleAt(screen: Point): CanvasEdge | null {
    const tab = this.tab
    if (!tab || tab.editingTextId) return null
    const pts = this.canvasHandlePoints(tab)
    const reach = CANVAS_HANDLE / 2 + 3
    // The corner first: it overlaps nothing else and is the one people aim for.
    for (const edge of ['se', 'e', 's'] as CanvasEdge[]) {
      const pt = pts[edge]
      if (Math.abs(pt.x - screen.x) <= reach && Math.abs(pt.y - screen.y) <= reach) return edge
    }
    return null
  }

  /** Whether the last canvas size change came from a handle drag (the view should stay put). */
  consumeKeepView(): boolean {
    const k = this.keepViewOnce
    this.keepViewOnce = false
    return k
  }

  private drawCanvasHandles(ctx: CanvasRenderingContext2D, tab: DocTab): void {
    const d = this.drag?.kind === 'canvasResize' ? this.drag : null
    const v = tab.view
    ctx.save()
    if (d) {
      // Win 98: a dotted outline of the new size and the size next to it.
      const w = d.size.w * v.zoom
      const h = d.size.h * v.zoom
      ctx.strokeStyle = '#000'
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      ctx.strokeRect(Math.round(v.panX) + 0.5, Math.round(v.panY) + 0.5, Math.round(w), Math.round(h))
      ctx.strokeStyle = '#fff'
      ctx.lineDashOffset = 4
      ctx.strokeRect(Math.round(v.panX) + 0.5, Math.round(v.panY) + 0.5, Math.round(w), Math.round(h))
      ctx.setLineDash([])
      const label = `${d.size.w} × ${d.size.h}`
      ctx.font = '12px "Segoe UI", sans-serif'
      const tw = ctx.measureText(label).width + 12
      const lx = Math.min(this.width - tw - 4, v.panX + w + 10)
      const ly = Math.min(this.height - 26, v.panY + h + 10)
      ctx.fillStyle = this.colors.panel
      ctx.strokeStyle = this.colors.border
      ctx.beginPath()
      ctx.roundRect(lx, ly, tw, 22, 5)
      ctx.fill()
      ctx.stroke()
      ctx.fillStyle = this.colors.text
      ctx.textBaseline = 'middle'
      ctx.fillText(label, lx + 6, ly + 11)
    }
    const pts = this.canvasHandlePoints(tab, d?.size)
    for (const edge of CANVAS_EDGES) {
      const pt = pts[edge]
      const active = d ? d.edge === edge : this.canvasHover === edge
      const s = active ? CANVAS_HANDLE + 2 : CANVAS_HANDLE
      ctx.fillStyle = this.colors.accent
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1
      ctx.fillRect(Math.round(pt.x - s / 2), Math.round(pt.y - s / 2), s, s)
      ctx.strokeRect(Math.round(pt.x - s / 2) + 0.5, Math.round(pt.y - s / 2) + 0.5, s - 1, s - 1)
    }
    ctx.restore()
  }

  private resizeCursor(h: Handle): string {
    const sel = this.selected
    const rotation = sel.length === 1 ? sel[0].rotation : 0
    const base: Record<Handle, number> = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 }
    let deg = (base[h] + (rotation * 180) / Math.PI) % 360
    if (deg < 0) deg += 360
    const idx = Math.round(deg / 45) % 8
    return ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'][idx]
  }

  // ------------------------------------------------------------------------------------------
  // Painting
  // ------------------------------------------------------------------------------------------

  requestDraw(): void {
    if (this.raf) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.draw()
    })
  }

  private sceneCache: { key: string; canvas: HTMLCanvasElement } | null = null

  private sceneKey(tab: DocTab, v: View): string {
    return `${tab.id}:${v.zoom}:${v.panX}:${v.panY}:${this.width}x${this.height}:${this.dpr}:${tab.doc.width}x${tab.doc.height}:${tab.doc.background}:${tab.editingTextId ?? ''}`
  }

  private docRef: PaintDoc | null = null

  draw(): void {
    const canvas = this.canvas
    const overlay = this.overlay
    const layer = this.layer
    if (!canvas || !overlay || !layer) return
    const tab = this.tab
    const ctx = canvas.getContext('2d')!
    const dpr = this.dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = this.colors.bg
    ctx.fillRect(0, 0, this.width, this.height)
    const octx = overlay.getContext('2d')!
    octx.setTransform(dpr, 0, 0, dpr, 0, 0)
    octx.clearRect(0, 0, this.width, this.height)
    if (!tab) return
    const v = tab.view
    const doc = tab.doc
    const cw = doc.width * v.zoom
    const ch = doc.height * v.zoom
    const canvasRect = { x: v.panX, y: v.panY, w: cw, h: ch }

    // Shadow and background.
    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.35)'
    ctx.shadowBlur = 18
    ctx.shadowOffsetY = 4
    ctx.fillStyle = doc.background ?? '#888'
    ctx.fillRect(canvasRect.x, canvasRect.y, canvasRect.w, canvasRect.h)
    ctx.restore()
    if (!doc.background) drawCheckerboard(ctx, canvasRect, 8, '#fff', '#cfd3da')

    // Objects layer (so an eraser trail can be previewed with destination-out).
    const lctx = layer.getContext('2d')!
    const key = this.sceneKey(tab, v)
    const drag = this.drag
    const staticOnly = drag?.kind === 'draw' || drag?.kind === 'eraser' || drag?.kind === 'lasso' || drag?.kind === 'regionRect' || drag?.kind === 'marquee' || drag?.kind === 'zoomRect'
    const cacheOk = staticOnly && this.sceneCache && this.sceneCache.key === key && this.docRef === doc
    lctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    lctx.clearRect(0, 0, this.width, this.height)
    if (cacheOk) {
      lctx.setTransform(1, 0, 0, 1, 0, 0)
      lctx.drawImage(this.sceneCache!.canvas, 0, 0)
      lctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    } else {
      lctx.save()
      lctx.beginPath()
      lctx.rect(canvasRect.x, canvasRect.y, canvasRect.w, canvasRect.h)
      lctx.clip()
      lctx.translate(v.panX, v.panY)
      lctx.scale(v.zoom, v.zoom)
      // The text being edited is shown by the in-place editor only; drawing it here as well
      // doubles it (the two renderings never line up exactly, which looks like a shadow).
      drawDoc(lctx, doc, tab.assets, { background: false, skip: tab.editingTextId ? new Set([tab.editingTextId]) : undefined })
      lctx.restore()
      if (staticOnly) {
        const cache = this.sceneCache?.canvas ?? document.createElement('canvas')
        cache.width = layer.width
        cache.height = layer.height
        const cctx = cache.getContext('2d')!
        cctx.clearRect(0, 0, cache.width, cache.height)
        cctx.drawImage(layer, 0, 0)
        this.sceneCache = { key, canvas: cache }
        this.docRef = doc
      } else {
        this.sceneCache = null
        this.docRef = null
      }
    }
    // In-progress drawing and the eraser preview belong to the objects layer.
    lctx.save()
    lctx.beginPath()
    lctx.rect(canvasRect.x, canvasRect.y, canvasRect.w, canvasRect.h)
    lctx.clip()
    lctx.translate(v.panX, v.panY)
    lctx.scale(v.zoom, v.zoom)
    if (drag?.kind === 'draw') drawObject(lctx, drag.obj, tab.assets)
    if (drag?.kind === 'eraser' && this.options.eraserMode === 'pixel') {
      lctx.globalCompositeOperation = 'destination-out'
      lctx.strokeStyle = '#000'
      lctx.lineWidth = drag.width
      lctx.lineCap = 'round'
      lctx.lineJoin = 'round'
      lctx.beginPath()
      drag.points.forEach((pt, i) => (i ? lctx.lineTo(pt.x, pt.y) : lctx.moveTo(pt.x, pt.y)))
      if (drag.points.length === 1) lctx.lineTo(drag.points[0].x + 0.01, drag.points[0].y)
      lctx.stroke()
      lctx.globalCompositeOperation = 'source-over'
    }
    if (this.polygon) {
      const o = this.options
      const pts = [...this.polygon.points, this.polygon.cursor]
      const preview: StrokeObject = { id: 'poly', type: 'stroke', points: pts, stroke: o.stroke, strokeWidth: o.strokeWidth, brush: 'pen', smooth: false, closed: false, fill: null, dash: o.dash, rotation: 0, flipX: false, flipY: false, opacity: o.opacity }
      drawObject(lctx, preview, tab.assets)
    }
    lctx.restore()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(layer, 0, 0)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    // Pixel grid.
    const ui = useEditor.getState().ui
    if (ui.grid && v.zoom >= 4) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(canvasRect.x, canvasRect.y, canvasRect.w, canvasRect.h)
      ctx.clip()
      ctx.strokeStyle = 'rgba(128,128,128,0.35)'
      ctx.lineWidth = 1
      const vis = this.visibleWorld()
      const x0 = Math.max(0, Math.floor(vis.x))
      const x1 = Math.min(doc.width, Math.ceil(vis.x + vis.w))
      const y0 = Math.max(0, Math.floor(vis.y))
      const y1 = Math.min(doc.height, Math.ceil(vis.y + vis.h))
      ctx.beginPath()
      for (let x = x0; x <= x1; x++) {
        const sx = Math.round(x * v.zoom + v.panX) + 0.5
        ctx.moveTo(sx, canvasRect.y)
        ctx.lineTo(sx, canvasRect.y + canvasRect.h)
      }
      for (let y = y0; y <= y1; y++) {
        const sy = Math.round(y * v.zoom + v.panY) + 0.5
        ctx.moveTo(canvasRect.x, sy)
        ctx.lineTo(canvasRect.x + canvasRect.w, sy)
      }
      ctx.stroke()
      ctx.restore()
    }

    this.drawOverlay(octx, tab)
  }

  private drawOverlay(ctx: CanvasRenderingContext2D, tab: DocTab): void {
    const v = tab.view
    const accent = this.colors.accent
    const toS = (p: Point) => this.worldToScreen(p, v)
    const drag = this.drag
    const sel = this.selected
    const tool = this.tool

    // Hover outline.
    const hover = this.hover
    if (!drag && hover?.kind === 'object' && !tab.selection.includes(hover.id) && (tool === 'select' || tool === 'eraser' || tool === 'fill' || tool === 'text')) {
      const o = tab.doc.objects.find((x) => x.id === hover.id)
      if (o) {
        const outline = worldOutline(o)
        ctx.save()
        ctx.strokeStyle = accent
        ctx.globalAlpha = 0.9
        ctx.lineWidth = 1.5
        ctx.setLineDash([])
        ctx.beginPath()
        outline.points.forEach((p, i) => {
          const s = toS(p)
          i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y)
        })
        if (outline.closed) ctx.closePath()
        if (o.type === 'stroke' && o.smooth) ctx.lineWidth = Math.max(1.5, o.strokeWidth * v.zoom + 2)
        ctx.stroke()
        ctx.restore()
      }
    }

    // Region (marching ants).
    if (tab.region || drag?.kind === 'regionRect' || drag?.kind === 'lasso') {
      const poly = drag?.kind === 'regionRect' ? rectPoints(drag.rect) : drag?.kind === 'lasso' ? drag.points : regionPolygon(tab.region!)
      if (poly.length) {
        ctx.save()
        ctx.beginPath()
        poly.forEach((p, i) => {
          const s = toS(p)
          i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y)
        })
        if (drag?.kind !== 'lasso') ctx.closePath()
        ctx.lineWidth = 1
        ctx.strokeStyle = '#fff'
        ctx.setLineDash([])
        ctx.stroke()
        ctx.strokeStyle = '#000'
        ctx.setLineDash([5, 5])
        ctx.lineDashOffset = -this.antsOffset
        ctx.stroke()
        ctx.restore()
        this.ensureAnts()
      }
    } else this.stopAnts()

    // Marquee / zoom rectangle.
    if (drag?.kind === 'marquee' || drag?.kind === 'zoomRect') {
      const a = toS({ x: drag.rect.x, y: drag.rect.y })
      const b = toS({ x: drag.rect.x + drag.rect.w, y: drag.rect.y + drag.rect.h })
      ctx.save()
      ctx.fillStyle = accent
      ctx.globalAlpha = 0.12
      ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y)
      ctx.globalAlpha = 1
      ctx.strokeStyle = accent
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      ctx.strokeRect(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5, Math.round(b.x - a.x), Math.round(b.y - a.y))
      ctx.restore()
    }

    // Selection frame and handles.
    if (sel.length && (tool === 'select' || tool === 'rectSelect' || tool === 'lasso' || tool === 'text') && !tab.editingTextId) {
      this.drawSelection(ctx, sel, v)
    }

    // Eraser cursor.
    if (tool === 'eraser' && this.lastPointer && this.options.eraserMode === 'pixel') {
      const s = this.lastPointer.screen
      const r = (this.options.eraserSize / 2) * (drag?.kind === 'eraser' ? 1 : 1)
      ctx.save()
      ctx.beginPath()
      ctx.arc(s.x, s.y, Math.max(2, r), 0, Math.PI * 2)
      ctx.strokeStyle = '#000'
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(s.x, s.y, Math.max(1, r - 1), 0, Math.PI * 2)
      ctx.strokeStyle = '#fff'
      ctx.stroke()
      ctx.restore()
    }

    // Polygon vertices in progress.
    if (this.polygon) {
      ctx.save()
      ctx.fillStyle = '#fff'
      ctx.strokeStyle = accent
      ctx.lineWidth = 1.5
      for (const p of this.polygon.points) {
        const s = toS(p)
        ctx.beginPath()
        ctx.arc(s.x, s.y, 3.5, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
      ctx.restore()
    }

    // Canvas resize handles (and the outline while one is dragged).
    this.drawCanvasHandles(ctx, tab)

    // Rulers.
    if (useEditor.getState().ui.rulers) this.drawRulers(ctx, v)
  }

  private drawSelection(ctx: CanvasRenderingContext2D, sel: PaintObject[], v: View): void {
    const accent = this.colors.accent
    const toS = (p: Point) => this.worldToScreen(p, v)
    const single = sel.length === 1 ? sel[0] : null
    ctx.save()
    ctx.lineWidth = 1
    ctx.setLineDash([])
    if (single?.type === 'line') {
      // Lines: endpoint handles and a bend handle.
      const l = single
      const ends = [toWorld(l, { x: l.x1, y: l.y1 }), toWorld(l, { x: l.x2, y: l.y2 })]
      const bend = toWorld(l, this.bendHandle(l))
      for (const e of ends) this.handleSquare(ctx, toS(e), accent, true)
      this.handleDiamond(ctx, toS(bend), accent)
      ctx.restore()
      return
    }
    const frame = selectionFrame(sel)
    const corners = rectPoints(frame.rect).map((p) => (frame.rotation ? toWorld(single!, p) : p)).map(toS)
    // Outline per object in a multi-selection.
    if (sel.length > 1) {
      ctx.strokeStyle = accent
      ctx.globalAlpha = 0.6
      for (const o of sel) {
        const c = rectPoints(localBounds(o)).map((p) => toWorld(o, p)).map(toS)
        ctx.beginPath()
        c.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
        ctx.closePath()
        ctx.stroke()
      }
      ctx.globalAlpha = 1
    }
    ctx.strokeStyle = accent
    ctx.beginPath()
    corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
    ctx.closePath()
    ctx.stroke()
    const locked = sel.every((o) => o.locked)
    if (!locked) {
      // Rotation handle.
      const top = toS(this.rotateHandlePoint(frame))
      const topMid = toS(frame.rotation ? toWorld(single!, { x: frame.rect.x + frame.rect.w / 2, y: frame.rect.y }) : { x: frame.rect.x + frame.rect.w / 2, y: frame.rect.y })
      ctx.beginPath()
      ctx.moveTo(topMid.x, topMid.y)
      ctx.lineTo(top.x, top.y)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(top.x, top.y, 4.5, 0, Math.PI * 2)
      ctx.fillStyle = '#fff'
      ctx.fill()
      ctx.stroke()
      for (const h of HANDLES) {
        const p = handlePoint(frame.rect, h)
        this.handleSquare(ctx, toS(frame.rotation ? toWorld(single!, p) : p), accent, false)
      }
      // Polygon vertices.
      if (single?.type === 'stroke' && !single.smooth && single.points.length <= 200) {
        for (const p of single.points) this.handleSquare(ctx, toS(toWorld(single, p)), accent, true, 3)
      }
    }
    ctx.restore()
  }

  private handleSquare(ctx: CanvasRenderingContext2D, s: Point, accent: string, round: boolean, half = HANDLE_PX / 2): void {
    ctx.fillStyle = '#fff'
    ctx.strokeStyle = accent
    ctx.beginPath()
    if (round) ctx.arc(s.x, s.y, half, 0, Math.PI * 2)
    else ctx.rect(Math.round(s.x - half) + 0.5, Math.round(s.y - half) + 0.5, half * 2 - 1, half * 2 - 1)
    ctx.fill()
    ctx.stroke()
  }

  private handleDiamond(ctx: CanvasRenderingContext2D, s: Point, accent: string): void {
    const r = HANDLE_PX / 2 + 1
    ctx.fillStyle = '#fff'
    ctx.strokeStyle = accent
    ctx.beginPath()
    ctx.moveTo(s.x, s.y - r)
    ctx.lineTo(s.x + r, s.y)
    ctx.lineTo(s.x, s.y + r)
    ctx.lineTo(s.x - r, s.y)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }

  private drawRulers(ctx: CanvasRenderingContext2D, v: View): void {
    const size = 18
    ctx.save()
    ctx.fillStyle = this.colors.panel
    ctx.globalAlpha = 0.92
    ctx.fillRect(0, 0, this.width, size)
    ctx.fillRect(0, 0, size, this.height)
    ctx.globalAlpha = 1
    ctx.strokeStyle = this.colors.border
    ctx.beginPath()
    ctx.moveTo(0, size + 0.5)
    ctx.lineTo(this.width, size + 0.5)
    ctx.moveTo(size + 0.5, 0)
    ctx.lineTo(size + 0.5, this.height)
    ctx.stroke()
    ctx.fillStyle = this.colors.text
    ctx.font = '10px "Segoe UI", sans-serif'
    // Tick spacing: ~ every 50-100 screen px, in round world units.
    const candidates = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000]
    const step = candidates.find((c) => c * v.zoom >= 60) ?? 5000
    const minor = step / 5
    const vis = this.visibleWorld()
    ctx.textBaseline = 'top'
    ctx.textAlign = 'left'
    for (let x = Math.floor(vis.x / minor) * minor; x <= vis.x + vis.w; x += minor) {
      const sx = Math.round(x * v.zoom + v.panX) + 0.5
      if (sx < size) continue
      const major = Math.abs(x / step - Math.round(x / step)) < 1e-6
      ctx.beginPath()
      ctx.moveTo(sx, size)
      ctx.lineTo(sx, major ? 4 : 12)
      ctx.stroke()
      if (major) ctx.fillText(String(Math.round(x)), sx + 2, 2)
    }
    for (let y = Math.floor(vis.y / minor) * minor; y <= vis.y + vis.h; y += minor) {
      const sy = Math.round(y * v.zoom + v.panY) + 0.5
      if (sy < size) continue
      const major = Math.abs(y / step - Math.round(y / step)) < 1e-6
      ctx.beginPath()
      ctx.moveTo(size, sy)
      ctx.lineTo(major ? 4 : 12, sy)
      ctx.stroke()
      if (major) {
        ctx.save()
        ctx.translate(2, sy + 2)
        ctx.rotate(Math.PI / 2)
        ctx.fillText(String(Math.round(y)), 0, -12)
        ctx.restore()
      }
    }
    // Cursor marks.
    const lp = this.lastPointer
    if (lp) {
      ctx.strokeStyle = this.colors.accent
      ctx.beginPath()
      ctx.moveTo(lp.screen.x + 0.5, 0)
      ctx.lineTo(lp.screen.x + 0.5, size)
      ctx.moveTo(0, lp.screen.y + 0.5)
      ctx.lineTo(size, lp.screen.y + 0.5)
      ctx.stroke()
    }
    ctx.restore()
  }

  private ensureAnts(): void {
    if (this.antsTimer != null) return
    this.antsTimer = window.setInterval(() => {
      this.antsOffset = (this.antsOffset + 1) % 10
      this.requestDraw()
    }, 120)
  }

  private stopAnts(): void {
    if (this.antsTimer != null) {
      clearInterval(this.antsTimer)
      this.antsTimer = null
    }
  }

  dispose(): void {
    this.stopAnts()
    if (this.raf) cancelAnimationFrame(this.raf)
  }
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

function translate<T extends PaintObject>(o: T, dx: number, dy: number): T {
  switch (o.type) {
    case 'stroke':
      return { ...o, points: o.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) }
    case 'line':
      return { ...o, x1: o.x1 + dx, y1: o.y1 + dy, x2: o.x2 + dx, y2: o.y2 + dy, bend: o.bend ? { x: o.bend.x + dx, y: o.bend.y + dy } : null }
    default:
      return { ...o, x: o.x + dx, y: o.y + dy }
  }
}

export function translateRegion(r: Region, dx: number, dy: number): Region {
  return r.kind === 'rect' ? { kind: 'rect', rect: { ...r.rect, x: r.rect.x + dx, y: r.rect.y + dy } } : { kind: 'lasso', points: r.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) }
}

function scaleRegion(r: Region, from: Rect, to: Rect): Region {
  const sx = from.w ? to.w / from.w : 1
  const sy = from.h ? to.h / from.h : 1
  const map = (p: Point) => ({ x: to.x + (p.x - from.x) * sx, y: to.y + (p.y - from.y) * sy })
  if (r.kind === 'rect') {
    const a = map({ x: r.rect.x, y: r.rect.y })
    const b = map({ x: r.rect.x + r.rect.w, y: r.rect.y + r.rect.h })
    return { kind: 'rect', rect: normalizeRect(a, b) }
  }
  return { kind: 'lasso', points: r.points.map(map) }
}

function rectPoints(r: Rect): Point[] {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h }
  ]
}

function snapRect(r: Rect): Rect {
  const x = Math.round(r.x)
  const y = Math.round(r.y)
  return { x, y, w: Math.max(1, Math.round(r.x + r.w) - x), h: Math.max(1, Math.round(r.y + r.h) - y) }
}

/** Snaps the end point so the segment from `from` lies on a multiple of 45°. */
export function snapAngle(from: Point, to: Point): Point {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy)
  if (!len) return to
  const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
  return { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len }
}

/** The end point that makes the rectangle from `start` square. */
function squareEnd(start: Point, end: Point): Point {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const s = Math.max(Math.abs(dx), Math.abs(dy))
  return { x: start.x + Math.sign(dx || 1) * s, y: start.y + Math.sign(dy || 1) * s }
}

function oppositeOf(h: Handle): Handle {
  return ({ nw: 'se', n: 's', ne: 'sw', e: 'w', se: 'nw', s: 'n', sw: 'ne', w: 'e' } as Record<Handle, Handle>)[h]
}

function resizeRectForGroup(from: Rect, h: Handle, p: Point, keepAspect: boolean, fromCenter: boolean): Rect {
  // Same rules as a single object's resize, in world space.
  const west = h.includes('w')
  const east = h.includes('e')
  const north = h.includes('n')
  const south = h.includes('s')
  let x0 = from.x
  let y0 = from.y
  let x1 = from.x + from.w
  let y1 = from.y + from.h
  const cx = from.x + from.w / 2
  const cy = from.y + from.h / 2
  if (fromCenter) {
    if (west || east) {
      const half = Math.abs(p.x - cx)
      x0 = cx - half
      x1 = cx + half
    }
    if (north || south) {
      const half = Math.abs(p.y - cy)
      y0 = cy - half
      y1 = cy + half
    }
  } else {
    if (west) x0 = p.x
    if (east) x1 = p.x
    if (north) y0 = p.y
    if (south) y1 = p.y
  }
  let w = Math.max(1, Math.abs(x1 - x0))
  let hgt = Math.max(1, Math.abs(y1 - y0))
  if (keepAspect && from.w && from.h) {
    const aspect = from.w / from.h
    if ((west || east) && !north && !south) hgt = w / aspect
    else if ((north || south) && !west && !east) w = hgt * aspect
    else if (w / aspect > hgt) hgt = w / aspect
    else w = hgt * aspect
  }
  const ax = fromCenter ? cx : west ? from.x + from.w : east ? from.x : cx
  const ay = fromCenter ? cy : north ? from.y + from.h : south ? from.y : cy
  const nx = fromCenter || (!west && !east) ? ax - w / 2 : west ? ax - w : ax
  const ny = fromCenter || (!north && !south) ? ay - hgt / 2 : north ? ay - hgt : ay
  return { x: nx, y: ny, w, h: hgt }
}

/** Whether a point is inside the region polygon (lasso) or rectangle. */
export function regionContains(r: Region, p: Point): boolean {
  if (r.kind === 'rect') return rectContainsPoint(r.rect, p)
  return hitTestPolygon(r.points, p)
}

function hitTestPolygon(poly: Point[], p: Point): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

export const editor = new EditorController()

// Keep hitTest referenced for tools that import it through the controller.
export { hitTest }
