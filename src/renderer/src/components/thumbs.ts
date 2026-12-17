import { worldAABB } from '../model/geometry'
import { drawObject } from '../model/render'
import type { PaintObject } from '../model/types'

export { drawObject }
export const worldAABBOf = (o: PaintObject) => worldAABB(o, true)
