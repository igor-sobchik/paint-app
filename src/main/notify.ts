// The notification after a background (hotkey) capture: PaintApp stays where it was, Windows
// says the screenshot is taken (with a thumbnail); a click opens PaintApp on that tab.
// It comes from the tray icon when there is one (always there while PaintApp sits in the tray):
// Electron's own Notification needs a Start menu entry registered for the app, or Windows drops
// it silently, which a development checkout does not have. Without a tray icon it is tried anyway.

import { nativeImage, Notification, type NativeImage } from 'electron'
import type { ShotNotice } from '../preload/api'

export interface NoticeChannels {
  /** Shows it from the tray icon; false when there is none. */
  tray: (title: string, body: string, icon: NativeImage | undefined, onClick: () => void) => boolean
  hasTray: () => boolean
}

/** Notifications stay referenced (a dropped object loses its click handler). */
const live: Notification[] = []

export function shotNotification(info: ShotNotice, open: (tabId: string | null) => void, channels: NoticeChannels): void {
  const ok = !('error' in info)
  const title = ok ? 'Screenshot taken' : 'Screenshot failed'
  const body = ok ? `${info.width} × ${info.height} px${info.copied ? ', copied to the clipboard' : ''}. Click to open it in PaintApp.` : `${info.error} Click to open PaintApp.`
  const tabId = ok ? info.tabId : null
  const icon = ok ? thumbnail(info.png) : undefined
  // Tests: record it (and the way it would go) instead of popping up on the desktop.
  if (process.env.PA_TEST) {
    ;(globalThis as { __paintNotice?: unknown }).__paintNotice = { title, body, tabId, via: channels.hasTray() ? 'tray' : 'notification', click: () => open(tabId) }
    return
  }
  if (channels.tray(title, body, icon, () => open(tabId))) return
  if (!Notification.isSupported()) return
  const n = new Notification({ title, body, icon, silent: true })
  live.push(n)
  if (live.length > 10) live.shift()
  n.on('click', () => open(tabId))
  n.show()
}

function thumbnail(png: Uint8Array): NativeImage | undefined {
  const img = nativeImage.createFromBuffer(Buffer.from(png))
  if (img.isEmpty()) return undefined
  const { width, height } = img.getSize()
  const k = Math.min(1, 256 / Math.max(width, height))
  return k < 1 ? img.resize({ width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) }) : img
}
