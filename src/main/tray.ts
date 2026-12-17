// The system tray icon: left-click opens the window, the menu offers screenshots, the startup and
// tray options, and Quit.

import { app, Menu, nativeImage, Tray, type NativeImage } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export interface TrayActions {
  show: () => void
  /** A renderer command (shortcuts.ts id); `needsWindow` shows the window first. */
  command: (id: string, needsWindow: boolean) => void
  quit: () => void
  toggleLogin: () => void
  toggleCloseToTray: () => void
  state: () => { openAtLogin: boolean; closeToTray: boolean; loginSupported: boolean; hotkey: string }
}

let tray: Tray | null = null
let actions: TrayActions | null = null
/** What a click on the balloon shown last does. */
let balloonClick: (() => void) | null = null

function trayIcon(): NativeImage {
  const dir = join(app.getAppPath(), 'build')
  const candidates = process.platform === 'win32' ? ['icon.ico', 'icon.png'] : ['icon.png']
  for (const name of candidates) {
    const file = join(dir, name)
    if (!existsSync(file)) continue
    const img = nativeImage.createFromPath(file)
    if (!img.isEmpty()) return process.platform === 'win32' ? img : img.resize({ width: 18, height: 18 })
  }
  if (app.isPackaged) {
    const exe = nativeImage.createFromPath(process.execPath)
    if (!exe.isEmpty()) return exe
  }
  return nativeImage.createEmpty()
}

function buildMenu(): Menu {
  const a = actions!
  const s = a.state()
  const menu = Menu.buildFromTemplate([
    { label: 'Open PaintApp', click: () => a.show() },
    { type: 'separator' },
    { label: 'Screenshot: region', accelerator: s.hotkey || undefined, registerAccelerator: false, click: () => a.command('shotRegionNew', false) },
    { label: 'Screenshot: window…', click: () => a.command('shotWindow', true) },
    { label: 'Screenshot: full screen…', click: () => a.command('shotScreen', true) },
    { label: 'New image from clipboard', click: () => a.command('newFromClipboard', true) },
    { type: 'separator' },
    { label: 'Start with Windows', type: 'checkbox', checked: s.openAtLogin, enabled: s.loginSupported, click: () => a.toggleLogin() },
    { label: 'Keep running in the tray when closed', type: 'checkbox', checked: s.closeToTray, click: () => a.toggleCloseToTray() },
    { type: 'separator' },
    { label: 'Quit PaintApp', click: () => a.quit() }
  ])
  // Tests click the items through this.
  ;(globalThis as { __paintTrayMenu?: Menu }).__paintTrayMenu = menu
  return menu
}

export function ensureTray(a: TrayActions): Tray {
  actions = a
  if (tray && !tray.isDestroyed()) {
    tray.setContextMenu(buildMenu())
    return tray
  }
  tray = new Tray(trayIcon())
  tray.setToolTip('PaintApp')
  tray.setContextMenu(buildMenu())
  tray.on('click', () => actions?.show())
  tray.on('double-click', () => actions?.show())
  tray.on('balloon-click', () => {
    const f = balloonClick
    balloonClick = null
    f?.()
  })
  ;(globalThis as { __paintTray?: Tray }).__paintTray = tray
  return tray
}

/** Rebuilds the menu (check marks follow the settings). */
export function refreshTrayMenu(): void {
  if (tray && !tray.isDestroyed() && actions) tray.setContextMenu(buildMenu())
}

export function destroyTray(): void {
  if (tray && !tray.isDestroyed()) tray.destroy()
  tray = null
  ;(globalThis as { __paintTray?: Tray | null }).__paintTray = null
}

export const hasTray = () => !!tray && !tray.isDestroyed()

export function trayBalloon(title: string, content: string): void {
  trayNotice(title, content)
}

/**
 * A notification from the tray icon (Windows shows it as a toast; unlike Electron's
 * Notification it needs no Start menu registration, so it works from a development checkout).
 * False when there is no tray icon to show it from.
 */
export function trayNotice(title: string, content: string, icon?: NativeImage, onClick?: () => void): boolean {
  if (process.platform !== 'win32' || !tray || tray.isDestroyed()) return false
  if (process.env.PA_TEST) return true
  try {
    balloonClick = onClick ?? (() => actions?.show())
    tray.displayBalloon(icon && !icon.isEmpty() ? { title, content, icon, iconType: 'custom', largeIcon: true, noSound: true } : { title, content, iconType: 'info', noSound: true })
    return true
  } catch {
    return false
  }
}
