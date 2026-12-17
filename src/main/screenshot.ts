// Screenshot support in the main process: sources and displays for the renderer, and the region
// overlay windows.
//
// Speed: one overlay window per display is created hidden ahead of time (warmOverlays) and reused,
// so a capture only hands it the frozen picture and shows it. The picture comes from the native
// helper (nativeCapture.ts) or, as a fallback, from the renderer's desktop capture.
//
// The overlays cover every screen and stay on top, so nothing may ever leave them stuck:
// - Escape cancels through a global shortcut (whatever window has the focus) and through
//   before-input-event on every overlay, not only through the page's own key handler;
// - a right-click or the Cancel button cancel too;
// - every pick has a hard deadline (PA_OVERLAY_TIMEOUT_MS, default 60 s) after which the overlays
//   hide themselves and the main window comes back;
// - an overlay whose page crashes, hangs or closes on its own ends the pick.

import { BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen, type Display } from 'electron'
import { join } from 'node:path'
import type { CaptureSource, DisplayInfo, RegionPick } from '../preload/api'
import { nativeCapture } from './nativeCapture'

export const OVERLAY_TIMEOUT_MS = Math.max(5000, Number(process.env.PA_OVERLAY_TIMEOUT_MS) || 60_000)
const OVERLAY_TITLE = 'Select a region'

export async function listSources(types: ('screen' | 'window')[]): Promise<CaptureSource[]> {
  const sources = await desktopCapturer.getSources({ types, thumbnailSize: { width: 360, height: 220 }, fetchWindowIcons: true })
  return sources
    .filter((s) => !s.thumbnail.isEmpty())
    .map((s) => ({
      id: s.id,
      name: s.name,
      displayId: s.display_id,
      thumbnail: s.thumbnail.toDataURL(),
      appIcon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null
    }))
}

export function listDisplays(): DisplayInfo[] {
  const primary = screen.getPrimaryDisplay()
  return screen.getAllDisplays().map((d) => ({ id: String(d.id), bounds: d.bounds, scaleFactor: d.scaleFactor, primary: d.id === primary.id }))
}

const debug = (...args: unknown[]) => {
  if (process.env.PA_DEBUG) console.error('[pickRegion]', ...args)
}

// ---------------------------------------------------------------------------------------------
// The overlay pool
// ---------------------------------------------------------------------------------------------

interface PoolEntry {
  win: BrowserWindow
  displayId: string
  loaded: Promise<void>
}

const pool = new Map<string, PoolEntry>()
let poolUrl: string | undefined
/** Windows shown for the current pick. */
let active: BrowserWindow[] = []
let pending: ((pick: RegionPick | null, why: string) => void) | null = null

function createOverlay(display: Display): PoolEntry {
  const displayId = String(display.id)
  const win = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    title: OVERLAY_TITLE,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    enableLargerThanScreen: true,
    show: false,
    focusable: true,
    // Transparent: in live mode the real screen shows through until the frozen frame is in.
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: join(__dirname, '../preload/overlay.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // Hidden until needed: it must still decode the picture at full speed.
      backgroundThrottling: false
    }
  })
  win.setMenu(null)
  win.setAlwaysOnTop(true, 'screen-saver')
  // Never in a screenshot (Windows 10 2004+: excluded from every capture, also our own GDI copy),
  // so the overlay can be up while the screens are being copied.
  win.setContentProtection(true)
  const wc = win.webContents
  if (process.env.PA_DEBUG) wc.on('console-message', (e) => debug('page', displayId, (e as unknown as { message: string }).message))
  win.on('close', () => debug('overlay window close requested', displayId))
  // Escape cancels even if the page's own handlers never run.
  wc.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape' && active.includes(win)) pending?.(null, 'Escape (before-input-event)')
  })
  wc.on('render-process-gone', (_e, details) => {
    debug('overlay renderer gone', displayId, JSON.stringify(details))
    if (pool.get(displayId)?.win === win) pool.delete(displayId)
    if (active.includes(win)) pending?.(null, 'overlay renderer gone')
    if (!win.isDestroyed()) win.destroy()
  })
  wc.on('unresponsive', () => {
    if (active.includes(win)) pending?.(null, 'overlay unresponsive')
  })
  // The page keeps its own title; keep the window's (tests and the taskbar rely on it).
  win.on('page-title-updated', (e) => e.preventDefault())
  win.on('closed', () => {
    debug('overlay window closed', displayId, 'active?', active.includes(win))
    if (pool.get(displayId)?.win === win) pool.delete(displayId)
    if (active.includes(win)) {
      active = active.filter((w) => w !== win)
      if (!active.length) pending?.(null, 'overlay closed')
    }
  })
  const loaded = new Promise<void>((resolve, reject) => {
    wc.once('did-finish-load', () => resolve())
    wc.once('did-fail-load', (_e, code, desc) => reject(new Error(`overlay failed to load: ${code} ${desc}`)))
  })
  loaded.catch(() => undefined)
  if (poolUrl) void win.loadURL(`${poolUrl}/overlay.html`)
  else void win.loadFile(join(__dirname, '../renderer/overlay.html'))
  const entry = { win, displayId, loaded }
  pool.set(displayId, entry)
  return entry
}

