import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeTheme, screen, session, shell, type Display } from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import type { AppSettings, FileFilter, OcrEngine, ShotNotice } from '../preload/api'
import { buildMenu, setMenuEnabled, type ThemeName } from './menu'
import { cancelRegionPick, listDisplays, listSources, OVERLAY_TIMEOUT_MS, pickRegion, pickRegionLive, regionPickActive, releaseOverlays, resetOverlayPool, warmOverlays, type RegionFrame } from './screenshot'
import { nativeCapture, type NativeScreen } from './nativeCapture'
import { ocr } from './ocr'
import { getLoginState, setLogin, startedHidden } from './startup'
import { DEFAULT_HOTKEY, hotkeyState, initHotkey, releaseHotkey, setHotkey, suspendHotkey } from './hotkey'
import { destroyTray, ensureTray, hasTray, refreshTrayMenu, trayBalloon, trayNotice } from './tray'
import { appLog, ensurePainted } from './repaint'
import { shotNotification } from './notify'

// Test/dev overrides: PA_DATA_DIR isolates the Electron profile and settings.
if (process.env.PA_DATA_DIR) app.setPath('userData', join(process.env.PA_DATA_DIR, 'electron'))
app.setName('PaintApp')
// Windows' occlusion tracking can leave a window that comes back from hiding undrawn (an empty
// frame) when it thinks something covers it, e.g. the full-screen capture overlays.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

const isMac = process.platform === 'darwin'
let win: BrowserWindow | null = null
let closeApproved = false
/** A real quit is under way (menu Exit, tray Quit, logoff): closing must not just hide. */
let quitting = false
/** A screenshot hid the window: not a reason to show the tray icon. */
let capturing = false
/** Started by the startup entry with --hidden: the window stays hidden until opened. */
const launchHidden = startedHidden()

// One window per profile: a second start hands its files to the first.
const primary = app.requestSingleInstanceLock()
if (!primary) app.quit()
app.on('second-instance', (_e, argv, cwd) => {
  if (!win) return
  showWindow()
  const paths = filesFromArgv(argv, cwd)
  if (paths.length) win.webContents.send('files:open-paths', paths)
})

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg', 'avif', 'tif', 'tiff', 'paint', 'jfif'])

function filesFromArgv(argv: string[], cwd = process.cwd()): string[] {
  return argv
    .slice(1)
    .filter((a) => !a.startsWith('-') && !a.startsWith('.') && IMAGE_EXT.has(extname(a).slice(1).toLowerCase()))
    .map((a) => (a.includes(':') || a.startsWith('/') ? a : join(cwd, a)))
    .filter((p) => existsSync(p))
}
const startupFiles = filesFromArgv(process.argv)

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

const settingsPath = () => join(app.getPath('userData'), 'settings.json')
let settings: AppSettings = {}

function loadSettingsFile(): AppSettings {
  try {
    if (existsSync(settingsPath())) return JSON.parse(readFileSync(settingsPath(), 'utf8')) as AppSettings
  } catch {
    /* unreadable: start fresh */
  }
  return {}
}

function writeSettingsFile(doc: AppSettings): void {
  const file = settingsPath()
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  writeFileSync(tmp, JSON.stringify(doc, null, 2))
  renameSync(tmp, file)
}

const currentTheme = (): ThemeName => (settings.theme === 'light' || settings.theme === 'dark' ? settings.theme : 'system')

function applyTheme(theme: ThemeName): void {
  nativeTheme.themeSource = theme
  settings = { ...settings, theme }
  writeSettingsFile(settings)
  Menu.setApplicationMenu(buildMenu(() => win, theme, applyTheme))
  win?.setBackgroundColor(windowBackground())
}

const windowBackground = () => (nativeTheme.shouldUseDarkColors ? '#15171c' : '#f4f5f7')

// ---------------------------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------------------------

