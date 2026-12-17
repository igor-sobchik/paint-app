// The command registry: one list drives the keyboard shortcuts, the command palette, the menu
// actions sent by the main process and the shortcuts dialog.

import * as cmd from './commands'
import { copyRecognized, recognizeText, screenshotText } from './textRecognition'
import { useEditor, TOOL_INFO, type ToolId } from './store/editor'
import { editor } from './tools/controller'
import { isMod } from './lib/platform'

export interface Command {
  id: string
  label: string
  /** Written the Windows way ("Ctrl+Shift+P"); shown per platform. */
  keys?: string
  group: 'File' | 'Edit' | 'View' | 'Image' | 'Tools' | 'Select' | 'Help'
  run: () => void
  /** Hidden from the palette (the tools have their own list there). */
  hidden?: boolean
}

const st = () => useEditor.getState()
const dlg = (d: Parameters<ReturnType<typeof st>['openDialog']>[0]) => () => st().openDialog(d)

export const COMMANDS: Command[] = [
  { id: 'new', label: 'New…', keys: 'Ctrl+N', group: 'File', run: dlg({ kind: 'new' }) },
  { id: 'newFromClipboard', label: 'New from clipboard', keys: 'Ctrl+Shift+N', group: 'File', run: () => void cmd.newFromClipboard() },
  { id: 'open', label: 'Open…', keys: 'Ctrl+O', group: 'File', run: () => void cmd.openFiles() },
  { id: 'save', label: 'Save', keys: 'Ctrl+S', group: 'File', run: () => void cmd.save() },
  { id: 'saveAs', label: 'Save as…', keys: 'Ctrl+Shift+S', group: 'File', run: () => void cmd.saveAs() },
  { id: 'saveTempCopyPath', label: 'Save to temp folder and copy path', group: 'File', run: () => void cmd.saveToTemp('copyPath') },
  { id: 'saveTempReveal', label: 'Save to temp folder and show in Explorer', group: 'File', run: () => void cmd.saveToTemp('reveal') },
  { id: 'export', label: 'Export…', keys: 'Ctrl+E', group: 'File', run: dlg({ kind: 'export' }) },
  { id: 'insertImage', label: 'Insert image…', keys: 'Ctrl+I', group: 'File', run: () => void cmd.insertImageDialog() },
  { id: 'shotRegion', label: 'Screenshot: region…', keys: 'Ctrl+Shift+R', group: 'File', run: () => void cmd.screenshotRegion() },
  { id: 'shotHotkey', label: 'Screenshot: region (global hotkey)', group: 'File', hidden: true, run: () => void cmd.screenshotRegion(cmd.hotkeyShotOptions) },
  { id: 'shotRegionNew', label: 'Screenshot: region to a new tab', group: 'File', run: () => void cmd.screenshotRegion({ ...cmd.defaultShotOptions, target: 'newTab' }) },
  { id: 'shotText', label: 'Screenshot: region to text…', group: 'File', run: () => void screenshotText() },
  { id: 'shotWindow', label: 'Screenshot: window…', keys: 'Ctrl+Shift+W', group: 'File', run: dlg({ kind: 'screenshot', mode: 'window' }) },
  { id: 'shotScreen', label: 'Screenshot: full screen…', keys: 'Ctrl+Shift+F', group: 'File', run: dlg({ kind: 'screenshot', mode: 'screen' }) },
  { id: 'closeTab', label: 'Close tab', keys: 'Ctrl+W', group: 'File', run: () => {
      const t = st().activeTab()
      if (t) cmd.closeTab(t.id)
    } },
  { id: 'closeOthers', label: 'Close other tabs', group: 'File', run: () => {
      const t = st().activeTab()
      if (t) cmd.closeOtherTabs(t.id)
    } },
  { id: 'closeAll', label: 'Close all tabs', keys: 'Ctrl+Alt+W', group: 'File', run: cmd.closeAllTabs },

  { id: 'undo', label: 'Undo', keys: 'Ctrl+Z', group: 'Edit', run: () => st().undo() },
  { id: 'redo', label: 'Redo', keys: 'Ctrl+Y / Ctrl+Shift+Z', group: 'Edit', run: () => st().redo() },
  { id: 'cut', label: 'Cut', keys: 'Ctrl+X', group: 'Edit', run: () => void cmd.copySelection(true) },
  { id: 'copy', label: 'Copy', keys: 'Ctrl+C', group: 'Edit', run: () => void cmd.copySelection(false) },
  { id: 'paste', label: 'Paste', keys: 'Ctrl+V', group: 'Edit', run: () => void cmd.paste() },
  { id: 'duplicate', label: 'Duplicate', keys: 'Ctrl+D', group: 'Edit', run: cmd.duplicateSelection },
  { id: 'delete', label: 'Delete', keys: 'Delete', group: 'Edit', run: cmd.deleteSelection },
  { id: 'selectAll', label: 'Select all', keys: 'Ctrl+A', group: 'Select', run: cmd.selectAll },
  { id: 'deselect', label: 'Deselect', keys: 'Ctrl+Shift+A / Esc', group: 'Select', run: cmd.deselect },
  { id: 'invertSelection', label: 'Invert selection', keys: 'Ctrl+Shift+I', group: 'Select', run: cmd.invertSelection },
  { id: 'settings', label: 'Settings…', keys: 'Ctrl+,', group: 'Edit', run: dlg({ kind: 'settings' }) },

  { id: 'zoomIn', label: 'Zoom in', keys: 'Ctrl++', group: 'View', run: cmd.zoomIn },
  { id: 'zoomOut', label: 'Zoom out', keys: 'Ctrl+-', group: 'View', run: cmd.zoomOut },
  { id: 'zoom100', label: 'Actual size (100%)', keys: 'Ctrl+1', group: 'View', run: cmd.zoomActual },
  { id: 'zoomFit', label: 'Fit to window', keys: 'Ctrl+0', group: 'View', run: cmd.zoomFit },
  { id: 'toggleGrid', label: 'Toggle pixel grid', keys: 'Ctrl+G', group: 'View', run: () => {
      st().setUi({ grid: !st().ui.grid })
      editor.requestDraw()
    } },
  { id: 'toggleRulers', label: 'Toggle rulers', keys: 'Ctrl+R', group: 'View', run: () => {
      st().setUi({ rulers: !st().ui.rulers })
      editor.requestDraw()
    } },
  { id: 'toggleSidebar', label: 'Toggle side panel', keys: 'Ctrl+B', group: 'View', run: () => st().setUi({ sidebarOpen: !st().ui.sidebarOpen }) },
  { id: 'palette', label: 'Command palette…', keys: 'Ctrl+Shift+P', group: 'View', run: () => st().setUi({ palette: true }), hidden: true },
  { id: 'themeSystem', label: 'Theme: System', group: 'View', run: () => applyTheme('system') },
  { id: 'themeLight', label: 'Theme: Light', group: 'View', run: () => applyTheme('light') },
  { id: 'themeDark', label: 'Theme: Dark', group: 'View', run: () => applyTheme('dark') },

  { id: 'crop', label: 'Crop to selection', keys: 'Ctrl+Shift+X', group: 'Image', run: cmd.cropToSelection },
  { id: 'cropContent', label: 'Crop to content', keys: 'Ctrl+Alt+X', group: 'Image', run: cmd.cropToContent },
  { id: 'resize', label: 'Resize…', keys: 'Ctrl+Shift+E', group: 'Image', run: dlg({ kind: 'resize' }) },
  { id: 'canvasSize', label: 'Canvas size…', keys: 'Ctrl+Shift+C', group: 'Image', run: dlg({ kind: 'canvasSize' }) },
  { id: 'rotateCw', label: 'Rotate 90° right', keys: 'Ctrl+]', group: 'Image', run: () => cmd.rotate(90) },
  { id: 'rotateCcw', label: 'Rotate 90° left', keys: 'Ctrl+[', group: 'Image', run: () => cmd.rotate(-90) },
  { id: 'rotate180', label: 'Rotate 180°', group: 'Image', run: () => cmd.rotate(180) },
  { id: 'flipH', label: 'Flip horizontal', keys: 'Shift+H', group: 'Image', run: () => cmd.flip('x') },
  { id: 'flipV', label: 'Flip vertical', keys: 'Shift+V', group: 'Image', run: () => cmd.flip('y') },
  { id: 'toFront', label: 'Bring to front', keys: 'Ctrl+Shift+]', group: 'Image', run: () => cmd.reorder('toFront') },
  { id: 'forward', label: 'Bring forward', keys: 'Ctrl+Alt+]', group: 'Image', run: () => cmd.reorder('forward') },
  { id: 'backward', label: 'Send backward', keys: 'Ctrl+Alt+[', group: 'Image', run: () => cmd.reorder('backward') },
  { id: 'toBack', label: 'Send to back', keys: 'Ctrl+Shift+[', group: 'Image', run: () => cmd.reorder('toBack') },
  { id: 'recognizeText', label: 'Recognize text (copy text from the picture)', keys: 'Ctrl+Shift+T', group: 'Image', run: () => void recognizeText() },
  { id: 'copyAllText', label: 'Recognize text: copy all text', group: 'Image', hidden: true, run: () => void copyRecognized('all') },
  { id: 'rasterize', label: 'Rasterize selection', group: 'Image', run: cmd.rasterizeSelection },
  { id: 'flatten', label: 'Flatten image', group: 'Image', run: cmd.flatten },
  { id: 'alignLeft', label: 'Align left', group: 'Image', run: () => cmd.alignSelection('left') },
  { id: 'alignHCenter', label: 'Align horizontal centre', group: 'Image', run: () => cmd.alignSelection('hcenter') },
  { id: 'alignRight', label: 'Align right', group: 'Image', run: () => cmd.alignSelection('right') },
  { id: 'alignTop', label: 'Align top', group: 'Image', run: () => cmd.alignSelection('top') },
  { id: 'alignVCenter', label: 'Align vertical centre', group: 'Image', run: () => cmd.alignSelection('vcenter') },
  { id: 'alignBottom', label: 'Align bottom', group: 'Image', run: () => cmd.alignSelection('bottom') },

  { id: 'shortcuts', label: 'Keyboard shortcuts', keys: 'F1', group: 'Help', run: dlg({ kind: 'shortcuts' }) },
  { id: 'about', label: 'About PaintApp', group: 'Help', run: dlg({ kind: 'about' }) },

  ...(Object.keys(TOOL_INFO) as ToolId[]).map(
    (t): Command => ({ id: `tool:${t}`, label: `Tool: ${TOOL_INFO[t].label}`, keys: TOOL_INFO[t].key, group: 'Tools', run: () => cmd.setTool(t) })
  )
]

