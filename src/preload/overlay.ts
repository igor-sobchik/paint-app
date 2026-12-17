// Preload of the region-capture overlay windows (kept hidden and reused between captures).
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

export interface OverlayInit {
  displayId: string
  /** Renderer capture: a JPEG preview. */
  dataUrl?: string
  /** Native capture: the lossless picture (BMP); the overlay crops it. */
  bytes?: Uint8Array
  mime?: string
  crop?: boolean
  /** Live mode: shown over the real screen at once; the frozen frame follows (overlay:frame). */
  live?: boolean
  scaleFactor: number
  timeoutMs?: number
}

export interface OverlayFrame {
  bytes?: Uint8Array
  mime?: string
  /** The capture has no picture of this display (crop impossible here). */
  missing?: boolean
}

contextBridge.exposeInMainWorld('overlay', {
  onInit: (cb: (init: OverlayInit) => void) => {
    ipcRenderer.on('overlay:init', (_e: IpcRendererEvent, init: OverlayInit) => cb(init))
  },
  onFrame: (cb: (frame: OverlayFrame) => void) => {
    ipcRenderer.on('overlay:frame', (_e: IpcRendererEvent, frame: OverlayFrame) => cb(frame))
  },
  onClear: (cb: () => void) => {
    ipcRenderer.on('overlay:clear', () => cb())
  },
  /** 'init': reset for this capture (live mode may show now); 'frame': the picture is decoded. */
  ready: (kind: 'init' | 'frame') => ipcRenderer.send('overlay:ready', kind),
  /** The mouse was released on a rectangle: hide now, the crop follows. */
  picking: () => ipcRenderer.send('overlay:picking'),
  done: (result: { x: number; y: number; w: number; h: number; vw: number; vh: number; png?: Uint8Array } | null) => ipcRenderer.send('overlay:done', result)
})