/** `replacing`: a new window in place of one that is not drawn, shown at once where it was. */
function createWindow(replacing?: { bounds: Electron.Rectangle; maximized: boolean }): void {
  const bounds = replacing?.bounds ?? (settings.windowBounds as { width: number; height: number } | undefined) ?? { width: 1440, height: 900 }
  const w = new BrowserWindow({
    ...(replacing ? { x: replacing.bounds.x, y: replacing.bounds.y } : {}),
    width: bounds.width,
    height: bounds.height,
    minWidth: 900,
    minHeight: 560,
    title: 'PaintApp',
    ...(app.isPackaged || isMac || !existsSync(join(app.getAppPath(), 'build', 'icon.png')) ? {} : { icon: join(app.getAppPath(), 'build', 'icon.png') }),
    backgroundColor: windowBackground(),
    autoHideMenuBar: false,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // Screenshots are captured while the window is hidden: keep its timers running.
      backgroundThrottling: false
    }
  })
  win = w
  w.once('ready-to-show', () => {
    if (launchHidden && !replacing) return // started into the tray
    if (replacing ? replacing.maximized : settings.maximized) w.maximize()
    w.show()
    if (replacing) w.focus()
    ensurePainted(w, replacing ? 'the replacement' : 'start', replaceWindow)
  })
  w.on('closed', () => {
    // A replaced window: its successor carries on.
    if (win !== w) return
    win = null
    // The hidden capture overlays would keep the app running otherwise.
    releaseOverlays()
    if (!quitting) app.quit()
  })
  w.on('close', (e) => {
    if (closeApproved) return
    e.preventDefault()
    if (!quitting && settings.closeToTray === true) {
      // Close to the tray: the open images stay as they are.
      hideToTray()
      return
    }
    // The window saves the session (every open tab) and answers through app:close-reply.
    win?.webContents.send('app:close-request')
    // Never stuck: a window that does not answer (hung, crashed) closes anyway; the autosave
    // a moment after the last change has kept the session.
    if (!closeTimer)
      closeTimer = setTimeout(() => {
        closeTimer = null
        if (!win || win.isDestroyed()) return
        closeApproved = true
        win.close()
      }, 20_000)
  })
  w.on('show', updateTray)
  w.on('hide', updateTray)
  w.on('resize', rememberBounds)
  w.on('maximize', rememberBounds)
  w.on('unmaximize', rememberBounds)
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void w.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void w.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/**
 * The window stays an empty frame (see repaint.ts): save the session from its page (alive, only
 * not drawn), then a new window takes its place and restores the tabs from that session.
 */
async function replaceWindow(why: string): Promise<void> {
  const old = win
  if (!old || old.isDestroyed()) return
  const saved = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      ipcMain.removeListener('app:session-saved', onSaved)
      resolve(false)
    }, 5000)
    function onSaved(e: Electron.IpcMainEvent) {
      if (e.sender !== old!.webContents) return
      clearTimeout(timer)
      ipcMain.removeListener('app:session-saved', onSaved)
      resolve(true)
    }
    ipcMain.on('app:session-saved', onSaved)
    old.webContents.send('app:save-session')
  })
  if (old.isDestroyed() || win !== old) return
  // Without an answer the autosave (a moment after each change) has the tabs.
  appLog(`  session ${saved ? 'saved' : 'not confirmed (the autosave has it)'}; new window after ${why}`)
  const bounds = old.getNormalBounds()
  const maximized = old.isMaximized()
  createWindow({ bounds, maximized })
  old.destroy()
}

/** Where auto-closed unsaved pictures are kept. */
const archiveDir = () => join(app.getPath('userData'), 'Closed tabs')
/** Pictures saved by "Save to temp folder": %TEMP%\PaintApp. */
const tempImageDir = () => join(tmpdir(), 'PaintApp')

