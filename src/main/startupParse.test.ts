import { describe, expect, it } from 'vitest'
import { commandIsHidden, parseApprovedDisabled, parseRunValue } from './startupParse'

const RUN = `
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run
    OneDrive    REG_SZ    "C:\\Program Files\\Microsoft OneDrive\\OneDrive.exe" /background
    PaintApp    REG_SZ    "C:\\WORK\\Sandbox\\PaintApp\\node_modules\\electron\\dist\\electron.exe" "C:\\WORK\\Sandbox\\PaintApp" --hidden

`

describe('startup entry parsing', () => {
  it('reads the PaintApp command line and its --hidden flag', () => {
    const cmd = parseRunValue(RUN, 'PaintApp')
    expect(cmd).toBe('"C:\\WORK\\Sandbox\\PaintApp\\node_modules\\electron\\dist\\electron.exe" "C:\\WORK\\Sandbox\\PaintApp" --hidden')
    expect(commandIsHidden(cmd!)).toBe(true)
    expect(commandIsHidden('"C:\\x\\PaintApp.exe"')).toBe(false)
    expect(commandIsHidden('"C:\\x\\PaintApp.exe" "C:\\my--hidden\\dir"')).toBe(false)
  })
  it('is null when there is no such value (or reg printed an error)', () => {
    expect(parseRunValue(RUN, 'Other')).toBeNull()
    expect(parseRunValue('ERROR: The system was unable to find the specified registry key or value.', 'PaintApp')).toBeNull()
  })
  it('reads the Settings > Apps > Startup switch', () => {
    const on = '\n    PaintApp    REG_BINARY    020000000000000000000000\n'
    const off = '\n    PaintApp    REG_BINARY    0300000062F1A3D4E5F6A701\n'
    expect(parseApprovedDisabled(on, 'PaintApp')).toBe(false)
    expect(parseApprovedDisabled(off, 'PaintApp')).toBe(true)
    expect(parseApprovedDisabled('', 'PaintApp')).toBe(false)
  })
})
