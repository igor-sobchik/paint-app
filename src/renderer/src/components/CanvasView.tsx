// The canvas viewport: two stacked canvases (scene + overlay) driven by the editor controller,
// the in-place text editor, drag-and-drop of image files and the context menu.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import * as cmd from '../commands'
import { fontString, LINE_HEIGHT, measureText } from '../model/render'
import type { TextObject } from '../model/types'
import { useEditor } from '../store/editor'
import { editor } from '../tools/controller'
import { ContextMenu, type MenuEntry } from './ContextMenu'
import { TextLayer } from './TextLayer'
import { recognizeText } from '../textRecognition'

export function CanvasView() {
  const hostRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const activeId = useEditor((s) => s.activeId)
  const tab = useEditor((s) => s.tabs.find((t) => t.id === s.activeId) ?? null)
  const tool = useEditor((s) => s.tool)
  const grid = useEditor((s) => s.ui.grid)
  const rulers = useEditor((s) => s.ui.rulers)
  const options = useEditor((s) => s.options)
  const theme = useEditor((s) => s.theme)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [cursor, setCursor] = useState('default')
  const [dropping, setDropping] = useState(false)

  // Attach the controller once.
  useLayoutEffect(() => {
    const scene = sceneRef.current!
    const overlay = overlayRef.current!
    editor.attach(scene, overlay)
    editor.onCursorChange = setCursor
    const host = hostRef.current!
    const ro = new ResizeObserver(() => {
      const r = host.getBoundingClientRect()
      editor.resize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height)))
    })
    ro.observe(host)
    const r = host.getBoundingClientRect()
    editor.resize(Math.max(1, Math.round(r.width)), Math.max(1, Math.round(r.height)))
    return () => {
      ro.disconnect()
      editor.onCursorChange = null
    }
  }, [])

  // Repaint whenever anything visible changes.
  useEffect(() => {
    editor.requestDraw()
  }, [tab, tool, grid, rulers, options])

  // Theme change: colours of the viewport.
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => {
      editor.readColors()
      editor.requestDraw()
    }
    requestAnimationFrame(update)
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [theme])

  // A new tab fits its canvas when it gets its first size.
  const fittedRef = useRef<string | null>(null)
  useEffect(() => {
    if (activeId && fittedRef.current !== activeId) {
      fittedRef.current = activeId
      const v = tab?.view
      if (v && v.zoom === 1 && v.panX === 0 && v.panY === 0) requestAnimationFrame(() => editor.fit())
      // A tab whose view comes from another window size (the last session, a maximize while
      // another tab was shown) is centred again.
      else requestAnimationFrame(() => editor.centerView())
    }
  }, [activeId, tab?.view])

  // A canvas that changed size (crop, resize, rotate, also through undo) is fitted into the view.
  const docW = tab?.doc.width
  const docH = tab?.doc.height
  const sizeRef = useRef<string>('')
  useEffect(() => {
    const key = `${activeId}:${docW}x${docH}`
    if (sizeRef.current && sizeRef.current.startsWith(`${activeId}:`) && sizeRef.current !== key) {
      // Resized by the canvas handles: same zoom, centred; any other size change: fitted.
      const keep = editor.consumeKeepView()
      requestAnimationFrame(() => (keep ? editor.centerView() : editor.fit()))
    }
    sizeRef.current = key
  }, [activeId, docW, docH])

  // Wheel must be non-passive to stop the page from scrolling.
  useEffect(() => {
    const el = overlayRef.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      editor.wheel(e)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  const onContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    const s = useEditor.getState()
    if (s.tool === 'picker' || s.tool === 'fill' || s.tool === 'polygon') return
    // Right-click selects the object under the cursor when nothing is selected.
    const t = s.activeTab()
    if (t && !t.selection.length && (s.tool === 'select' || s.tool === 'rectSelect' || s.tool === 'lasso')) {
      const rect = overlayRef.current!.getBoundingClientRect()
      const world = editor.screenToWorld({ x: e.clientX - rect.left, y: e.clientY - rect.top })
      const hit = [...t.doc.objects].reverse().find((o) => !o.hidden && !o.locked && editorHit(o.id, world))
      if (hit) s.select([hit.id])
    }
    setMenu({ x: e.clientX, y: e.clientY })
  }, [])

  const editing = tab?.editingTextId ? (tab.doc.objects.find((o) => o.id === tab.editingTextId) as TextObject | undefined) : undefined

  return (
    <div
      ref={hostRef}
      className={`canvas-host${dropping ? ' dropping' : ''}`}
      data-testid="canvas-host"
      onDragOver={(e) => {
        if ([...e.dataTransfer.types].includes('Files')) {
          e.preventDefault()
          setDropping(true)
        }
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDropping(false)
        const rect = overlayRef.current!.getBoundingClientRect()
        const world = editor.screenToWorld({ x: e.clientX - rect.left, y: e.clientY - rect.top })
        void dropFiles([...e.dataTransfer.files], world)
      }}
    >
      <canvas ref={sceneRef} className="scene" />
      <canvas
        ref={overlayRef}
        className="overlay"
        data-testid="canvas"
        style={{ cursor }}
        tabIndex={0}
        // The default mousedown focus change would blur a text editor that opens in this very
        // handler; focus is moved by hand instead.
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (useEditor.getState().activeTab()?.editingTextId) {
            // A click outside the text editor finishes the text (the editor commits on blur).
            ;(document.activeElement as HTMLElement | null)?.blur()
            return
          }
          if (document.activeElement && document.activeElement !== document.body) (document.activeElement as HTMLElement).blur()
          overlayRef.current?.focus()
          editor.pointerDown(e.nativeEvent)
        }}
        onPointerMove={(e) => editor.pointerMove(e.nativeEvent)}
        onPointerUp={(e) => editor.pointerUp(e.nativeEvent)}
        onPointerCancel={(e) => editor.pointerUp(e.nativeEvent)}
        onPointerLeave={() => editor.pointerLeave()}
        onDoubleClick={(e) => editor.doubleClick(e.nativeEvent)}
        onContextMenu={onContextMenu}
      />
      <TextLayer />
      {editing && tab && <TextEditor key={editing.id} obj={editing} zoom={tab.view.zoom} panX={tab.view.panX} panY={tab.view.panY} />}
      {!tab && <EmptyState />}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={canvasMenu()} onClose={() => setMenu(null)} />}
    </div>
  )
}