export function runCommand(id: string): boolean {
  const c = COMMANDS.find((x) => x.id === id)
  if (!c) return false
  c.run()
  return true
}

export function applyTheme(theme: 'system' | 'light' | 'dark'): void {
  st().setTheme(theme)
  void window.api.setTheme(theme)
}

/** Parses "Ctrl+Shift+P" into a matcher for a keyboard event (the first alternative only). */
function matchesKeys(e: KeyboardEvent, keys: string): boolean {
  for (const alt of keys.split(' / ')) {
    const parts = alt.split('+')
    let key = parts.pop() ?? ''
    if (alt.endsWith('++')) key = '+'
    const need = { ctrl: parts.includes('Ctrl'), shift: parts.includes('Shift'), alt: parts.includes('Alt') }
    const ctrl = isMod(e)
    if (ctrl !== need.ctrl || e.shiftKey !== need.shift || e.altKey !== need.alt) continue
    const k = e.key
    const code = e.code
    const ok =
      key === '+'
        ? k === '+' || k === '=' || code === 'Equal' || code === 'NumpadAdd'
        : key === '-'
          ? k === '-' || code === 'Minus' || code === 'NumpadSubtract'
          : key === 'Esc'
            ? k === 'Escape'
            : key === ','
              ? k === ','
              : key === '['
                ? code === 'BracketLeft'
                : key === ']'
                  ? code === 'BracketRight'
                  : key.length === 1
                    ? k.toUpperCase() === key.toUpperCase() || code === `Key${key.toUpperCase()}` || code === `Digit${key}`
                    : k === key
    if (ok) return true
  }
  return false
}

/** The command bound to a keyboard event, if any. */
export function commandForKey(e: KeyboardEvent): Command | null {
  const mod = isMod(e)
  for (const c of COMMANDS) {
    if (!c.keys) continue
    // Single-letter tool keys and Shift+letter flips only without the modifier.
    if (!mod && c.keys.length === 1 && !e.shiftKey && !e.altKey && e.key.toUpperCase() === c.keys) return c
    if (c.keys.length === 1) continue
    if (matchesKeys(e, c.keys)) return c
  }
  return null
}
