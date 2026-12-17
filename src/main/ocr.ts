// Text recognition (Windows): the helper src/main/native/paintocr.cs (see nativeHelper.ts) runs the
// Snipping Tool's OCR engine when the Snipping Tool is installed and Windows.Media.Ocr otherwise.
// The picture goes over as a PNG file in the temp folder; lines and words come back with their
// corner points in picture pixels.

import { mkdirSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OcrEngine, OcrResult } from '../preload/api'
import source from './native/paintocr.cs?raw'
import { NativeHelper, nativeDir } from './nativeHelper'

function references(): string[] {
  const win = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows'
  const fw = join(win, 'Microsoft.NET', 'Framework64', 'v4.0.30319')
  const md = join(win, 'System32', 'WinMetadata')
  return [
    'System.Drawing.dll',
    join(fw, 'System.Runtime.dll'),
    join(fw, 'System.Runtime.WindowsRuntime.dll'),
    ...['Foundation', 'Media', 'Graphics', 'Globalization', 'Management', 'ApplicationModel', 'Storage', 'Security'].map((n) => join(md, `Windows.${n}.winmd`))
  ]
}

let counter = 0

class Ocr extends NativeHelper {
  constructor() {
    super({
      name: 'paintocr',
      source,
      references,
      // The Snipping Tool engine is copied out of its package into here (Windows refuses to load it from there).
      args: () => ['--cache', nativeDir()],
      startTimeoutMs: 15_000
    })
  }

  /** Recognizes the text of a PNG picture. Throws with a readable message when it cannot. */
  async recognize(png: Uint8Array, engine: OcrEngine = 'auto'): Promise<OcrResult> {
    if (!this.supported) throw new Error('Text recognition needs Windows.')
    if (!(await this.ensure())) throw new Error(`The text recognition helper did not start${this.lastError ? `: ${this.lastError}` : ''}.`)
    const dir = join(tmpdir(), 'paintapp-ocr')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `ocr-${process.pid}-${++counter}.png`)
    await writeFile(file, png)
    try {
      // The first request loads the engine (and copies it once per Snipping Tool version: ~110 MB).
      const line = await this.request(`ocr ${process.env.PA_OCR_ENGINE || engine} ${file}`, 90_000)
      if (!line) throw new Error('The text recognition did not answer.')
      const r = JSON.parse(line) as OcrResult & { ok: boolean; error?: string }
      if (!r.ok) throw new Error(r.error || 'The text recognition failed.')
      return { engine: r.engine, ms: r.ms, w: r.w, h: r.h, lines: r.lines }
    } finally {
      void rm(file, { force: true })
    }
  }
}

export const ocr = new Ocr()
