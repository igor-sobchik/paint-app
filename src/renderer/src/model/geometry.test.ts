import { describe, expect, it } from 'vitest'
import { classifyAgainstRegion, flipObjectAbout, hitTest, localBounds, resizeObject, rotateObjectAbout, simplifyPoints, toLocal, toWorld, worldAABB } from './geometry'
import type { LineObject, ShapeObject, StrokeObject } from './types'

const base = { id: 'x', rotation: 0, flipX: false, flipY: false, opacity: 1 }
const rect = (x: number, y: number, w: number, h: number, extra: Partial<ShapeObject> = {}): ShapeObject => ({ ...base, type: 'shape', kind: 'rect', x, y, w, h, stroke: '#000', strokeWidth: 2, fill: '#f00', dash: 'solid', radius: 0, ...extra })
const stroke = (pts: [number, number][], extra: Partial<StrokeObject> = {}): StrokeObject => ({ ...base, type: 'stroke', points: pts.map(([x, y]) => ({ x, y })), stroke: '#000', strokeWidth: 4, brush: 'pen', smooth: true, closed: false, fill: null, dash: 'solid', ...extra })

describe('transforms', () => {
  it('toWorld and toLocal are inverses, also rotated and flipped', () => {
    const o = rect(10, 20, 100, 50, { rotation: 0.7, flipX: true })
    const p = { x: 33, y: 44 }
    const w = toWorld(o, p)
    const back = toLocal(o, w)
    expect(back.x).toBeCloseTo(p.x, 6)
    expect(back.y).toBeCloseTo(p.y, 6)
  })
  it('world bounds of a rotated square grow by sqrt(2)', () => {
    const o = rect(0, 0, 100, 100, { rotation: Math.PI / 4, strokeWidth: 0 })
    const b = worldAABB(o, false)
    expect(b.w).toBeCloseTo(100 * Math.SQRT2, 3)
    expect(b.x).toBeCloseTo(50 - 50 * Math.SQRT2, 3)
  })
})

describe('resizeObject', () => {
  it('keeps the opposite corner fixed', () => {
    const o = rect(100, 100, 200, 100)
    const r = resizeObject(o, 'se', { x: 400, y: 300 })
    expect(localBounds(r)).toEqual({ x: 100, y: 100, w: 300, h: 200 })
    const l = resizeObject(o, 'w', { x: 150, y: 999 })
    expect(localBounds(l)).toEqual({ x: 150, y: 100, w: 150, h: 100 })
  })
  it('keeps the opposite corner fixed in the world when rotated', () => {
    const o = rect(100, 100, 200, 100, { rotation: 0.5 })
    const anchorBefore = toWorld(o, { x: 100, y: 100 })
    const dragTo = toWorld(o, { x: 350, y: 250 })
    const r = resizeObject(o, 'se', dragTo)
    const b = localBounds(r)
    expect(b.w).toBeCloseTo(250, 3)
    expect(b.h).toBeCloseTo(150, 3)
    const anchorAfter = toWorld(r, { x: b.x, y: b.y })
    expect(anchorAfter.x).toBeCloseTo(anchorBefore.x, 3)
    expect(anchorAfter.y).toBeCloseTo(anchorBefore.y, 3)
  })
  it('keeps the aspect ratio with the flag and never collapses', () => {
    const o = rect(0, 0, 200, 100)
    const r = resizeObject(o, 'se', { x: 400, y: 150 }, { keepAspect: true })
    expect(localBounds(r).w / localBounds(r).h).toBeCloseTo(2, 5)
    const tiny = resizeObject(o, 'se', { x: -50, y: -50 })
    expect(localBounds(tiny).w).toBeGreaterThanOrEqual(1)
  })
  it('scales stroke points; a flat polyline is moved, not stretched, on its empty axis', () => {
    const s = stroke([
      [0, 0],
      [100, 0],
      [100, 100]
    ])
    const r = resizeObject(s, 'se', { x: 200, y: 50 })
    expect(r.points[1]).toEqual({ x: 200, y: 0 })
    expect(r.points[2]).toEqual({ x: 200, y: 50 })
    const flat = stroke([
      [0, 10],
      [100, 10]
    ])
    const f = resizeObject(flat, 'e', { x: 300, y: 10 })
    expect(f.points[1].x).toBeCloseTo(300)
    expect(f.points[1].y).toBeCloseTo(10)
  })
})