function editorHit(id: string, world: { x: number; y: number }): boolean {
  const t = useEditor.getState().activeTab()
  const o = t?.doc.objects.find((x) => x.id === id)
  if (!o || !t) return false
  const { hitTest } = editorGeometry
  return hitTest(o, world, editor.tol, t.assets)
}

import * as editorGeometry from '../model/geometry'

async function dropFiles(files: File[], at: { x: number; y: number }): Promise<void> {
  const s = useEditor.getState()
  for (const f of files) {
    const bytes = new Uint8Array(await f.arrayBuffer())
    const path = window.api.pathForFile(f)
    if (/\.paint$/i.test(f.name) || !s.activeTab()) await cmd.openBytes(bytes, f.name, path || null)
    else await cmd.insertImageBytes(bytes, f.name, { x: Math.round(at.x), y: Math.round(at.y) })
  }
}

function canvasMenu(): MenuEntry[] {
  const s = useEditor.getState()
  const tab = s.activeTab()
  const sel = s.selectedObjects()
  const has = sel.length > 0
  const one = sel.length === 1 ? sel[0] : null
  const hasRegion = !!tab?.region
  return [
    { label: 'Cut', shortcut: 'Ctrl+X', disabled: !has, onSelect: () => void cmd.copySelection(true) },
    { label: 'Copy', shortcut: 'Ctrl+C', disabled: !has && !hasRegion, onSelect: () => void cmd.copySelection(false) },
    { label: 'Paste', shortcut: 'Ctrl+V', onSelect: () => void cmd.paste() },
    { label: 'Duplicate', shortcut: 'Ctrl+D', disabled: !has, onSelect: cmd.duplicateSelection },
    { label: 'Delete', shortcut: 'Delete', disabled: !has, onSelect: cmd.deleteSelection },
    'separator',
    { label: 'Select all', shortcut: 'Ctrl+A', onSelect: cmd.selectAll },
    { label: hasRegion ? 'Recognize text in selection' : 'Recognize text', shortcut: 'Ctrl+Shift+T', disabled: !tab, testId: 'ctx-recognize-text', onSelect: () => void recognizeText() },
    { label: 'Crop to selection', shortcut: 'Ctrl+Shift+X', disabled: !has && !hasRegion, onSelect: cmd.cropToSelection },
    { label: 'Crop to content', shortcut: 'Ctrl+Alt+X', disabled: !tab || !cmd.hasContent(tab.doc), testId: 'ctx-crop-content', onSelect: cmd.cropToContent },
    'separator',
    ...(one?.type === 'text' ? ([{ label: 'Edit text', shortcut: 'Enter', onSelect: () => editor.startTextEdit(one.id) }, 'separator'] as MenuEntry[]) : []),
    { label: 'Bring to front', shortcut: 'Ctrl+Shift+]', disabled: !has, onSelect: () => cmd.reorder('toFront') },
    { label: 'Bring forward', shortcut: 'Ctrl+Alt+]', disabled: !has, onSelect: () => cmd.reorder('forward') },
    { label: 'Send backward', shortcut: 'Ctrl+Alt+[', disabled: !has, onSelect: () => cmd.reorder('backward') },
    { label: 'Send to back', shortcut: 'Ctrl+Shift+[', disabled: !has, onSelect: () => cmd.reorder('toBack') },
    'separator',
    { label: has ? 'Rotate selection 90° right' : 'Rotate canvas 90° right', shortcut: 'Ctrl+]', onSelect: () => cmd.rotate(90) },
    { label: has ? 'Rotate selection 90° left' : 'Rotate canvas 90° left', shortcut: 'Ctrl+[', onSelect: () => cmd.rotate(-90) },
    { label: has ? 'Flip selection horizontal' : 'Flip canvas horizontal', shortcut: 'Shift+H', onSelect: () => cmd.flip('x') },
    { label: has ? 'Flip selection vertical' : 'Flip canvas vertical', shortcut: 'Shift+V', onSelect: () => cmd.flip('y') },
    'separator',
    { label: 'Rasterize', disabled: !has, onSelect: cmd.rasterizeSelection },
    { label: one?.locked ? 'Unlock' : 'Lock', disabled: !one, onSelect: () => one && cmd.setObjectFlag(one.id, { locked: !one.locked }) },
    { label: 'Properties', onSelect: () => s.setUi({ sidebarOpen: true, sidebarTab: 'properties' }) }
  ]
}

