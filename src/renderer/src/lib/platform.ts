// Windows vs macOS: the shortcut modifier and how shortcuts are written. Labels are written the
// Windows way ("Ctrl+Shift+P") and shown as macOS writes them there ("⇧⌘P").

export const isMac: boolean = typeof window !== 'undefined' && (window as { api?: { platform?: string } }).api?.platform === 'darwin'

export function isMod(e: { ctrlKey: boolean; metaKey: boolean }, mac = isMac): boolean {
  return mac ? e.metaKey : e.ctrlKey || e.metaKey
}

const MAC_MODIFIERS: Record<string, string> = { Ctrl: '⌘', Alt: '⌥', Shift: '⇧', Cmd: '⌘' }
const MAC_ORDER = ['⌃', '⌥', '⇧', '⌘']
const MAC_KEYS: Record<string, string> = { Enter: '↩', Delete: '⌫', Del: '⌫', Backspace: '⌫', Esc: 'Esc' }

function macCombo(combo: string): string {
  const parts = combo.split('+')
  const key = parts.pop() ?? ''
  const mods = parts.map((m) => MAC_MODIFIERS[m] ?? m)
  const symbols = [...new Set(mods.join('').split(''))].sort((a, b) => MAC_ORDER.indexOf(a) - MAC_ORDER.indexOf(b)).join('')
  const k = MAC_KEYS[key] ?? key
  return symbols && /^[a-z]{2,}/.test(k) ? `${symbols}-${k}` : symbols + k
}

/** A shortcut label for this system: unchanged on Windows; "Ctrl+Shift+P" is "⇧⌘P" on macOS. */
export function formatKeys(label: string, mac = isMac): string {
  if (!mac) return label
  return label
    .split(' / ')
    .map((part) => part.split('/').map(macCombo).join('/'))
    .join(' / ')
}
