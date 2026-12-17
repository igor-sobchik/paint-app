import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import * as cmd from './commands'
import { DEFAULT_HIGHLIGHT_OPTIONS, DEFAULT_OPTIONS, defaultDoc, HIGHLIGHT_KEYS, persistedOptions, TOOL_INFO, useEditor, type HighlightOptions, type Options } from './store/editor'
import { editor } from './tools/controller'
import { restoreSession, startAutosave } from './session'
import { closeOldTabs, startAutoClose } from './autoclose'
import './styles.css'

async function init(): Promise<void> {
  const api = window.api
  const s = useEditor.getState()
  // Settings: theme, panel layout, tool options, recent colours.
  try {
    const settings = await api.loadSettings()
    if (settings.theme) s.setTheme(settings.theme)
    const ui: Partial<typeof s.ui> = {}
    if (typeof settings.sidebarOpen === 'boolean') ui.sidebarOpen = settings.sidebarOpen
    if (typeof settings.sidebarWidth === 'number') ui.sidebarWidth = settings.sidebarWidth
    if (typeof settings.grid === 'boolean') ui.grid = settings.grid
    if (typeof settings.rulers === 'boolean') ui.rulers = settings.rulers
    if (typeof settings.autoCloseTabs === 'boolean') ui.autoCloseTabs = settings.autoCloseTabs
    if (typeof settings.autoCloseDays === 'number' && settings.autoCloseDays >= 1) ui.autoCloseDays = Math.round(settings.autoCloseDays)
    s.setUi(ui)
    if (settings.options && typeof settings.options === 'object') {
      const opts = { ...DEFAULT_OPTIONS }
      for (const k of Object.keys(DEFAULT_OPTIONS) as (keyof Options)[]) {
        const v = settings.options[k]
        if (v !== undefined && typeof v === typeof DEFAULT_OPTIONS[k]) (opts as Record<string, unknown>)[k] = v
      }
      s.setOptions(opts, { apply: false })
    }
    if (settings.highlightOptions && typeof settings.highlightOptions === 'object') {
      const saved = settings.highlightOptions as Record<string, unknown>
      const hl = { ...DEFAULT_HIGHLIGHT_OPTIONS }
      for (const k of HIGHLIGHT_KEYS) {
        const v = saved[k]
        if (v !== undefined && typeof v === typeof DEFAULT_HIGHLIGHT_OPTIONS[k]) (hl as Record<string, unknown>)[k] = v
      }
      useEditor.setState({ highlightOptions: hl as HighlightOptions })
    }
    if (Array.isArray(settings.recentColors)) useEditor.setState({ recentColors: settings.recentColors.filter((c): c is string => typeof c === 'string') })
    if (typeof settings.tool === 'string' && settings.tool in TOOL_INFO && settings.tool !== 'picker') s.setTool(settings.tool as typeof s.tool)
  } catch {
    /* defaults */
  }

  // Persist (debounced) what the main process does not own.
  let timer: number | null = null
  useEditor.subscribe((state, prev) => {
    if (state.options === prev.options && state.highlightOptions === prev.highlightOptions && state.ui.sidebarOpen === prev.ui.sidebarOpen && state.ui.sidebarWidth === prev.ui.sidebarWidth && state.ui.grid === prev.ui.grid && state.ui.rulers === prev.ui.rulers && state.ui.autoCloseTabs === prev.ui.autoCloseTabs && state.ui.autoCloseDays === prev.ui.autoCloseDays && state.recentColors === prev.recentColors && state.tool === prev.tool) return
    if (timer) clearTimeout(timer)
    timer = window.setTimeout(() => {
      const st = useEditor.getState()
      void api.saveSettings({ sidebarOpen: st.ui.sidebarOpen, sidebarWidth: st.ui.sidebarWidth, grid: st.ui.grid, rulers: st.ui.rulers, autoCloseTabs: st.ui.autoCloseTabs, autoCloseDays: st.ui.autoCloseDays, ...(persistedOptions(st) as unknown as Record<string, unknown>), recentColors: st.recentColors, tool: st.tool })
    }, 400)
  })

  const root = createRoot(document.getElementById('root')!)
  root.render(
    <StrictMode>
      <App />
    </StrictMode>
  )

  // The last session (every tab as it was) and files from the command line; with neither, the
  // "No image open" screen.
  await restoreSession().catch((e) => console.error('the last session could not be restored', e))
  const files = await api.startupFiles().catch(() => [])
  if (files.length) await cmd.openPaths(files)
  startAutosave()
  startAutoClose()
  ;(window as unknown as { __ready: boolean }).__ready = true
}

void init()

// Test hooks: the store and the renderer, for Playwright to read state and pixels.
import { renderDoc } from './model/render'
;(window as unknown as { __editor: unknown }).__editor = useEditor
;(window as unknown as { __render: unknown }).__render = renderDoc
;(window as unknown as { __shotRegion: unknown }).__shotRegion = cmd.screenshotRegion
;(window as unknown as { __closeOldTabs: unknown }).__closeOldTabs = closeOldTabs
// A plain 1280×720 tab, fitted (most tests start from one; PaintApp itself starts without).
;(window as unknown as { __newTab: unknown }).__newTab = () => {
  useEditor.getState().addTab(defaultDoc())
  requestAnimationFrame(() => editor.fit())
}