function EmptyState() {
  const openDialog = useEditor((s) => s.openDialog)
  return (
    <div className="empty-state" data-testid="empty-state">
      <div className="empty-card">
        <h2>No image open</h2>
        <p className="muted">Create a new canvas, open a file, paste from the clipboard or take a screenshot.</p>
        <div className="empty-actions">
          <button className="btn btn-primary" onClick={() => openDialog({ kind: 'new' })}>
            New…
          </button>
          <button className="btn" onClick={() => void cmd.openFiles()}>
            Open…
          </button>
          <button className="btn" onClick={() => void cmd.newFromClipboard()}>
            From clipboard
          </button>
          <button className="btn" onClick={() => void cmd.screenshotRegion()}>
            Screenshot…
          </button>
        </div>
      </div>
    </div>
  )
}

/** The in-place text editor: a textarea over the text object, same font and zoom. */
function TextEditor({ obj, zoom, panX, panY }: { obj: TextObject; zoom: number; panX: number; panY: number }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(obj.text)
  const textRef = useRef(text)
  textRef.current = text
  const done = useRef(false)
  const liveObj = useEditor((s) => s.activeTab()?.doc.objects.find((o) => o.id === obj.id) as TextObject | undefined) ?? obj

  useEffect(() => {
    const el = ref.current!
    el.focus()
    el.select()
    // Measure the live object while typing so handles and the layer thumbnail follow.
    return () => {
      if (!done.current) editor.finishTextEdit(obj.id, textRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const commit = (cancel = false) => {
    if (done.current) return
    done.current = true
    editor.finishTextEdit(obj.id, textRef.current, cancel)
  }

  const m = measureText({ ...liveObj, text: text || ' ' })
  const left = panX + liveObj.x * zoom
  const top = panY + liveObj.y * zoom
  const lineHeight = Math.round(liveObj.fontSize * LINE_HEIGHT)
  return (
    <textarea
      ref={ref}
      className="text-editor"
      data-testid="text-editor"
      value={text}
      spellCheck={false}
      onChange={(e) => {
        setText(e.target.value)
        // Keep the object's size in step (not a history step).
        useEditor.getState().preview((doc) => ({
          ...doc,
          objects: doc.objects.map((o) => (o.id === obj.id ? { ...(o as TextObject), text: e.target.value, w: measureText({ ...(o as TextObject), text: e.target.value || ' ' }).w, h: measureText({ ...(o as TextObject), text: e.target.value || ' ' }).h } : o))
        }))
      }}
      onBlur={() => commit(false)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') {
          e.preventDefault()
          commit(true)
        } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          commit(false)
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        left,
        top,
        width: Math.max(40, m.w + 8),
        height: m.h + 4,
        font: fontString(liveObj),
        lineHeight: `${lineHeight}px`,
        color: liveObj.color,
        textAlign: liveObj.align,
        textDecoration: [liveObj.underline ? 'underline' : '', liveObj.strike ? 'line-through' : ''].join(' ').trim() || undefined,
        transform: `scale(${zoom}) rotate(${(liveObj.rotation * 180) / Math.PI}deg)`,
        transformOrigin: '0 0',
        background: liveObj.background ?? 'transparent',
        padding: `${Math.round(lineHeight - liveObj.fontSize) / 2}px 2px 0`
      }}
    />
  )
}