function entryFor(display: Display): PoolEntry {
  const e = pool.get(String(display.id))
  if (e && !e.win.isDestroyed()) return e
  return createOverlay(display)
}

/** Creates the hidden overlays ahead of time (one per display), so a capture shows at once. */
export function warmOverlays(rendererUrl: string | undefined): void {
  poolUrl = rendererUrl
  if (pending) return
  const displays = screen.getAllDisplays()
  const ids = new Set(displays.map((d) => String(d.id)))
  for (const [id, e] of pool) {
    if (!ids.has(id)) {
      pool.delete(id)
      if (!e.win.isDestroyed()) e.win.destroy()
    }
  }
  for (const d of displays) entryFor(d)
}

let resetTimer: NodeJS.Timeout | null = null
/** Displays were added, removed or changed: rebuild the pool (after the current pick, if any). */
export function resetOverlayPool(...why: unknown[]): void {
  debug('pool reset requested', why.length ? String((why[2] as string[] | undefined) ?? '') : '', 'pending?', !!pending)
  if (resetTimer) clearTimeout(resetTimer)
  resetTimer = setTimeout(() => {
    resetTimer = null
    if (pending) return resetOverlayPool()
    debug('pool rebuilt')
    for (const e of pool.values()) if (!e.win.isDestroyed()) e.win.destroy()
    pool.clear()
    warmOverlays(poolUrl)
  }, 600)
}

export function releaseOverlays(): void {
  for (const e of pool.values()) if (!e.win.isDestroyed()) e.win.destroy()
  pool.clear()
  active = []
}

function hideActive(): void {
  for (const w of active) {
    if (w.isDestroyed()) continue
    w.hide()
    // Drop the frozen picture (memory, and nothing stale shows next time).
    w.webContents.send('overlay:clear')
  }
  active = []
  try {
    globalShortcut.unregister('Escape')
  } catch {
    /* not registered */
  }
}

/** Whether a region pick is on screen right now. */
export const regionPickActive = () => !!pending

export interface RegionFrame {
  displayId: string
  /** The renderer's capture (JPEG preview; the renderer crops from its lossless copy). */
  dataUrl?: string
  /** The native capture (lossless; the overlay crops it and returns PNG bytes). */
  bytes?: Uint8Array
  mime?: string
}

/** Shows the frozen frames on their displays; resolves with the user's rectangle (and PNG). */
export function pickRegion(frames: RegionFrame[], rendererUrl: string | undefined): Promise<RegionPick | null> {
  return runPick(frames, null, rendererUrl).then((r) => r.pick)
}

/**
 * Live mode: the overlays show over the real screen at once (they are excluded from capture),
 * while `capture` copies the screens; the frozen frames replace the live view when they arrive and
 * the crop is taken from them. `failed`: the capture produced nothing (use another way).
 */
export function pickRegionLive(capture: Promise<RegionFrame[] | null>, rendererUrl: string | undefined): Promise<{ pick: RegionPick | null; failed: boolean }> {
  const frames = screen.getAllDisplays().map((d) => ({ displayId: String(d.id) }))
  return runPick(frames, capture, rendererUrl)
}

