// The global screenshot hotkey: a system-wide shortcut that opens the region capture even while
// PaintApp is in the background or hidden in the tray.

import { globalShortcut } from 'electron'

export interface HotkeyState {
  /** Electron accelerator ("Ctrl+PrintScreen"); '' when switched off. */
  accelerator: string
  /** Windows gave it to PaintApp. */
  registered: boolean
  /** Why it is not registered: another program owns it, or the combination is not valid. */
  error: 'taken' | 'invalid' | null
}

/** The default when the user never chose one (tests start with it off). */
export const DEFAULT_HOTKEY = process.env.PA_TEST ? '' : 'Ctrl+PrintScreen'

let current = ''
let registered = false
let error: HotkeyState['error'] = null
let suspended = false
let onFire: () => void = () => undefined

const debug = (...a: unknown[]) => {
  if (process.env.PA_DEBUG) console.error('[hotkey]', ...a)
}

function unregister(): void {
  if (current && registered) {
    try {
      globalShortcut.unregister(current)
      debug('unregistered', current, 'still registered?', globalShortcut.isRegistered(current))
    } catch {
      /* already gone */
    }
  }
  registered = false
}

function register(): void {
  error = null
  registered = false
  if (!current || suspended) return
  try {
    registered = globalShortcut.register(current, () => onFire())
    debug('register', current, '->', registered, 'isRegistered', globalShortcut.isRegistered(current))
    if (!registered) error = 'taken'
  } catch {
    error = 'invalid'
  }
}

export function initHotkey(accelerator: string, fire: () => void): HotkeyState {
  onFire = fire
  // Tests trigger the hotkey's action through this (a real key press needs the whole desktop).
  ;(globalThis as { __paintHotkey?: () => void }).__paintHotkey = () => onFire()
  return setHotkey(accelerator)
}

export function setHotkey(accelerator: string): HotkeyState {
  unregister()
  current = accelerator.trim()
  // A new combination ends a pause for recording (that is how recording finishes).
  suspended = false
  register()
  return hotkeyState()
}

/** While the settings record a new combination, the old one must not fire. */
export function suspendHotkey(on: boolean): HotkeyState {
  if (on === suspended) return hotkeyState()
  suspended = on
  if (on) unregister()
  else register()
  return hotkeyState()
}

export const hotkeyState = (): HotkeyState => ({ accelerator: current, registered, error })

export function releaseHotkey(): void {
  unregister()
}