/** Writes a PNG named "<date time> <title>.png" into dir (never overwriting); returns the file. */
async function writeStampedPng(dir: string, title: string, png: Uint8Array): Promise<string> {
  mkdirSync(dir, { recursive: true })
  const d = new Date()
  const p2 = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}-${p2(d.getMinutes())}-${p2(d.getSeconds())}`
  const base = `${stamp} ${String(title).replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) || 'Untitled'}`
  let file = join(dir, `${base}.png`)
  for (let i = 2; existsSync(file); i++) file = join(dir, `${base} (${i}).png`)
  await writeFile(file, png)
  return file
}

let boundsTimer: NodeJS.Timeout | null = null
function rememberBounds(): void {
  if (boundsTimer) clearTimeout(boundsTimer)
  boundsTimer = setTimeout(() => {
    if (!win || win.isDestroyed()) return
    const b = win.getBounds()
    settings = { ...settings, windowBounds: { width: b.width, height: b.height }, maximized: win.isMaximized() }
    writeSettingsFile(settings)
  }, 500)
}

// ---------------------------------------------------------------------------------------------
// Capture safety: the window is hidden and the screens may be covered by overlays while a
// screenshot is taken; this always brings things back, also when the capture code never returns.
// ---------------------------------------------------------------------------------------------

let captureWatchdog: NodeJS.Timeout | null = null

function armCaptureWatchdog(): void {
  if (captureWatchdog) clearTimeout(captureWatchdog)
  // Frame grabbing + the overlay deadline, with a margin.
  captureWatchdog = setTimeout(() => restoreAfterCapture('watchdog'), OVERLAY_TIMEOUT_MS + 30_000)
}

/** `show`: bring the window forward (false: a cancelled hotkey capture leaves it as it was). */
function restoreAfterCapture(why: string, show = true): void {
  if (captureWatchdog) {
    clearTimeout(captureWatchdog)
    captureWatchdog = null
  }
  cancelRegionPick(why)
  capturing = false
  if (show) showWindow(why === 'restore' ? 'a capture' : `a capture (${why})`)
  else updateTray()
}

// ---------------------------------------------------------------------------------------------
// Global screenshot hotkey
// ---------------------------------------------------------------------------------------------

function onScreenshotHotkey(): void {
  if (!win || win.isDestroyed()) return
  // One capture at a time (the overlay is up, or frames are being grabbed).
  if (capturing || regionPickActive()) return
  win.webContents.send('menu', { action: 'shotHotkey' })
}

function hotkeyInfo() {
  return { ...hotkeyState(), defaultAccelerator: DEFAULT_HOTKEY || 'Ctrl+PrintScreen' }
}

let closeTimer: NodeJS.Timeout | null = null

ipcMain.on('app:close-reply', (_e, ok: boolean) => {
  if (closeTimer) {
    clearTimeout(closeTimer)
    closeTimer = null
  }
  if (!ok || !win) {
    // The quit was cancelled (unsaved changes kept): closing goes back to its usual meaning.
    quitting = false
    return
  }
  closeApproved = true
  win.close()
})

// ---------------------------------------------------------------------------------------------
// Startup and tray
// ---------------------------------------------------------------------------------------------

/** Settings keys written by the main process only (the window's settings:save keeps them). */
const MAIN_KEYS = ['theme', 'windowBounds', 'maximized', 'closeToTray', 'trayHintShown', 'recent', 'screenshotHotkey'] as const

interface StartupPatch {
  openAtLogin: boolean
  startHidden: boolean
  closeToTray: boolean
}

function startupState() {
  const login = getLoginState()
  return {
    openAtLogin: login.openAtLogin,
    startHidden: login.openAtLogin ? login.hidden : settings.startHidden !== false,
    closeToTray: settings.closeToTray === true,
    disabledByOs: login.disabledByOs,
    supported: login.supported,
    devBuild: !app.isPackaged
  }
}

function applyStartup(patch: Partial<StartupPatch>) {
  const cur = startupState()
  const openAtLogin = patch.openAtLogin ?? cur.openAtLogin
  const startHidden = patch.startHidden ?? cur.startHidden
  settings = { ...settings, startHidden }
  if (patch.closeToTray !== undefined) settings = { ...settings, closeToTray: patch.closeToTray }
  writeSettingsFile(settings)
  if (patch.openAtLogin !== undefined || (patch.startHidden !== undefined && cur.openAtLogin)) {
    try {
      setLogin(openAtLogin, startHidden)
    } catch (e) {
      console.error('startup entry failed', e)
    }
  }
  updateTray()
  const next = startupState()
  win?.webContents.send('startup:changed', next)
  return next
}

function showWindow(why = 'show'): void {
  if (!win || win.isDestroyed()) return
  const wasHidden = win.isMinimized() || !win.isVisible()
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) {
    if (settings.maximized && launchHidden && !shownOnce) win.maximize()
    win.show()
  }
  shownOnce = true
  win.focus()
  if (wasHidden) ensurePainted(win, why, replaceWindow)
}
let shownOnce = false

function hideToTray(): void {
  if (!win) return
  win.hide()
  if (!settings.trayHintShown) {
    settings = { ...settings, trayHintShown: true }
    writeSettingsFile(settings)
    trayBalloon('PaintApp is still running', 'Click the tray icon to open it. Right-click for screenshots and Quit.')
  }
}

/** The tray icon is there while closing keeps PaintApp running, or while the window is hidden. */
function updateTray(): void {
  const hiddenWindow = !!win && !win.isDestroyed() && !win.isVisible() && !capturing
  const need = settings.closeToTray === true || hiddenWindow
  if (!need) {
    if (hasTray()) destroyTray()
    return
  }
  ensureTray({
    show: () => showWindow('tray'),
    command: (id, needsWindow) => {
      if (needsWindow) showWindow()
      win?.webContents.send('menu', { action: id })
    },
    quit: () => {
      quitting = true
      app.quit()
    },
    toggleLogin: () => applyStartup({ openAtLogin: !getLoginState().openAtLogin }),
    toggleCloseToTray: () => {
      const next = !(settings.closeToTray === true)
      applyStartup({ closeToTray: next })
      // Turned off while the window is hidden: bring it back rather than leave nothing to click.
      if (!next && win && !win.isVisible()) showWindow()
    },
    state: () => ({ openAtLogin: getLoginState().openAtLogin, closeToTray: settings.closeToTray === true, loginSupported: getLoginState().supported, hotkey: hotkeyState().registered ? hotkeyState().accelerator : '' })
  })
  refreshTrayMenu()
}

// ---------------------------------------------------------------------------------------------
// IPC: files, clipboard, screenshots, settings
// ---------------------------------------------------------------------------------------------

// ---------------------------------------------------------------------------------------------
// Fast region capture: native screen copy + pre-made overlays
// ---------------------------------------------------------------------------------------------

const overlayUrl = () => (app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL)
const captureDir = () => join(tmpdir(), `paintapp-capture-${process.pid}`)

/** The Electron display a native screen copy belongs to (physical rectangles compared). */
function displayFor(s: NativeScreen, displays: Display[]): Display | null {
  let best: Display | null = null
  let bestScore = Infinity
  for (const d of displays) {
    const p = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : d.bounds
    const score = Math.abs(p.x - s.x) + Math.abs(p.y - s.y) + Math.abs(p.width - s.w) + Math.abs(p.height - s.h)
    if (score < bestScore) {
      bestScore = score
      best = d
    }
  }
  return best
}

type NativeResult = { status: 'unavailable' } | { status: 'cancelled' } | { status: 'picked'; png: Uint8Array }

/**
 * Shows the overlays at once over the live screen while the helper copies the screens; the
 * frozen frames replace the live view as soon as they are in, and the crop comes from them.
 */
async function nativeRegionShot(): Promise<NativeResult> {
  // Not started yet (the first seconds after start-up): use the other way now, start it for next time.
  if (!nativeCapture.isReady) {
    void nativeCapture.ensure()
    return { status: 'unavailable' }
  }
  const t0 = Date.now()
  const capture = (async (): Promise<RegionFrame[] | null> => {
    const shot = await nativeCapture.capture(captureDir()).catch(() => null)
    if (!shot) return null
    const t1 = Date.now()
    const displays = screen.getAllDisplays()
    const frames: RegionFrame[] = []
    await Promise.all(
      shot.screens.map(async (s) => {
        try {
          const bytes = await readFile(s.file)
          const d = displayFor(s, displays)
          if (d && !frames.some((f) => f.displayId === String(d.id))) frames.push({ displayId: String(d.id), bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), mime: 'image/bmp' })
        } finally {
          void rm(s.file, { force: true })
        }
      })
    )
    if (process.env.PA_DEBUG) console.error('[pickRegion] native copy', shot.ms, 'ms, total', t1 - t0, 'ms, files read', Date.now() - t1, 'ms', JSON.stringify(shot.screens.map((s) => ({ w: s.w, copy: (s as unknown as { copyMs: number }).copyMs, save: (s as unknown as { saveMs: number }).saveMs }))))
    return frames.length ? frames : null
  })()
  const r = await pickRegionLive(capture, overlayUrl())
  if (r.failed) return { status: 'unavailable' }
  if (!r.pick) return { status: 'cancelled' }
  if (!r.pick.png) return { status: 'unavailable' }
  return { status: 'picked', png: r.pick.png }
}

function registerIpc(): void {
  ipcMain.handle('files:open', async (_e, filters: FileFilter[]) => {
    if (!win) return null
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters })
    if (r.canceled || !r.filePaths.length) return null
    return Promise.all(r.filePaths.map(readOpened))
  })
  ipcMain.handle('files:read', (_e, path: string) => readOpened(path))
  ipcMain.handle('files:save-dialog', async (_e, opts: { suggestedName: string; filters: FileFilter[]; defaultPath?: string }) => {
    if (!win) return null
    const r = await dialog.showSaveDialog(win, { defaultPath: opts.defaultPath ?? opts.suggestedName, filters: opts.filters })
    return r.canceled || !r.filePath ? null : r.filePath
  })
  ipcMain.handle('files:write', async (_e, path: string, bytes: Uint8Array) => {
    mkdirSync(dirname(path), { recursive: true })
    await writeFile(path, Buffer.from(bytes))
    addRecent(path)
  })
  ipcMain.handle('files:show-item', (_e, path: string) => shell.showItemInFolder(path))
  // Once: a replacement window must not open them again.
  ipcMain.handle('files:startup', () => startupFiles.splice(0))

  ipcMain.handle('clipboard:read-image', async () => {
    // Electron's W3C-style clipboard: items with MIME types; Chromium offers bitmaps as image/png.
    const items = await clipboard.read()
    for (const item of items) {
      const type = item.types.find((t) => t === 'image/png') ?? item.types.find((t) => t.startsWith('image/'))
      if (!type) continue
      const blob = (await item.getType(type)) as Blob
      return new Uint8Array(await blob.arrayBuffer())
    }
    return null
  })
  ipcMain.handle('clipboard:read-text', () => clipboard.readText())
  ipcMain.handle('clipboard:write-image', (_e, png: Uint8Array) => clipboard.write([new ClipboardItem({ 'image/png': new Blob([png as BlobPart], { type: 'image/png' }) })]))
  ipcMain.handle('clipboard:write-text', (_e, text: string) => clipboard.writeText(text))
  ipcMain.handle('ocr:recognize', (_e, png: Uint8Array, engine?: OcrEngine) => ocr.recognize(png, engine))

  ipcMain.handle('shot:sources', (_e, types: ('screen' | 'window')[]) => listSources(types))
  ipcMain.handle('shot:displays', () => listDisplays())
  ipcMain.handle('shot:prepare', async (_e, opts: { hideWindow: boolean; delayMs: number }) => {
    capturing = true
    if (opts.hideWindow && win) {
      win.hide()
      await new Promise((r) => setTimeout(r, 350))
    }
    if (opts.delayMs > 0) await new Promise((r) => setTimeout(r, opts.delayMs))
    // Watchdog: whatever happens in the window's capture code, the window comes back.
    armCaptureWatchdog()
  })
  ipcMain.handle('shot:restore', (_e, opts?: { show?: boolean }) => restoreAfterCapture('restore', opts?.show !== false))
  ipcMain.handle('app:window-visible', () => !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized())
  ipcMain.handle('tabs:archive', (_e, title: string, png: Uint8Array) => writeStampedPng(archiveDir(), title, png))
  ipcMain.handle('files:write-temp', (_e, title: string, png: Uint8Array) => writeStampedPng(tempImageDir(), title, png))
  ipcMain.handle('tabs:open-archive', async () => {
    mkdirSync(archiveDir(), { recursive: true })
    await shell.openPath(archiveDir())
  })
  ipcMain.handle('shot:notify', (_e, info: ShotNotice) =>
    shotNotification(
      info,
      (tabId) => {
        showWindow('the notification')
        if (tabId) win?.webContents.send('app:activate-tab', tabId)
      },
      { tray: trayNotice, hasTray }
    )
  )
  ipcMain.handle('hotkey:get', () => hotkeyInfo())
  ipcMain.handle('hotkey:set', (_e, accelerator: string) => {
    const st = setHotkey(typeof accelerator === 'string' ? accelerator : '')
    settings = { ...settings, screenshotHotkey: st.accelerator }
    writeSettingsFile(settings)
    refreshTrayMenu()
    return hotkeyInfo()
  })
  ipcMain.handle('hotkey:suspend', (_e, on: boolean) => {
    suspendHotkey(!!on)
    return hotkeyInfo()
  })
  ipcMain.handle('shot:pick-region', (_e, frames: { displayId: string; dataUrl: string }[]) => pickRegion(frames, overlayUrl()))
  ipcMain.handle('shot:region-native', () => nativeRegionShot())

  ipcMain.handle('settings:load', () => settings)
  ipcMain.handle('settings:save', (_e, doc: AppSettings) => {
    // The window owns most keys; the main process keeps its own (theme, window, startup, tray).
    const own: Record<string, unknown> = {}
    for (const k of MAIN_KEYS) if (settings[k] !== undefined) own[k] = settings[k]
    settings = { ...doc, ...own }
    writeSettingsFile(settings)
  })
  ipcMain.handle('startup:get', () => startupState())
  ipcMain.handle('startup:set', (_e, patch: Partial<StartupPatch>) => applyStartup(patch))
  ipcMain.handle('app:show-window', () => showWindow())
  ipcMain.handle('session:save', (_e, payload) => saveSessionFiles(payload))
  ipcMain.handle('session:load', () => loadSessionFiles())
  ipcMain.on('app:menu-state', (_e, state: Record<string, boolean>) => setMenuEnabled(state))
  ipcMain.handle('app:set-theme', (_e, theme: ThemeName) => applyTheme(theme))
  ipcMain.handle('app:set-title', (_e, title: string) => win?.setTitle(title))
  ipcMain.handle('app:set-fullscreen', (_e, on: boolean) => win?.setFullScreen(on))
}

// ---------------------------------------------------------------------------------------------
// The session folder: session.json + one PNG per bitmap asset (assets never change)
// ---------------------------------------------------------------------------------------------

const sessionDir = () => join(app.getPath('userData'), 'session')
const assetName = (id: string) => `${id.replace(/[^a-zA-Z0-9_-]/g, '')}.png`

async function saveSessionFiles(payload: { json: string; assets: { id: string; bytes: Uint8Array }[]; keep: string[] }): Promise<void> {
  const dir = sessionDir()
  const assetsDir = join(dir, 'assets')
  mkdirSync(assetsDir, { recursive: true })
  for (const a of payload.assets) {
    const file = join(assetsDir, assetName(a.id))
    if (!existsSync(file)) await writeFile(file, Buffer.from(a.bytes))
  }
  const tmp = join(dir, 'session.json.tmp')
  await writeFile(tmp, payload.json)
  renameSync(tmp, join(dir, 'session.json'))
  // Assets no tab refers to any more.
  const keep = new Set(payload.keep.map(assetName))
  for (const f of readdirSync(assetsDir)) if (f.endsWith('.png') && !keep.has(f)) void rm(join(assetsDir, f), { force: true })
}

async function loadSessionFiles(): Promise<{ json: string; assets: { id: string; bytes: Uint8Array }[] } | null> {
  const dir = sessionDir()
  const file = join(dir, 'session.json')
  if (!existsSync(file)) return null
  const json = await readFile(file, 'utf8')
  const assetsDir = join(dir, 'assets')
  const assets: { id: string; bytes: Uint8Array }[] = []
  if (existsSync(assetsDir)) {
    for (const f of readdirSync(assetsDir)) {
      if (!f.endsWith('.png')) continue
      const bytes = await readFile(join(assetsDir, f))
      assets.push({ id: f.slice(0, -4), bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) })
    }
  }
  return { json, assets }
}

async function readOpened(path: string) {
  const bytes = await readFile(path)
  addRecent(path)
  return { path, name: basename(path), bytes: new Uint8Array(bytes) }
}

function addRecent(path: string): void {
  const recent = [path, ...(settings.recent ?? []).filter((p) => p !== path)].slice(0, 12)
  settings = { ...settings, recent }
  writeSettingsFile(settings)
  app.addRecentDocument(path)
}

// ---------------------------------------------------------------------------------------------

app.whenReady().then(() => {
  settings = loadSettingsFile()
  nativeTheme.themeSource = currentTheme()
  // Screen capture (getUserMedia with a desktop source) needs the media permission.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media' || permission === 'clipboard-read' || permission === 'clipboard-sanitized-write'))
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media' || permission === 'clipboard-read' || permission === 'clipboard-sanitized-write')
  Menu.setApplicationMenu(buildMenu(() => win, currentTheme(), applyTheme))
  registerIpc()
  createWindow()
  initHotkey(typeof settings.screenshotHotkey === 'string' ? settings.screenshotHotkey : DEFAULT_HOTKEY, onScreenshotHotkey)
  updateTray()
  // Ready the fast capture shortly after start-up (the first hotkey press is then fast too).
  setTimeout(() => {
    warmOverlays(overlayUrl())
    void nativeCapture.ensure()
  }, 1200)
  // Tests: what is really on the screen (GDI copy), to check the window is drawn.
  if (process.env.PA_TEST) (globalThis as { __paintScreenCopy?: (dir: string) => Promise<unknown> }).__paintScreenCopy = (dir) => nativeCapture.capture(dir)
  screen.on('display-added', resetOverlayPool)
  screen.on('display-removed', resetOverlayPool)
  screen.on('display-metrics-changed', resetOverlayPool)
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) createWindow()
  })
})

app.on('open-file', (e, path) => {
  e.preventDefault()
  if (win) win.webContents.send('files:open-paths', [path])
  else startupFiles.push(path)
})

app.on('before-quit', () => {
  quitting = true
})

app.on('will-quit', () => {
  cancelRegionPick('quit')
  releaseOverlays()
  nativeCapture.stop()
  ocr.stop()
  void rm(captureDir(), { recursive: true, force: true })
  releaseHotkey()
  destroyTray()
})

app.on('window-all-closed', () => {
  app.quit()
})

// A second start while the screens are covered (the user cannot reach the first one) ends the pick.
app.on('second-instance', () => {
  if (regionPickActive()) restoreAfterCapture('second instance')
})
