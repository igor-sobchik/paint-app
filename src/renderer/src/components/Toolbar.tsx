// The top toolbar: file actions, undo / redo, screenshots, image operations, zoom and the menu.

import * as cmd from '../commands'
import { formatKeys } from '../lib/platform'
import { isDirty, useEditor } from '../store/editor'
import { editor } from '../tools/controller'
import { Icons } from './Icons'
import { MenuButton, type MenuEntry } from './ContextMenu'
import { applyTheme } from '../shortcuts'
import { recognizeText, screenshotText, useTextLayer } from '../textRecognition'

export function Toolbar() {
  const tab = useEditor((s) => s.tabs.find((t) => t.id === s.activeId) ?? null)
  const sidebarOpen = useEditor((s) => s.ui.sidebarOpen)
  const setUi = useEditor((s) => s.setUi)
  const openDialog = useEditor((s) => s.openDialog)
  const undo = useEditor((s) => s.undo)
  const redo = useEditor((s) => s.redo)
  const theme = useEditor((s) => s.theme)
  const zoom = tab?.view.zoom ?? 1
  const hasSel = (tab?.selection.length ?? 0) > 0
  const canUndo = (tab?.past.length ?? 0) > 0
  const canRedo = (tab?.future.length ?? 0) > 0
  const pastLabel = tab?.label
  const textOn = useTextLayer((t) => t.status !== 'idle' && t.tabId === tab?.id)
  const hasRegion = !!tab?.region

  const shotItems: MenuEntry[] = [
    { label: 'Region…', shortcut: 'Ctrl+Shift+R', testId: 'shot-region', onSelect: () => void cmd.screenshotRegion() },
    { label: 'Window…', shortcut: 'Ctrl+Shift+W', testId: 'shot-window', onSelect: () => openDialog({ kind: 'screenshot', mode: 'window' }) },
    { label: 'Full screen…', shortcut: 'Ctrl+Shift+F', testId: 'shot-screen', onSelect: () => openDialog({ kind: 'screenshot', mode: 'screen' }) },
    'separator',
    { label: 'Region to text…', testId: 'shot-text', onSelect: () => void screenshotText() }
  ]
  const target = hasSel ? 'selection' : 'canvas'
  const rotateItems: MenuEntry[] = [
    { label: `Rotate ${target} 90° right`, shortcut: 'Ctrl+]', testId: 'rotate-cw', onSelect: () => cmd.rotate(90) },
    { label: `Rotate ${target} 90° left`, shortcut: 'Ctrl+[', onSelect: () => cmd.rotate(-90) },
    { label: `Rotate ${target} 180°`, onSelect: () => cmd.rotate(180) },
    'separator',
    { label: `Flip ${target} horizontal`, shortcut: 'Shift+H', testId: 'flip-h', onSelect: () => cmd.flip('x') },
    { label: `Flip ${target} vertical`, shortcut: 'Shift+V', onSelect: () => cmd.flip('y') }
  ]
  const imageItems: MenuEntry[] = [
    { label: 'Crop to selection', shortcut: 'Ctrl+Shift+X', disabled: !hasSel && !tab?.region, onSelect: cmd.cropToSelection },
    { label: 'Crop to content', shortcut: 'Ctrl+Alt+X', disabled: !tab || !cmd.hasContent(tab.doc), testId: 'crop-content', onSelect: cmd.cropToContent },
    { label: 'Resize…', shortcut: 'Ctrl+Shift+E', onSelect: () => openDialog({ kind: 'resize' }) },
    { label: 'Canvas size…', shortcut: 'Ctrl+Shift+C', onSelect: () => openDialog({ kind: 'canvasSize' }) },
    'separator',
    { label: 'Rasterize selection', disabled: !hasSel, onSelect: cmd.rasterizeSelection },
    { label: 'Flatten image', onSelect: cmd.flatten }
  ]
  const zoomItems: MenuEntry[] = [
    { label: 'Zoom in', shortcut: 'Ctrl++', onSelect: cmd.zoomIn },
    { label: 'Zoom out', shortcut: 'Ctrl+-', onSelect: cmd.zoomOut },
    'separator',
    ...[0.25, 0.5, 1, 2, 4, 8].map((z): MenuEntry => ({ label: `${z * 100}%`, checked: Math.abs(zoom - z) < 0.001, onSelect: () => editor.zoomTo(z) })),
    'separator',
    { label: 'Fit to window', shortcut: 'Ctrl+0', onSelect: cmd.zoomFit },
    { label: 'Actual size', shortcut: 'Ctrl+1', onSelect: cmd.zoomActual }
  ]
  const moreItems: MenuEntry[] = [
    { label: 'Export…', shortcut: 'Ctrl+E', onSelect: () => openDialog({ kind: 'export' }) },
    { label: 'New from clipboard', shortcut: 'Ctrl+Shift+N', onSelect: () => void cmd.newFromClipboard() },
    'separator',
    { label: 'Theme: System', checked: theme === 'system', onSelect: () => applyTheme('system') },
    { label: 'Theme: Light', checked: theme === 'light', onSelect: () => applyTheme('light') },
    { label: 'Theme: Dark', checked: theme === 'dark', onSelect: () => applyTheme('dark') },
    'separator',
    { label: 'Command palette…', shortcut: 'Ctrl+Shift+P', onSelect: () => setUi({ palette: true }) },
    { label: 'Keyboard shortcuts', shortcut: 'F1', onSelect: () => openDialog({ kind: 'shortcuts' }) },
    { label: 'Settings…', shortcut: 'Ctrl+,', onSelect: () => openDialog({ kind: 'settings' }) },
    { label: 'About PaintApp', onSelect: () => openDialog({ kind: 'about' }) }
  ]

  return (
    <header className="toolbar">
      <div className="brand" title="PaintApp">
        {Icons.brand()}
        <span>PaintApp</span>
      </div>
      <div className="group">
        <button className="btn btn-small" onClick={() => openDialog({ kind: 'new' })} title={`New image (${formatKeys('Ctrl+N')})`} data-testid="new">
          New
        </button>
        <button className="btn btn-small" onClick={() => void cmd.openFiles()} title={`Open an image or project (${formatKeys('Ctrl+O')})`} data-testid="open">
          Open…
        </button>
        <button className="btn btn-small" onClick={() => void cmd.save()} disabled={!tab} title={`Save (${formatKeys('Ctrl+S')})`} data-testid="save">
          Save{tab && isDirty(tab) ? ' •' : ''}
        </button>
        <button className="btn btn-small" onClick={() => void cmd.saveAs()} disabled={!tab} title={`Save as… (${formatKeys('Ctrl+Shift+S')})`} data-testid="save-as">
          Save as…
        </button>
      </div>
      <span className="toolbar-sep" />
      <div className="group">
        <button className="btn-icon" onClick={undo} disabled={!canUndo} title={canUndo ? `Undo ${pastLabel} (${formatKeys('Ctrl+Z')})` : 'Nothing to undo'} aria-label="Undo" data-testid="undo">
          {Icons.undo()}
        </button>
        <button className="btn-icon" onClick={redo} disabled={!canRedo} title={canRedo ? `Redo ${tab?.future[0]?.label} (${formatKeys('Ctrl+Y')})` : 'Nothing to redo'} aria-label="Redo" data-testid="redo">
          {Icons.redo()}
        </button>
      </div>
      <span className="toolbar-sep" />
      <div className="group">
        <MenuButton
          className="btn btn-small with-icon"
          label={
            <>
              {Icons.camera()} Screenshot ▾
            </>
          }
          items={shotItems}
          title="Capture a region, a window or a whole screen"
          testId="screenshot-menu"
        />
        <button className="btn btn-small with-icon" onClick={() => void cmd.insertImageDialog()} title={`Insert an image file into the canvas (${formatKeys('Ctrl+I')})`} data-testid="insert-image">
          {Icons.image()} Image…
        </button>
      </div>
      <span className="toolbar-sep" />
      <div className="group">
        <MenuButton className="btn btn-small with-icon" label={<>{Icons.rotate()} Rotate / Flip ▾</>} items={rotateItems} title="Rotate or flip the selection, or the whole canvas" testId="rotate-menu" />
        <button
          className={`btn btn-small with-icon${textOn ? ' on' : ''}`}
          onClick={() => void recognizeText()}
          disabled={!tab}
          aria-pressed={textOn}
          title={`${textOn ? 'Close the recognized text' : hasRegion ? 'Recognize the text in the selection, to select and copy it' : 'Recognize the text in the picture, to select and copy it'} (${formatKeys('Ctrl+Shift+T')})`}
          data-testid="recognize-text"
        >
          {Icons.textScan()} Text
        </button>
        <MenuButton className="btn btn-small with-icon" label={<>{Icons.resize()} Image ▾</>} items={imageItems} title="Crop, resize, canvas size, flatten" testId="image-menu" />
      </div>
      <span className="spacer" />
      <div className="group">
        <button className="btn-icon" onClick={cmd.zoomOut} title={`Zoom out (${formatKeys('Ctrl+-')})`} aria-label="Zoom out" disabled={!tab}>
          −
        </button>
        <MenuButton className="chip zoom-chip" label={<span data-testid="zoom-level">{Math.round(zoom * 100)}%</span>} items={zoomItems} title="Zoom" />
        <button className="btn-icon" onClick={cmd.zoomIn} title={`Zoom in (${formatKeys('Ctrl++')})`} aria-label="Zoom in" disabled={!tab}>
          +
        </button>
      </div>
      <button
        className={`btn-icon sidebar-toggle ${sidebarOpen ? 'on' : ''}`}
        onClick={() => setUi({ sidebarOpen: !sidebarOpen })}
        title={`${sidebarOpen ? 'Hide' : 'Show'} the layers & properties panel (${formatKeys('Ctrl+B')})`}
        aria-label="Toggle side panel"
        aria-pressed={sidebarOpen}
        data-testid="sidebar-toggle"
      >
        {Icons.sidebar()}
      </button>
      <MenuButton className="btn-icon" label={Icons.more()} items={moreItems} title="More" testId="more-menu" />
    </header>
  )
}
