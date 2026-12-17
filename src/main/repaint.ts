// The window comes back from the tray (a hotkey capture, the tray icon) and must be drawn. Now
// and then Chromium shows it as an empty frame: title bar only, no menu, no page, while the page
// itself is alive. Seen on 2026-10-30: such a window stayed empty through a repaint request, a
// resize, minimize/restore and a move to another monitor, while the capture overlays of the same
// process drew fine; only a new window helps.
// So after each such show the real screen is checked (the GDI copy the region capture uses) in
// the window's top strip (the toolbar: never one flat colour when drawn, and in front right after
// the window was brought up). Empty means: a handful of colours, mostly the window's own
// background colour (the colour of the empty frame), so another window's flat area in front is
// never taken for it. Still empty a moment later: the window is replaced.
// Every case goes to paintapp.log in the profile folder.

import { app, screen, type BrowserWindow } from 'electron'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nativeCapture } from './nativeCapture'
import { bmpStats, isEmptyStrip, type StripStats } from './stripStats'

export function appLog(message: string): void {
  try {
    const file = join(app.getPath('userData'), 'paintapp.log')
    // Keep one old file of about 1 MB.
    if (existsSync(file) && statSync(file).size > 1_000_000) renameSync(file, `${file}.old`)
    appendFileSync(file, `${new Date().toISOString()} ${message}\n`)
  } catch {
    /* logging must never break anything */
  }
  if (process.env.PA_DEBUG) console.error('[repaint]', message)
}

const checkDir = () => {
  const dir = join(tmpdir(), `paintapp-check-${process.pid}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

/** The strip checked: the top of the content area (toolbar, and the menu bar where it is part of it). */
const STRIP_DIP = 80

/**
 * What is really on screen in the window's top strip (sampled): the number of distinct colours
 * and the most common one (0xRRGGBB); null when it cannot be told (no helper yet, off screen).
 */
export async function stripOnScreen(win: BrowserWindow): Promise<StripStats | null> {
  // Tests: pretend the next N checks found an empty window.
  const fake = globalThis as { __paintFakeFlat?: number }
  if (process.env.PA_TEST && fake.__paintFakeFlat) {
    fake.__paintFakeFlat--
    return { colours: 1, top: bgOf(win), share: 1 }
  }
  if (!nativeCapture.isReady || win.isDestroyed()) return null
  const shot = await nativeCapture.capture(checkDir()).catch(() => null)
  if (!shot) return null
  try {
    if (win.isDestroyed()) return null
    const c = win.getContentBounds()
    const r = screen.dipToScreenRect(win, { x: c.x, y: c.y, width: c.width, height: Math.min(STRIP_DIP, c.height) })
    const cx = r.x + r.width / 2
    const cy = r.y + r.height / 2
    const s = shot.screens.find((x) => cx >= x.x && cx < x.x + x.w && cy >= x.y && cy < x.y + x.h)
    if (!s) return null
    return bmpStats(readFileSync(s.file), { x: r.x - s.x, y: r.y - s.y, width: r.width, height: r.height }, 3)
  } finally {
    for (const s of shot.screens) void rm(s.file, { force: true })
  }
}

/** The window's background colour as 0xRRGGBB ("#RRGGBB" or "#AARRGGBB"). */
const bgOf = (win: BrowserWindow) => parseInt(win.getBackgroundColor().slice(-6), 16)

const looksEmpty = (win: BrowserWindow, s: StripStats | null): s is StripStats => !!s && !win.isDestroyed() && isEmptyStrip(s, bgOf(win))

const describe = (s: StripStats | null) => (s ? `${s.colours} colours, ${Math.round(s.share * 100)}% #${s.top.toString(16).padStart(6, '0')}` : 'unknown')

/** One replacement per minute at most: a new window that is empty too is logged, not replaced again. */
const REPLACE_GAP_MS = 60_000
let checking = false
let lastReplace = 0

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Call right after showing a hidden window: makes sure it is really drawn, and calls `replace`
 * (a new window with the same tabs) when it stays empty.
 */
export function ensurePainted(win: BrowserWindow, why: string, replace: (why: string) => Promise<void>): void {
  if (win.isDestroyed() || checking || process.env.PA_NO_PAINT_CHECK) return
  checking = true
  const visible = () => !win.isDestroyed() && win.isVisible() && !win.isMinimized()
  void (async () => {
    try {
      await wait(700)
      if (!visible()) return
      let s = await stripOnScreen(win)
      if (!looksEmpty(win, s)) return
      appLog(`empty window after ${why} (top strip: ${describe(s)})`)
      // A late first frame looks the same for a moment: look again before acting.
      win.webContents.invalidate()
      await wait(800)
      if (!visible()) return
      s = await stripOnScreen(win)
      if (!looksEmpty(win, s)) {
        appLog(`  drawn a moment later (${describe(s)})`)
        return
      }
      if (Date.now() - lastReplace < REPLACE_GAP_MS) {
        appLog('  still empty, but the window was replaced less than a minute ago: left as it is')
        return
      }
      lastReplace = Date.now()
      appLog('  still empty: replacing the window')
      await replace(why)
    } catch (e) {
      appLog(`paint check failed: ${(e as Error).message}`)
    } finally {
      checking = false
    }
  })()
}
