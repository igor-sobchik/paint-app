// Parsing `reg query` output for the startup entry (no Electron imports: unit-tested).

/** The command line stored in a `reg query <Run key> /v <name>` answer, or null. */
export function parseRunValue(regOutput: string, name: string): string | null {
  for (const line of regOutput.split(/\r?\n/)) {
    const m = /^\s+(.+?)\s{2,}REG_(?:EXPAND_)?SZ\s{2,}(.*)$/.exec(line)
    if (m && m[1].toLowerCase() === name.toLowerCase()) return m[2].trim()
  }
  return null
}

/**
 * Whether Settings > Apps > Startup has the entry switched off: the StartupApproved value is a
 * REG_BINARY whose first byte is 02 / 06 when on and 03 / 07 when off. Unknown or missing: on.
 */
export function parseApprovedDisabled(regOutput: string, name: string): boolean {
  for (const line of regOutput.split(/\r?\n/)) {
    const m = /^\s+(.+?)\s{2,}REG_BINARY\s{2,}([0-9A-Fa-f]{2})/.exec(line)
    if (m && m[1].toLowerCase() === name.toLowerCase()) return (parseInt(m[2], 16) & 1) === 1
  }
  return false
}

/** Whether a stored command line starts PaintApp into the tray. */
export const commandIsHidden = (command: string) => /(^|\s)--hidden(\s|$)/.test(command)
