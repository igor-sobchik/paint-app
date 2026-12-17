// Starting PaintApp when the user signs in. On Windows this is a value under
// HKCU\Software\Microsoft\Windows\CurrentVersion\Run (what Settings > Apps > Startup lists), on
// macOS a login item. A development checkout registers electron.exe with the project folder, so
// the startup copy runs the last `npm run build`.
//
// PA_LOGIN_FILE (tests) keeps the state in a JSON file instead, so tests never touch the real
// startup list.

import { app } from 'electron'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { commandIsHidden, parseApprovedDisabled, parseRunValue } from './startupParse'

export const HIDDEN_ARG = '--hidden'
/** The Run value name (PA_LOGIN_NAME lets a test use a throwaway one). */
const ITEM_NAME = process.env.PA_LOGIN_NAME || 'PaintApp'
const RUN_KEY = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
const APPROVED_KEY = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run`

/** `reg query <key> /v <name>`; '' when the value (or key) does not exist. */
function regQuery(key: string): string {
  try {
    return execFileSync('reg', ['query', key, '/v', ITEM_NAME], { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return ''
  }
}

/**
 * The startup entry as Windows stores it. Electron's own reader does not match an entry written
 * under a custom name for an unpackaged app and drops arguments such as --hidden, so the value
 * is read straight from the registry.
 */
function readWindowsEntry(): { command: string; disabledByOs: boolean } | null {
  const command = parseRunValue(regQuery(RUN_KEY), ITEM_NAME)
  if (!command) return null
  return { command, disabledByOs: parseApprovedDisabled(regQuery(APPROVED_KEY), ITEM_NAME) }
}

export interface LoginState {
  /** PaintApp is registered to start at sign-in. */
  openAtLogin: boolean
  /** The registered start goes straight to the tray. */
  hidden: boolean
  /** Windows lists it but the user switched it off in Settings > Apps > Startup. */
  disabledByOs: boolean
  /** Starting at sign-in is possible on this system. */
  supported: boolean
}

/** What gets registered: the packaged exe, or electron.exe + the project folder in a checkout. */
function launchTarget(hidden: boolean): { path: string; args: string[] } {
  const args = app.isPackaged ? [] : [app.getAppPath()]
  if (hidden) args.push(HIDDEN_ARG)
  return { path: process.execPath, args }
}

const testFile = () => process.env.PA_LOGIN_FILE

export function getLoginState(): LoginState {
  const supported = process.platform === 'win32' || process.platform === 'darwin'
  const file = testFile()
  if (file) {
    try {
      const s = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { openAtLogin?: boolean; args?: string[] }) : {}
      return { openAtLogin: !!s.openAtLogin, hidden: !!s.args?.includes(HIDDEN_ARG), disabledByOs: false, supported: true }
    } catch {
      return { openAtLogin: false, hidden: false, disabledByOs: false, supported: true }
    }
  }
  if (!supported) return { openAtLogin: false, hidden: false, disabledByOs: false, supported }
  if (process.platform === 'win32') {
    const entry = readWindowsEntry()
    if (!entry) return { openAtLogin: false, hidden: false, disabledByOs: false, supported }
    return { openAtLogin: true, hidden: commandIsHidden(entry.command), disabledByOs: entry.disabledByOs, supported }
  }
  const s = app.getLoginItemSettings({ args: launchTarget(false).args })
  return { openAtLogin: s.openAtLogin, hidden: false, disabledByOs: false, supported }
}

export function setLogin(openAtLogin: boolean, hidden: boolean): LoginState {
  const t = launchTarget(hidden)
  const file = testFile()
  if (file) {
    writeFileSync(file, JSON.stringify({ openAtLogin, path: t.path, args: t.args }, null, 2))
    return getLoginState()
  }
  if (process.platform === 'win32') {
    // Removing by name drops whatever command line was registered before.
    app.setLoginItemSettings({ openAtLogin: false, name: ITEM_NAME, ...launchTarget(!hidden) })
    app.setLoginItemSettings({ openAtLogin, name: ITEM_NAME, ...t, enabled: true })
  } else if (process.platform === 'darwin') {
    app.setLoginItemSettings({ openAtLogin, args: t.args })
  }
  return getLoginState()
}

/** This start was made by the startup entry with --hidden (or by hand with that flag). */
export const startedHidden = () => process.argv.includes(HIDDEN_ARG)
