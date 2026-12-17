import { useEffect, useRef } from 'react'
import * as cmd from './commands'
import { isMod } from './lib/platform'
import { commandForKey, runCommand } from './shortcuts'
import { useEditor } from './store/editor'
import { saveSessionNow } from './session'
import { textLayerKey } from './textRecognition'
import { editor } from './tools/controller'
import { CanvasView } from './components/CanvasView'
import { CommandPalette } from './components/CommandPalette'
import { Dialogs } from './components/Dialogs'
import { OptionsBar } from './components/OptionsBar'
import { Sidebar } from './components/Sidebar'
import { StatusBar } from './components/StatusBar'
import { TabBar } from './components/TabBar'
import { Toolbar } from './components/Toolbar'
import { ToolStrip } from './components/ToolStrip'

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

export function App() {
  const sidebarOpen = useEditor((s) => s.ui.sidebarOpen)
  const sidebarWidth = useEditor((s) => s.ui.sidebarWidth)
  const setUi = useEditor((s) => s.setUi)
  const dialog = useEditor((s) => s.ui.dialog)
  const palette = useEditor((s) => s.ui.palette)
  const resizing = useRef(false)

  // Global keyboard handling.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const s = useEditor.getState()
      const typing = isTyping(e.target)
      // Text fields keep their own editing keys; only a few global combos pass.
      if (typing) {
        if (e.key === 'Escape' && !(e.target as HTMLElement).classList.contains('text-editor')) (e.target as HTMLElement).blur()
        if (!(isMod(e) && e.shiftKey && e.key.toUpperCase() === 'P')) return
      }
      if (s.ui.dialog || s.ui.palette) {
        if (isMod(e) && e.shiftKey && e.key.toUpperCase() === 'P') {
          e.preventDefault()
          s.setUi({ palette: !s.ui.palette })
        }
        return
      }
      // The recognized-text layer: Ctrl+C / Ctrl+A / Esc work on the text while it is up.
      if (textLayerKey(e)) {
        e.preventDefault()
        return
      }
      if (e.key === ' ' && !e.repeat) {
        editor.spaceDown = true
        e.preventDefault()
        return
      }
      if (e.key === 'Escape') {
        // A screenshot in progress (window still visible): Escape ends it.
        if (cmd.captureInProgress) {
          cmd.cancelCapture()
          e.preventDefault()
          return
        }
        if (editor.cancel()) e.preventDefault()
        return
      }
      if (e.key === 'Enter') {
        if (s.tool === 'polygon') {
          editor.finishPolygon(false)
          e.preventDefault()
          return
        }
        const sel = s.selectedObjects()
        if (sel.length === 1 && sel[0].type === 'text') {
          editor.startTextEdit(sel[0].id)
          e.preventDefault()
          return
        }
      }
      if (e.key.startsWith('Arrow') && !isMod(e)) {
        const step = e.shiftKey ? 10 : 1
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
        if (s.activeTab()?.selection.length) {
          editor.nudge(dx, dy)
          e.preventDefault()
          return
        }
        editor.panBy(-dx * 40, -dy * 40)
        e.preventDefault()
        return
      }
      if (!isMod(e) && !e.altKey && !e.shiftKey && e.key.toUpperCase() === 'X') {
        s.swapColors()
        e.preventDefault()
        return
      }
      if (e.key === 'Backspace' && !isMod(e)) {
        cmd.deleteSelection()
        e.preventDefault()
        return
      }
      const c = commandForKey(e)
      if (c) {
        e.preventDefault()
        c.run()
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') editor.spaceDown = false
    }
    const onBlur = () => {
      editor.spaceDown = false
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  // Menu actions from the main process, files to open, the close request.
  useEffect(() => {
    const offMenu = window.api.onMenu((ev) => {
      if (!runCommand(ev.action)) console.warn('Unknown menu action', ev.action)
    })
    const offOpen = window.api.onOpenFiles((paths) => void cmd.openPaths(paths))
    const offClose = window.api.onCloseRequest(() => cmd.requestQuit())
    const offSave = window.api.onSaveSession(() => {
      void saveSessionNow()
        .catch((e) => console.error('the session could not be saved', e))
        .finally(() => window.api.sessionSaved())
    })
    const offTab = window.api.onActivateTab((id) => {
      if (!useEditor.getState().tabs.some((t) => t.id === id)) return
      useEditor.getState().activateTab(id)
      requestAnimationFrame(() => editor.fit())
    })
    return () => {
      offMenu()
      offOpen()
      offClose()
      offSave()
      offTab()
    }
  }, [])

  // The native menu greys out what cannot be done right now.
  useEffect(() => {
    let last = ''
    const sync = () => {
      const s = useEditor.getState()
      const tab = s.activeTab()
      const state = { cropContent: !!tab && cmd.hasContent(tab.doc), crop: !!tab && (tab.selection.length > 0 || !!tab.region), closeTab: !!tab, closeAll: !!tab, closeOthers: s.tabs.length > 1 }
      const key = JSON.stringify(state)
      if (key === last) return
      last = key
      window.api.setMenuState(state)
    }
    sync()
    return useEditor.subscribe(sync)
  }, [])

  // Window title.
  const title = useEditor((s) => {
    const t = s.tabs.find((x) => x.id === s.activeId)
    return t ? `${t.doc !== t.savedDoc ? '• ' : ''}${t.title} – PaintApp` : 'PaintApp'
  })
  useEffect(() => {
    void window.api.setTitle(title)
  }, [title])

  // Sidebar splitter.
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault()
    resizing.current = true
    document.body.classList.add('resizing')
    const startX = e.clientX
    const startW = sidebarWidth
    const move = (ev: PointerEvent) => {
      const w = Math.max(200, Math.min(520, startW - (ev.clientX - startX)))
      setUi({ sidebarWidth: w })
    }
    const up = () => {
      resizing.current = false
      document.body.classList.remove('resizing')
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <div className="app" aria-hidden={!!dialog || palette ? undefined : undefined}>
      <Toolbar />
      <OptionsBar />
      <div className="workspace" style={{ gridTemplateColumns: sidebarOpen ? `auto minmax(0, 1fr) 4px ${sidebarWidth}px` : 'auto minmax(0, 1fr)' }}>
        <ToolStrip />
        <div className="tab-area">
          <TabBar />
          <CanvasView />
        </div>
        {sidebarOpen && (
          <>
            <div className="splitter" onPointerDown={startResize} role="separator" aria-orientation="vertical" />
            <Sidebar />
          </>
        )}
      </div>
      <StatusBar />
      <Dialogs />
      <CommandPalette />
    </div>
  )
}
