import { describe, expect, it } from 'vitest'
import { acceleratorFor, formatAccelerator, keyName } from './accelerator'

const ev = (code: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }> = {}) => ({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods })

describe('recording a hotkey', () => {
  it('uses the physical key, whatever the layout', () => {
    // On a Russian layout KeyS types "ы"; the code is still KeyS.
    expect(acceleratorFor(ev('KeyS', { ctrlKey: true, altKey: true }))).toEqual({ accelerator: 'Ctrl+Alt+S' })
    expect(acceleratorFor(ev('Digit5', { ctrlKey: true, shiftKey: true }))).toEqual({ accelerator: 'Ctrl+Shift+5' })
  })
  it('accepts PrintScreen and F-keys alone or with modifiers', () => {
    expect(acceleratorFor(ev('PrintScreen'))).toEqual({ accelerator: 'PrintScreen' })
    expect(acceleratorFor(ev('PrintScreen', { ctrlKey: true }))).toEqual({ accelerator: 'Ctrl+PrintScreen' })
    expect(acceleratorFor(ev('F9'))).toEqual({ accelerator: 'F9' })
    expect(acceleratorFor(ev('F11', { ctrlKey: true, altKey: true, shiftKey: true }))).toEqual({ accelerator: 'Ctrl+Alt+Shift+F11' })
  })
  it('waits while only modifiers are held', () => {
    expect(acceleratorFor(ev('ControlLeft', { ctrlKey: true }))).toBeNull()
    expect(acceleratorFor(ev('ShiftRight', { shiftKey: true, ctrlKey: true }))).toBeNull()
  })
  it('refuses combinations that would break typing, and Escape', () => {
    expect(acceleratorFor(ev('KeyA'))).toHaveProperty('error')
    expect(acceleratorFor(ev('KeyA', { shiftKey: true }))).toHaveProperty('error')
    expect(acceleratorFor(ev('Escape', { ctrlKey: true }))).toHaveProperty('error')
  })
  it('names keys the way Electron expects', () => {
    expect(keyName('ArrowUp')).toBe('Up')
    expect(keyName('Numpad7')).toBe('num7')
    expect(keyName('F24')).toBe('F24')
    expect(keyName('F25')).toBeNull()
    expect(keyName('ControlLeft')).toBeNull()
  })
  it('writes combinations for people', () => {
    expect(formatAccelerator('Ctrl+PrintScreen')).toBe('Ctrl + PrtScn')
    expect(formatAccelerator('')).toBe('Off')
  })
})
