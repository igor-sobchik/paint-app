// The application menu. Accelerators are shown but not registered: the window handles every
// shortcut itself (so Ctrl+Z in a text field edits the text, not the drawing).

import { app, Menu, shell, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'

export type ThemeName = 'system' | 'light' | 'dark'

/** Items the window greys out (Crop to content without content…), by action id. */
const enabled: Record<string, boolean> = {}

/** Applies the window's enabled states to the current menu (and to menus built later). */
export function setMenuEnabled(state: Record<string, boolean>): void {
  const menu = Menu.getApplicationMenu()
  for (const [id, on] of Object.entries(state)) {
    enabled[id] = on
    const it = menu?.getMenuItemById(id)
    if (it) it.enabled = on
  }
}

export function buildMenu(win: () => BrowserWindow | null, theme: ThemeName, setTheme: (t: ThemeName) => void): Menu {
  const send = (action: string, payload: Record<string, unknown> = {}) => win()?.webContents.send('menu', { action, ...payload })
  const item = (label: string, action: string, accelerator?: string, extra: Partial<MenuItemConstructorOptions> = {}): MenuItemConstructorOptions => ({
    id: action,
    enabled: enabled[action] ?? true,
    label,
    accelerator,
    registerAccelerator: false,
    click: () => send(action),
    ...extra
  })
  const sep: MenuItemConstructorOptions = { type: 'separator' }
  const isMac = process.platform === 'darwin'

  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: '&File',
      submenu: [
        item('New…', 'new', 'CmdOrCtrl+N'),
        item('New from clipboard', 'newFromClipboard', 'CmdOrCtrl+Shift+N'),
        item('Open…', 'open', 'CmdOrCtrl+O'),
        sep,
        item('Save', 'save', 'CmdOrCtrl+S'),
        item('Save as…', 'saveAs', 'CmdOrCtrl+Shift+S'),
        item('Export…', 'export', 'CmdOrCtrl+E'),
        sep,
        item('Insert image…', 'insertImage', 'CmdOrCtrl+I'),
        {
          label: 'Screenshot',
          submenu: [item('Region…', 'shotRegion', 'CmdOrCtrl+Shift+R'), item('Window…', 'shotWindow', 'CmdOrCtrl+Shift+W'), item('Full screen…', 'shotScreen', 'CmdOrCtrl+Shift+F')]
        },
        sep,
        item('Close tab', 'closeTab', 'CmdOrCtrl+W'),
        item('Close other tabs', 'closeOthers'),
        item('Close all tabs', 'closeAll', 'CmdOrCtrl+Alt+W'),
        isMac ? { role: 'close' } : { role: 'quit', label: 'Exit' }
      ]
    },
    {
      label: '&Edit',
      submenu: [
        item('Undo', 'undo', 'CmdOrCtrl+Z'),
        item('Redo', 'redo', 'CmdOrCtrl+Y'),
        sep,
        item('Cut', 'cut', 'CmdOrCtrl+X'),
        item('Copy', 'copy', 'CmdOrCtrl+C'),
        item('Paste', 'paste', 'CmdOrCtrl+V'),
        item('Duplicate', 'duplicate', 'CmdOrCtrl+D'),
        item('Delete', 'delete', 'Delete'),
        sep,
        item('Select all', 'selectAll', 'CmdOrCtrl+A'),
        item('Deselect', 'deselect', 'CmdOrCtrl+Shift+A'),
        item('Invert selection', 'invertSelection', 'CmdOrCtrl+Shift+I'),
        sep,
        item('Settings…', 'settings', 'CmdOrCtrl+,')
      ]
    },
    {
      label: '&View',
      submenu: [
        item('Zoom in', 'zoomIn', 'CmdOrCtrl+='),
        item('Zoom out', 'zoomOut', 'CmdOrCtrl+-'),
        item('Actual size', 'zoom100', 'CmdOrCtrl+1'),
        item('Fit to window', 'zoomFit', 'CmdOrCtrl+0'),
        sep,
        item('Toggle grid', 'toggleGrid', 'CmdOrCtrl+G'),
        item('Toggle rulers', 'toggleRulers', 'CmdOrCtrl+R'),
        item('Toggle side panel', 'toggleSidebar', 'CmdOrCtrl+B'),
        sep,
        {
          label: 'Theme',
          submenu: (['system', 'light', 'dark'] as ThemeName[]).map((t) => ({
            id: `theme-${t}`,
            label: t[0].toUpperCase() + t.slice(1),
            type: 'radio',
            checked: theme === t,
            click: () => setTheme(t)
          }))
        },
        sep,
        item('Command palette…', 'palette', 'CmdOrCtrl+Shift+P'),
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [sep, { role: 'toggleDevTools' as const }, { role: 'reload' as const }])
      ]
    },
    {
      label: '&Image',
      submenu: [
        item('Crop to selection', 'crop', 'CmdOrCtrl+Shift+X'),
        item('Crop to content', 'cropContent', 'CmdOrCtrl+Alt+X'),
        item('Resize…', 'resize', 'CmdOrCtrl+Shift+E'),
        item('Canvas size…', 'canvasSize', 'CmdOrCtrl+Shift+C'),
        sep,
        item('Rotate 90° right', 'rotateCw', 'CmdOrCtrl+]'),
        item('Rotate 90° left', 'rotateCcw', 'CmdOrCtrl+['),
        item('Rotate 180°', 'rotate180'),
        item('Flip horizontal', 'flipH', 'Shift+H'),
        item('Flip vertical', 'flipV', 'Shift+V'),
        sep,
        item('Bring to front', 'toFront', 'CmdOrCtrl+Shift+]'),
        item('Bring forward', 'forward', 'CmdOrCtrl+Alt+]'),
        item('Send backward', 'backward', 'CmdOrCtrl+Alt+['),
        item('Send to back', 'toBack', 'CmdOrCtrl+Shift+['),
        sep,
        item('Rasterize selection', 'rasterize'),
        item('Flatten image', 'flatten')
      ]
    },
    {
      label: '&Help',
      submenu: [
        item('Keyboard shortcuts', 'shortcuts', 'F1'),
        { label: 'Open the app folder', click: () => void shell.openPath(app.getAppPath()) },
        item('About PaintApp', 'about')
      ]
    }
  ]
  return Menu.buildFromTemplate(template)
}
