// Fast screen capture on Windows: a tiny helper (src/main/native/paintcapture.cs, see nativeHelper.ts)
// kept running and asked over stdin to copy every screen with GDI. One capture of all screens takes
// ~0.1-0.3 s, against ~1 s or more through Chromium's desktop capture. Anything going wrong makes
// callers fall back to the Chromium path.

import source from './native/paintcapture.cs?raw'
import { NativeHelper } from './nativeHelper'

export interface NativeScreen {
  file: string
  /** Physical pixels, virtual-desktop coordinates. */
  x: number
  y: number
  w: number
  h: number
  primary: boolean
  name: string
}

export interface NativeShot {
  ms: number
  screens: NativeScreen[]
}

class NativeCapture extends NativeHelper {
  constructor() {
    super({ name: 'paintcapture', source, references: () => ['System.Drawing.dll', 'System.Windows.Forms.dll'] })
  }

  /**
   * Gives a window of ours the keyboard focus although PaintApp is not the foreground program;
   * false when the helper is not running (it is not started for this) or Windows said no.
   */
  async activate(hwnd: Buffer): Promise<boolean> {
    if (!this.isReady) return false
    const id = hwnd.length >= 8 ? hwnd.readBigUInt64LE(0) : BigInt(hwnd.readUInt32LE(0))
    const line = await this.request(`activate ${id}`, 2000)
    return !!line && line.includes('"ok":true')
  }

  /** Copies every screen into BMP files in `folder`; null when the helper is not available. */
  async capture(folder: string): Promise<NativeShot | null> {
    if (!(await this.ensure())) return null
    const line = await this.request(`capture ${folder}`, 6000)
    if (!line) return null
    try {
      const r = JSON.parse(line) as { ok: boolean; ms: number; screens?: NativeScreen[]; error?: string }
      if (!r.ok || !r.screens?.length) {
        this.debug('capture failed', r.error)
        return null
      }
      return { ms: r.ms, screens: r.screens }
    } catch {
      return null
    }
  }
}

export const nativeCapture = new NativeCapture()
