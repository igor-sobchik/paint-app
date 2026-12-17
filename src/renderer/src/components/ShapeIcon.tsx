import { shapePolygon } from '../model/shapes'
import type { ShapeKind } from '../model/types'

/** A tiny preview of a shape kind. */
export function ShapeIcon({ kind, size = 16 }: { kind: ShapeKind; size?: number }) {
  const pad = 1.5
  const w = size - pad * 2
  if (kind === 'ellipse') {
    return (
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <ellipse cx={size / 2} cy={size / 2} rx={w / 2} ry={w / 2 - 1.5} fill="none" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    )
  }
  const pts = shapePolygon(kind, w, kind === 'calloutRect' || kind === 'calloutRound' ? w : w * 0.8, 3)
  const yOff = kind === 'calloutRect' || kind === 'calloutRound' ? 0 : w * 0.1
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <polygon points={pts.map((p) => `${p.x + pad},${p.y + pad + yOff}`).join(' ')} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  )
}