function runPick(frames: RegionFrame[], live: Promise<RegionFrame[] | null> | null, rendererUrl: string | undefined): Promise<{ pick: RegionPick | null; failed: boolean }> {
  // A pick still open from before (should not happen) is cancelled first.
  pending?.(null, 'replaced')
  hideActive()
  poolUrl = rendererUrl
  let failed = false
  return new Promise<RegionPick | null>((resolve) => {
    let settled = false
    let shown = false
    const timers: NodeJS.Timeout[] = []
    const displays = screen.getAllDisplays()
    const entries: { entry: PoolEntry; display: Display; frame: RegionFrame }[] = []
    const finish = (pick: RegionPick | null, why: string) => {
      debug('finish', why, pick ? JSON.stringify({ ...pick, png: pick.png ? `${pick.png.length} bytes` : undefined }) : null, 'overlays', active.length)
      if (settled) return
      settled = true
      pending = null
      for (const t of timers) clearTimeout(t)
      ipcMain.removeListener('overlay:ready', onReady)
      ipcMain.removeListener('overlay:picking', onPicking)
      ipcMain.removeListener('overlay:done', onDone)
      hideActive()
      resolve(pick)
    }
    pending = finish
    // Hard deadline: never leave the screens covered.
    timers.push(setTimeout(() => finish(null, 'timeout'), OVERLAY_TIMEOUT_MS))
    // Escape from anywhere, whichever window has the keyboard focus.
    try {
      globalShortcut.register('Escape', () => finish(null, 'global Escape'))
    } catch (e) {
      debug('globalShortcut failed', e)
    }

    for (const frame of frames) {
      const display = displays.find((d) => String(d.id) === frame.displayId) ?? screen.getPrimaryDisplay()
      try {
        entries.push({ entry: entryFor(display), display, frame })
      } catch (e) {
        debug('overlay window failed', e)
      }
    }
    if (!entries.length) return finish(null, 'no overlay')
    active = entries.map((e) => e.entry.win)

    const startedAt = Date.now()
    // Live: show once every page has reset for this capture; focus once every frame is in.
    // Otherwise: show (and focus) once every picture is decoded.
    const waitingInit = new Set(entries.map((e) => e.entry.win.webContents.id))
    const waitingFrame = new Set(entries.map((e) => e.entry.win.webContents.id))
    let focused = false
    const focusOverlay = () => {
      if (focused || settled) return
      focused = true
      // The keyboard goes to the overlay under the mouse.
      const here = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      const focus = entries.find((e) => e.display.id === here.id)?.entry.win ?? entries[0].entry.win
      if (focus.isDestroyed()) return
      focus.focus()
      // Windows refuses focus to a process that is not in the foreground: the helper asks for it,
      // for this window only (app.focus would raise the main window, and Windows then hands it
      // the focus when the overlay closes, pulling a background PaintApp to the front).
      setTimeout(() => {
        if (!settled && !focus.isDestroyed() && !focus.isFocused()) void nativeCapture.activate(focus.getNativeWindowHandle())
      }, 30)
    }
    const showAll = () => {
      if (shown || settled) return
      shown = true
      for (const { entry, display } of entries) {
        const w = entry.win
        if (w.isDestroyed()) continue
        w.setBounds(display.bounds)
        w.showInactive()
        w.moveTop()
        debug('overlay shown on display', String(display.id), 'after', Date.now() - startedAt, 'ms', live ? '(live)' : '')
      }
      // Live: taking the focus now could close a menu or tooltip before it is copied; the
      // global Escape works meanwhile, and the focus follows once the frames are in.
      if (!live) focusOverlay()
    }
    const fromActive = (sender: Electron.WebContents) => entries.find((e) => !e.entry.win.isDestroyed() && e.entry.win.webContents === sender)
    function onReady(e: Electron.IpcMainEvent, kind: 'init' | 'frame') {
      if (!fromActive(e.sender)) return
      if (kind === 'init') {
        waitingInit.delete(e.sender.id)
        if (live && !waitingInit.size) showAll()
        return
      }
      waitingFrame.delete(e.sender.id)
      if (!waitingFrame.size) {
        showAll()
        focusOverlay()
      }
    }
    // The mouse was released: hide at once, the crop arrives a moment later.
    function onPicking(e: Electron.IpcMainEvent) {
      if (!fromActive(e.sender)) return
      for (const w of active) if (!w.isDestroyed()) w.hide()
    }
    function onDone(e: Electron.IpcMainEvent, result: (RegionPick['rect'] & { png?: Uint8Array }) | null) {
      const ent = fromActive(e.sender)
      if (!ent) return
      if (!result || !(result.w >= 1 && result.h >= 1)) return finish(null, result ? 'empty' : 'cancelled in overlay')
      const { png, ...rect } = result
      finish({ displayId: String(ent.display.id), rect, ...(png ? { png } : {}) }, 'picked')
    }
    ipcMain.on('overlay:ready', onReady)
    ipcMain.on('overlay:picking', onPicking)
    ipcMain.on('overlay:done', onDone)
    // Show even if an overlay never says it is ready (a broken picture is better than nothing).
    timers.push(
      setTimeout(() => {
        showAll()
        focusOverlay()
      }, 2500)
    )

    for (const { entry, display, frame } of entries) {
      entry.loaded
        .then(() => {
          if (settled || entry.win.isDestroyed()) return
          const remainingMs = Math.max(1000, OVERLAY_TIMEOUT_MS - (Date.now() - startedAt))
          entry.win.webContents.send('overlay:init', {
            displayId: String(display.id),
            dataUrl: frame.dataUrl,
            bytes: frame.bytes,
            mime: frame.mime,
            crop: !!frame.bytes || !!live,
            live: !!live,
            scaleFactor: display.scaleFactor,
            timeoutMs: remainingMs
          })
        })
        .catch((err) => {
          if (pool.get(entry.displayId)?.win === entry.win) pool.delete(entry.displayId)
          finish(null, String(err))
        })
    }

    if (live) {
      live.then(
        async (got) => {
          if (settled) return
          if (!got || !got.length) {
            failed = true
            return finish(null, 'capture failed')
          }
          debug('frames in after', Date.now() - startedAt, 'ms')
          for (const { entry, display } of entries) {
            await entry.loaded.catch(() => undefined)
            if (settled || entry.win.isDestroyed()) return
            const f = got.find((g) => g.displayId === String(display.id))
            entry.win.webContents.send('overlay:frame', f?.bytes ? { bytes: f.bytes, mime: f.mime } : { missing: true })
          }
        },
        () => {
          failed = true
          finish(null, 'capture failed')
        }
      )
    }
  }).then((pick) => ({ pick, failed }))
}

export function cancelRegionPick(why = 'cancelled'): void {
  if (pending) debug('cancel requested:', why)
  pending?.(null, why)
  hideActive()
}
