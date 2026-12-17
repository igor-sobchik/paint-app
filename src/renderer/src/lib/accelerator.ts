// Recording a key combination as an Electron accelerator. Keys come from KeyboardEvent.code (the
// physical key), so a Russian or any other layout records the same combination as an English one.

const NAMED: Record<string, string> = {
  PrintScreen: 'PrintScreen',
  Space: 'Space',
  Enter: 'Enter',
  NumpadEnter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  NumpadAdd: 'numadd',
  NumpadSubtract: 'numsub',
  NumpadMultiply: 'nummult',
  NumpadDivide: 'numdiv',
  NumpadDecimal: 'numdec'
}

const MODIFIER_CODES = new Set(['ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'OSLeft', 'OSRight'])

export interface KeyLike {
  code: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}

/** The accelerator key name for a physical key, or null for modifiers and unsupported keys. */
export function keyName(code: string): string | null {
  if (MODIFIER_CODES.has(code)) return null
  let m = /^Key([A-Z])$/.exec(code)
  if (m) return m[1]
  m = /^Digit([0-9])$/.exec(code)
  if (m) return m[1]
  m = /^Numpad([0-9])$/.exec(code)
  if (m) return `num${m[1]}`
  m = /^F([1-9]|1[0-9]|2[0-4])$/.exec(code)
  if (m) return `F${m[1]}`
  return NAMED[code] ?? null
}

export type Recorded = { accelerator: string } | { error: string } | null

/**
 * The accelerator for a key event, an error to show, or null while only modifiers are held.
 * Escape is kept for cancelling; a plain letter or digit needs a modifier (it would block typing
 * everywhere); F-keys and PrintScreen may stand alone.
 */
export function acceleratorFor(e: KeyLike): Recorded {
  if (e.code === 'Escape') return { error: 'Escape cancels; choose another key.' }
  const key = keyName(e.code)
  if (!key) return MODIFIER_CODES.has(e.code) ? null : { error: 'That key cannot be used for a hotkey.' }
  const mods: string[] = []
  if (e.ctrlKey) mods.push('Ctrl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (e.metaKey) mods.push('Super')
  const standalone = /^F\d+$/.test(key) || key === 'PrintScreen'
  if (!mods.length && !standalone) return { error: 'Add Ctrl, Alt or Shift: a single key would stop working everywhere else.' }
  if (mods.length === 1 && mods[0] === 'Shift' && !standalone) return { error: 'Shift with a letter or digit would block typing; add Ctrl or Alt.' }
  return { accelerator: [...mods, key].join('+') }
}

/** How a combination is written for people ("Ctrl+PrintScreen" → "Ctrl + PrtScn"). */
export function formatAccelerator(acc: string): string {
  if (!acc) return 'Off'
  return acc
    .split('+')
    .map((k) => ({ PrintScreen: 'PrtScn', Super: 'Win', Up: '↑', Down: '↓', Left: '←', Right: '→' })[k] ?? k)
    .join(' + ')
}