describe('rotate and flip', () => {
  it('rotating about the own centre keeps the centre', () => {
    const o = rect(100, 100, 200, 100)
    const r = rotateObjectAbout(o, { x: 200, y: 150 }, 1)
    expect(localBounds(r)).toEqual(localBounds(o))
    expect(r.rotation).toBeCloseTo(1)
  })
  it('rotating about another point orbits the centre', () => {
    const o = rect(100, 0, 0, 0)
    const r = rotateObjectAbout(o, { x: 0, y: 0 }, Math.PI / 2)
    expect(r.x).toBeCloseTo(0, 6)
    expect(r.y).toBeCloseTo(100, 6)
  })
  it('flipping twice restores the object; flipping a rotated object mirrors its world shape', () => {
    const o = rect(50, 50, 100, 40, { rotation: 0.4 })
    const f = flipObjectAbout(o, { x: 100, y: 70 }, 'x')
    expect(f.flipX).toBe(true)
    expect(f.rotation).toBeCloseTo(-0.4)
    const ff = flipObjectAbout(f, { x: 100, y: 70 }, 'x')
    expect(ff.flipX).toBe(false)
    expect(ff.rotation).toBeCloseTo(0.4)
    const corner = toWorld(o, { x: 50, y: 50 })
    const mirrored = toWorld(f, { x: 50, y: 50 })
    expect(mirrored.x).toBeCloseTo(200 - corner.x, 6)
    expect(mirrored.y).toBeCloseTo(corner.y, 6)
  })
})

describe('hit tests', () => {
  it('hits a filled rect inside and an unfilled one on its edge only', () => {
    expect(hitTest(rect(0, 0, 100, 100), { x: 50, y: 50 }, 0)).toBe(true)
    const hollow = rect(0, 0, 100, 100, { fill: null })
    expect(hitTest(hollow, { x: 50, y: 50 }, 2)).toBe(false)
    expect(hitTest(hollow, { x: 100, y: 50 }, 2)).toBe(true)
  })
  it('hits strokes near their path', () => {
    const s = stroke([
      [0, 0],
      [100, 0]
    ])
    expect(hitTest(s, { x: 50, y: 3 }, 1)).toBe(true)
    expect(hitTest(s, { x: 50, y: 10 }, 1)).toBe(false)
  })
  it('hits lines and their arrow heads', () => {
    const l: LineObject = { ...base, type: 'line', x1: 0, y1: 0, x2: 100, y2: 0, bend: null, stroke: '#000', strokeWidth: 2, dash: 'solid', headStart: 'none', headEnd: 'arrow' }
    expect(hitTest(l, { x: 50, y: 1 }, 1)).toBe(true)
    expect(hitTest(l, { x: 100, y: 5 }, 1)).toBe(true)
    expect(hitTest(l, { x: 0, y: 5 }, 1)).toBe(false)
  })
})

describe('regions', () => {
  const region = { kind: 'rect' as const, rect: { x: 0, y: 0, w: 100, h: 100 } }
  it('classifies inside, outside and partial', () => {
    expect(classifyAgainstRegion(rect(10, 10, 20, 20), region)).toBe('inside')
    expect(classifyAgainstRegion(rect(200, 200, 20, 20), region)).toBe('outside')
    expect(classifyAgainstRegion(rect(50, 50, 100, 100), region)).toBe('partial')
    expect(classifyAgainstRegion(rect(-50, -50, 300, 300), region)).toBe('partial')
    expect(classifyAgainstRegion(rect(-50, -50, 300, 300, { fill: null }), region)).toBe('outside')
  })
  it('lasso regions work the same', () => {
    const lasso = { kind: 'lasso' as const, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }] }
    expect(classifyAgainstRegion(rect(5, 5, 10, 10), lasso)).toBe('inside')
    expect(classifyAgainstRegion(rect(80, 80, 10, 10), lasso)).toBe('outside')
    expect(
      classifyAgainstRegion(
        stroke([
          [0, 50],
          [100, 50]
        ]),
        lasso
      )
    ).toBe('partial')
  })
})

describe('simplifyPoints', () => {
  it('drops collinear points and keeps corners', () => {
    const pts = [{ x: 0, y: 0 }, { x: 1, y: 0.01 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 5 }]
    expect(simplifyPoints(pts, 0.1)).toEqual([{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 5 }])
  })
})
