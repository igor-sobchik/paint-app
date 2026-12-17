// The document model: a canvas (size + background) and a list of objects in z-order. Every object
// stays editable (moved, resized, rotated, recoloured) until a pixel operation (eraser, region
// selection, fill) turns the touched part into an image object. Geometry is kept in the object's own
// unrotated coordinates; `rotation`, `flipX` and `flipY` apply about the centre of its bounds.

export type Point = { x: number; y: number }
export type Rect = { x: number; y: number; w: number; h: number }

export type ObjectKind = 'stroke' | 'line' | 'shape' | 'text' | 'image'

export interface ObjectBase {
  id: string
  type: ObjectKind
  name?: string
  /** Radians, clockwise on screen, about the centre of the local bounds. */
  rotation: number
  flipX: boolean
  flipY: boolean
  opacity: number
  hidden?: boolean
  locked?: boolean
}

export type BrushKind = 'pen' | 'marker' | 'calligraphy' | 'spray'

/** A freehand stroke or a polyline / polygon (straight segments, optional fill when closed). */
export interface StrokeObject extends ObjectBase {
  type: 'stroke'
  points: Point[]
  stroke: string
  strokeWidth: number
  brush: BrushKind
  /** Quadratic smoothing through the midpoints (pen); off for polylines. */
  smooth: boolean
  closed: boolean
  fill: string | null
  dash: LineDash
  /** Spray: the random dots are reproducible from this. */
  seed?: number
}

export type LineDash = 'solid' | 'dashed' | 'dotted'
export type ArrowHead = 'none' | 'arrow' | 'triangle' | 'circle' | 'bar' | 'diamond'

export interface LineObject extends ObjectBase {
  type: 'line'
  x1: number
  y1: number
  x2: number
  y2: number
  /** Control point of a quadratic bend; a straight line otherwise. */
  bend: Point | null
  stroke: string
  strokeWidth: number
  dash: LineDash
  headStart: ArrowHead
  headEnd: ArrowHead
}

export type ShapeKind =
  | 'rect'
  | 'roundRect'
  | 'ellipse'
  | 'triangle'
  | 'rightTriangle'
  | 'diamond'
  | 'pentagon'
  | 'hexagon'
  | 'star4'
  | 'star5'
  | 'star6'
  | 'arrowRight'
  | 'arrowLeft'
  | 'arrowUp'
  | 'arrowDown'
  | 'heart'
  | 'lightning'
  | 'calloutRect'
  | 'calloutRound'
  | 'cross'

export interface ShapeObject extends ObjectBase {
  type: 'shape'
  kind: ShapeKind
  x: number
  y: number
  w: number
  h: number
  stroke: string | null
  strokeWidth: number
  fill: string | null
  dash: LineDash
  /** Corner radius for roundRect / calloutRect, in px. */
  radius: number
}

export type TextAlign = 'left' | 'center' | 'right'

export interface TextObject extends ObjectBase {
  type: 'text'
  x: number
  y: number
  /** Measured size (updated whenever the text or font changes). */
  w: number
  h: number
  text: string
  fontFamily: string
  fontSize: number
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  align: TextAlign
  color: string
  /** Background behind the text, or null. */
  background: string | null
}

export interface ImageObject extends ObjectBase {
  type: 'image'
  x: number
  y: number
  w: number
  h: number
  /** Key into the document's asset store. */
  assetId: string
  /** Nearest-neighbour when scaled (pixel art / screenshots at 2x). */
  pixelated?: boolean
}

export type PaintObject = StrokeObject | LineObject | ShapeObject | TextObject | ImageObject

export interface PaintDoc {
  width: number
  height: number
  /** CSS colour, or null for a transparent canvas. */
  background: string | null
  objects: PaintObject[]
}

/** A bitmap asset: drawable and readable (alpha hit tests, flood fill). */
export interface Asset {
  id: string
  width: number
  height: number
  canvas: HTMLCanvasElement | OffscreenCanvas
}

/** A region selection: a rectangle (snapped to pixels) or a free-form polygon, in canvas px. */
export type Region = { kind: 'rect'; rect: Rect } | { kind: 'lasso'; points: Point[] }

export const DEFAULT_FONT = 'Segoe UI'

export function emptyDoc(width = 1280, height = 720, background: string | null = '#ffffff'): PaintDoc {
  return { width, height, background, objects: [] }
}

let counter = 0
export function newId(prefix = 'o'): string {
  counter = (counter + 1) % 1_000_000
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`
}
