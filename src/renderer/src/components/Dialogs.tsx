// Every modal dialog: New, Resize, Canvas size, Export, Save options, Screenshot picker,
// Shortcuts, Settings, About, Confirm close.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as cmd from '../commands'
import { formatKeys } from '../lib/platform'
import { formatForPath, SAVE_FORMATS } from '../model/formats'
import { isDirty, useEditor, type DialogKind } from '../store/editor'
import { closeOldTabs } from '../autoclose'
import { applyTheme, COMMANDS } from '../shortcuts'
import { Dialog, Kbd } from './Dialog'
import type { CaptureSource, HotkeyInfo, StartupState } from '../../../preload/api'
import { acceleratorFor, formatAccelerator } from '../lib/accelerator'
import { PALETTE } from './ColorPicker'

export function Dialogs() {
  const dialog = useEditor((s) => s.ui.dialog)
  const close = () => useEditor.getState().openDialog(null)
  if (!dialog) return null
  switch (dialog.kind) {
    case 'new':
      return <NewDialog onClose={close} />
    case 'resize':
      return <ResizeDialog onClose={close} />
    case 'canvasSize':
      return <CanvasSizeDialog onClose={close} />
    case 'export':
      return <ExportDialog onClose={close} />
    case 'saveOptions':
      return <SaveOptionsDialog onClose={close} path={dialog.path} />
    case 'screenshot':
      return <ScreenshotDialog onClose={close} mode={dialog.mode} />
    case 'shortcuts':
      return <ShortcutsDialog onClose={close} />
    case 'settings':
      return <SettingsDialog onClose={close} />
    case 'about':
      return <AboutDialog onClose={close} />
    case 'confirmClose':
      return <ConfirmCloseDialog onClose={close} dialog={dialog} />
  }
}

const PRESETS: { label: string; w: number; h: number }[] = [
  { label: 'HD 1280 × 720', w: 1280, h: 720 },
  { label: 'Full HD 1920 × 1080', w: 1920, h: 1080 },
  { label: 'Square 1080 × 1080', w: 1080, h: 1080 },
  { label: 'A4 @150 dpi 1240 × 1754', w: 1240, h: 1754 },
  { label: 'Small 800 × 600', w: 800, h: 600 },
  { label: 'Icon 512 × 512', w: 512, h: 512 }
]

function NewDialog({ onClose }: { onClose: () => void }) {
  const [w, setW] = useState(1280)
  const [h, setH] = useState(720)
  const [bg, setBg] = useState<'white' | 'transparent' | 'color'>('white')
  const [color, setColor] = useState('#ffffff')
  const ok = () => {
    cmd.newDocument(Math.max(1, Math.min(16384, w)), Math.max(1, Math.min(16384, h)), bg === 'transparent' ? null : bg === 'white' ? '#ffffff' : color)
    onClose()
  }
  return (
    <Dialog
      title="New image"
      onCancel={onClose}
      onEnter={ok}
      testId="new-dialog"
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={ok} data-testid="new-ok">
            Create
          </button>
        </>
      }
    >
      <div className="field-row">
        <label className="field">
          Width (px)
          <input type="number" value={w} min={1} max={16384} onChange={(e) => setW(Number(e.target.value))} data-testid="new-width" />
        </label>
        <label className="field">
          Height (px)
          <input type="number" value={h} min={1} max={16384} onChange={(e) => setH(Number(e.target.value))} data-testid="new-height" />
        </label>
      </div>
      <div className="preset-list">
        {PRESETS.map((p) => (
          <button
            key={p.label}
            className={`chip${w === p.w && h === p.h ? ' on' : ''}`}
            onClick={() => {
              setW(p.w)
              setH(p.h)
            }}
          >
            {p.label}
          </button>
        ))}
      </div>
      <label className="field">
        Background
        <select value={bg} onChange={(e) => setBg(e.target.value as typeof bg)} data-testid="new-bg">
          <option value="white">White</option>
          <option value="transparent">Transparent</option>
          <option value="color">Colour…</option>
        </select>
      </label>
      {bg === 'color' && (
        <div className="color-palette">
          {PALETTE.map((c) => (
            <button key={c} className={`swatch${color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} />
          ))}
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Custom colour" />
        </div>
      )}
    </Dialog>
  )
}

function ResizeDialog({ onClose }: { onClose: () => void }) {
  const tab = useEditor((s) => s.activeTab())
  const selCount = useEditor((s) => s.activeTab()?.selection.length ?? 0)
  const [mode, setMode] = useState<'percent' | 'pixels'>('percent')
  const [keep, setKeep] = useState(true)
  const [pw, setPw] = useState(100)
  const [ph, setPh] = useState(100)
  const [target, setTarget] = useState<'image' | 'selection'>(selCount ? 'selection' : 'image')
  if (!tab) return null
  const baseW = tab.doc.width
  const baseH = tab.doc.height
  const [xw, xh] = mode === 'percent' ? [pw, ph] : [pw, ph]
  const setWidth = (v: number) => {
    setPw(v)
    if (keep) setPh(mode === 'percent' ? v : Math.round((v / baseW) * baseH))
  }
  const setHeight = (v: number) => {
    setPh(v)
    if (keep) setPw(mode === 'percent' ? v : Math.round((v / baseH) * baseW))
  }
  const switchMode = (m: 'percent' | 'pixels') => {
    if (m === mode) return
    setMode(m)
    if (m === 'pixels') {
      setPw(Math.round((pw / 100) * baseW))
      setPh(Math.round((ph / 100) * baseH))
    } else {
      setPw(Math.round((pw / baseW) * 1000) / 10)
      setPh(Math.round((ph / baseH) * 1000) / 10)
    }
  }
  const ok = () => {
    const sx = mode === 'percent' ? xw / 100 : xw / baseW
    const sy = mode === 'percent' ? xh / 100 : xh / baseH
    if (!(sx > 0) || !(sy > 0)) return
    cmd.resizeImage(sx, sy, target === 'selection')
    onClose()
  }
  return (
    <Dialog
      title="Resize"
      onCancel={onClose}
      onEnter={ok}
      testId="resize-dialog"
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={ok} data-testid="resize-ok">
            Resize
          </button>
        </>
      }
    >
      {selCount > 0 && (
        <div className="seg">
          <button className={target === 'image' ? 'active' : ''} onClick={() => setTarget('image')}>
            Whole image
          </button>
          <button className={target === 'selection' ? 'active' : ''} onClick={() => setTarget('selection')}>
            Selection ({selCount})
          </button>
        </div>
      )}
      <div className="seg">
        <button className={mode === 'percent' ? 'active' : ''} onClick={() => switchMode('percent')}>
          Percent
        </button>
        <button className={mode === 'pixels' ? 'active' : ''} onClick={() => switchMode('pixels')} data-testid="resize-pixels">
          Pixels
        </button>
      </div>
      <div className="field-row">
        <label className="field">
          Width {mode === 'percent' ? '%' : 'px'}
          <input type="number" value={pw} min={1} onChange={(e) => setWidth(Number(e.target.value))} data-testid="resize-width" />
        </label>
        <label className="field">
          Height {mode === 'percent' ? '%' : 'px'}
          <input type="number" value={ph} min={1} onChange={(e) => setHeight(Number(e.target.value))} data-testid="resize-height" />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Maintain aspect ratio
      </label>
      <p className="muted small">
        Current size: {baseW} × {baseH}. Objects stay editable; line widths and text scale along.
      </p>
    </Dialog>
  )
}

const ANCHORS: cmd.Anchor[] = ['nw', 'n', 'ne', 'w', 'c', 'e', 'sw', 's', 'se']

function CanvasSizeDialog({ onClose }: { onClose: () => void }) {
  const tab = useEditor((s) => s.activeTab())
  const [w, setW] = useState(tab?.doc.width ?? 800)
  const [h, setH] = useState(tab?.doc.height ?? 600)
  const [anchor, setAnchor] = useState<cmd.Anchor>('nw')
  if (!tab) return null
  const ok = () => {
    cmd.resizeCanvas(w, h, anchor)
    onClose()
  }
  return (
    <Dialog
      title="Canvas size"
      onCancel={onClose}
      onEnter={ok}
      testId="canvas-size-dialog"
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={ok} data-testid="canvas-size-ok">
            Apply
          </button>
        </>
      }
    >
      <div className="field-row">
        <label className="field">
          Width (px)
          <input type="number" value={w} min={1} max={16384} onChange={(e) => setW(Number(e.target.value))} data-testid="canvas-width" />
        </label>
        <label className="field">
          Height (px)
          <input type="number" value={h} min={1} max={16384} onChange={(e) => setH(Number(e.target.value))} data-testid="canvas-height" />
        </label>
      </div>
      <div className="field">
        Anchor (where the current picture stays)
        <div className="anchor-grid">
          {ANCHORS.map((a) => (
            <button key={a} className={`anchor${anchor === a ? ' on' : ''}`} onClick={() => setAnchor(a)} aria-label={a} data-testid={`anchor-${a}`} />
          ))}
        </div>
      </div>
      <p className="muted small">The picture is not scaled: the canvas grows or shrinks around it.</p>
    </Dialog>
  )
}

function ExportDialog({ onClose }: { onClose: () => void }) {
  const tab = useEditor((s) => s.activeTab())
  const [ext, setExt] = useState('png')
  const [scale, setScale] = useState(1)
  const fmt = SAVE_FORMATS.find((f) => f.ext === ext)!
  if (!tab) return null
  const ok = async () => {
    onClose()
    const base = tab.title.replace(/\.[^.]+$/, '')
    const path = await window.api.saveDialog({ suggestedName: `${base}.${fmt.ext}`, filters: [{ name: fmt.label, extensions: [fmt.ext] }] })
    if (!path) return
    const chosen = formatForPath(path) ?? fmt
    if (chosen.quality) useEditor.getState().openDialog({ kind: 'saveOptions', path, ext: chosen.ext })
    else await cmd.saveTo(tab, path, chosen, { scale })
  }
  return (
    <Dialog
      title="Export"
      onCancel={onClose}
      onEnter={() => void ok()}
      testId="export-dialog"
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={() => void ok()} data-testid="export-ok">
            Export…
          </button>
        </>
      }
    >
      <label className="field">
        Format
        <select value={ext} onChange={(e) => setExt(e.target.value)} data-testid="export-format">
          {SAVE_FORMATS.map((f) => (
            <option key={f.ext} value={f.ext}>
              {f.label} (.{f.ext})
            </option>
          ))}
        </select>
      </label>
      {!fmt.project && ext !== 'svg' && (
        <label className="field">
          Scale
          <select value={scale} onChange={(e) => setScale(Number(e.target.value))}>
            <option value={0.5}>0.5× ({Math.round(tab.doc.width / 2)} × {Math.round(tab.doc.height / 2)})</option>
            <option value={1}>1× ({tab.doc.width} × {tab.doc.height})</option>
            <option value={2}>2× ({tab.doc.width * 2} × {tab.doc.height * 2})</option>
            <option value={3}>3× ({tab.doc.width * 3} × {tab.doc.height * 3})</option>
          </select>
        </label>
      )}
      <p className="muted small">
        {fmt.project
          ? 'Keeps every object editable. Open it again with PaintApp.'
          : fmt.ext === 'svg'
            ? 'Vector export: shapes, lines and text stay as vectors; images are embedded.'
            : fmt.alpha
              ? 'Transparency is kept.'
              : 'No transparency: a transparent canvas is flattened on white.'}
      </p>
    </Dialog>
  )
}

function SaveOptionsDialog({ onClose, path }: { onClose: () => void; path: string }) {
  const tab = useEditor((s) => s.activeTab())
  const [quality, setQuality] = useState(92)
  const fmt = formatForPath(path)
  if (!tab || !fmt) return null
  const ok = async () => {
    onClose()
    await cmd.saveTo(tab, path, fmt, { quality: quality / 100 })
  }
  return (
    <Dialog
      title={`Save as ${fmt.ext.toUpperCase()}`}
      onCancel={onClose}
      onEnter={() => void ok()}
      testId="save-options-dialog"
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={() => void ok()} data-testid="save-options-ok">
            Save
          </button>
        </>
      }
    >
      <label className="field">
        Quality: {quality}%
        <input type="range" min={10} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} data-testid="quality" />
      </label>
      <p className="muted small">{path}</p>
    </Dialog>
  )
}

function ScreenshotDialog({ onClose, mode }: { onClose: () => void; mode: 'window' | 'screen' }) {
  const [sources, setSources] = useState<CaptureSource[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [opts, setOpts] = useState(cmd.defaultShotOptions)
  useEffect(() => {
    let alive = true
    window.api
      .captureSources([mode])
      .then((s) => alive && setSources(s.filter((x) => !(mode === 'window' && x.name === 'PaintApp'))))
      .catch((e) => alive && setError(String(e)))
    return () => {
      alive = false
    }
  }, [mode])
  return (
    <Dialog
      title={mode === 'window' ? 'Capture a window' : 'Capture a screen'}
      onCancel={onClose}
      wide
      testId="screenshot-dialog"
      actions={
        <>
          <label className="check">
            <input type="checkbox" checked={opts.hideWindow} onChange={(e) => setOpts({ ...opts, hideWindow: e.target.checked })} /> Hide PaintApp
          </label>
          <label className="check">
            Delay
            <select value={opts.delayMs} onChange={(e) => setOpts({ ...opts, delayMs: Number(e.target.value) })}>
              <option value={0}>none</option>
              <option value={2000}>2 s</option>
              <option value={5000}>5 s</option>
            </select>
          </label>
          <label className="check">
            <select value={opts.target} onChange={(e) => setOpts({ ...opts, target: e.target.value as 'insert' | 'newTab' })} data-testid="shot-target">
              <option value="insert">Insert into this image</option>
              <option value="newTab">Open in a new tab</option>
            </select>
          </label>
          <span className="spacer" />
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
        </>
      }
    >
      {error && <p className="error-text">{error}</p>}
      {!sources && !error && <p className="muted">Looking for {mode === 'window' ? 'windows' : 'screens'}…</p>}
      {sources && sources.length === 0 && <p className="muted">Nothing to capture.</p>}
      <div className="source-grid">
        {sources?.map((s) => (
          <button key={s.id} className="source-card" onClick={() => void cmd.screenshotSource(s.id, s.name, opts)} title={s.name} data-testid="source-card">
            <img src={s.thumbnail} alt="" />
            <span className="source-name">
              {s.appIcon && <img className="source-icon" src={s.appIcon} alt="" />}
              {s.name}
            </span>
          </button>
        ))}
      </div>
    </Dialog>
  )
}

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const groups = useMemo(() => {
    const out = new Map<string, { label: string; keys: string }[]>()
    for (const c of COMMANDS) {
      if (!c.keys) continue
      const list = out.get(c.group) ?? []
      list.push({ label: c.label, keys: c.keys })
      out.set(c.group, list)
    }
    out.set('Canvas', [
      { label: 'Pan', keys: 'Space+drag / middle button' },
      { label: 'Zoom at the cursor', keys: 'Ctrl+wheel' },
      { label: 'Scroll', keys: 'wheel / Shift+wheel' },
      { label: 'Nudge the selection', keys: '↑↓←→ / Shift+arrows' },
      { label: 'Keep aspect / square / 45°', keys: 'Shift+drag' },
      { label: 'Resize from the centre', keys: 'Alt+drag' },
      { label: 'Move a copy', keys: 'Alt+drag' },
      { label: 'Add to the selection', keys: 'Shift+click' },
      { label: 'Edit text', keys: 'double-click / Enter' },
      { label: 'Finish text', keys: 'Ctrl+Enter / click outside' },
      { label: 'Swap colours', keys: 'X' },
      { label: 'Cancel / deselect', keys: 'Esc' }
    ])
    return out
  }, [])
  return (
    <Dialog title="Keyboard shortcuts" onCancel={onClose} wide testId="shortcuts-dialog" actions={<button className="btn btn-primary" onClick={onClose}>Close</button>}>
      <div className="shortcuts">
        {[...groups.entries()].map(([group, list]) => (
          <section key={group}>
            <h4>{group}</h4>
            {list.map((s) => (
              <div className="shortcut-row" key={s.label}>
                <span>{s.label}</span>
                <Kbd keys={formatKeys(s.keys)} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </Dialog>
  )
}

function SettingsDialog({ onClose: close }: { onClose: () => void }) {
  const theme = useEditor((s) => s.theme)
  // A changed auto-close setting takes effect when the dialog closes (not on every keystroke).
  const autoClose = useEditor((s) => `${s.ui.autoCloseTabs}:${s.ui.autoCloseDays}`)
  const autoCloseAtOpen = useRef(autoClose)
  const onClose = () => {
    close()
    if (useEditor.getState().ui.autoCloseTabs && autoClose !== autoCloseAtOpen.current) void closeOldTabs()
  }
  const [startup, setStartup] = useState<StartupState | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    void window.api.getStartup().then((s) => alive && setStartup(s))
    const off = window.api.onStartupChanged((s) => alive && setStartup(s))
    return () => {
      alive = false
      off()
    }
  }, [])
  const [refused, setRefused] = useState<string | null>(null)
  const change = async (patch: Partial<Pick<StartupState, 'openAtLogin' | 'startHidden' | 'closeToTray'>>) => {
    // Show the change at once; the main process's answer (what really got registered) follows.
    setStartup((s) => (s ? { ...s, ...patch } : s))
    setRefused(null)
    setBusy(true)
    try {
      const next = await window.api.setStartup(patch)
      setStartup(next)
      // Never revert silently: say so when Windows did not take the change.
      const off = (Object.keys(patch) as (keyof typeof patch)[]).find((k) => next[k] !== patch[k])
      if (off) setRefused(off === 'closeToTray' ? 'The tray setting could not be saved.' : 'Windows did not accept the startup change. Try again, or check Settings › Apps › Startup.')
    } catch (e) {
      setRefused(`Could not change it: ${(e as Error).message}`)
      setStartup(await window.api.getStartup())
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog title="Settings" onCancel={onClose} testId="settings-dialog" actions={<button className="btn btn-primary" onClick={onClose}>Close</button>}>
      <label className="field">
        Theme
        <select value={theme} onChange={(e) => applyTheme(e.target.value as 'system' | 'light' | 'dark')} data-testid="theme-select">
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      <HotkeySetting />
      <div className="settings-group">
        <div className="settings-group-title">Startup and system tray</div>
        {startup && (
          <>
            <label className="check">
              <input type="checkbox" checked={startup.openAtLogin} disabled={!startup.supported} onChange={(e) => void change({ openAtLogin: e.target.checked })} data-testid="startup-login" /> Start PaintApp when I sign in to Windows
            </label>
            <label className={`check sub${startup.openAtLogin ? '' : ' disabled'}`}>
              <input type="checkbox" checked={startup.startHidden} disabled={!startup.openAtLogin} onChange={(e) => void change({ startHidden: e.target.checked })} data-testid="startup-hidden" /> Start hidden in the system tray
            </label>
            <label className="check">
              <input type="checkbox" checked={startup.closeToTray} onChange={(e) => void change({ closeToTray: e.target.checked })} data-testid="startup-tray" /> Closing the window keeps PaintApp running in the tray
            </label>
            <p className="muted small">
              The tray icon opens PaintApp with a click; right-click it for screenshots and Quit. Quitting asks nothing: the open images come back on the next start.
              {startup.devBuild && ' This copy runs from the project folder: the startup entry starts the last “npm run build”.'}
            </p>
            {refused && <p className="error-text small" data-testid="startup-error">{refused}</p>}
            {startup.openAtLogin && startup.disabledByOs && <p className="error-text small">Windows has PaintApp switched off in Settings › Apps › Startup; switch it on there too.</p>}
            {!startup.supported && <p className="muted small">Starting at sign-in is not available on this system.</p>}
          </>
        )}
      </div>
      <AutoCloseSetting />
      <p className="muted small">Tool options, colours and the panel layout are remembered between sessions.</p>
    </Dialog>
  )
}

/** The global screenshot hotkey: shows it, records a new one, switches it off. */
function HotkeySetting() {
  const [info, setInfo] = useState<HotkeyInfo | null>(null)
  const [recording, setRecording] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const recordingRef = useRef(false)
  recordingRef.current = recording

  useEffect(() => {
    let alive = true
    void window.api.getHotkey().then((h) => alive && setInfo(h))
    return () => {
      alive = false
      // Leaving the dialog while recording: the old hotkey comes back.
      if (recordingRef.current) void window.api.suspendHotkey(false)
    }
  }, [])

  const stop = async (accelerator?: string) => {
    setRecording(false)
    const next = accelerator !== undefined ? await window.api.setHotkey(accelerator) : await window.api.suspendHotkey(false)
    setInfo(next)
  }

  useEffect(() => {
    if (!recording) return
    // Capture phase: the dialog's own Escape (close) and the app's shortcuts must not see these.
    const onKey = (e: KeyboardEvent) => {
      // PrintScreen only ever arrives as a key-up on Windows.
      if (e.type === 'keyup' && e.code !== 'PrintScreen') return
      e.preventDefault()
      e.stopPropagation()
      if (e.code === 'Escape' && e.type === 'keydown') {
        setProblem(null)
        void stop()
        return
      }
      const r = acceleratorFor(e)
      if (!r) return
      if ('error' in r) {
        setProblem(r.error)
        return
      }
      setProblem(null)
      void stop(r.accelerator)
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
    }
  }, [recording])

  const startRecording = async () => {
    setProblem(null)
    // Listen at once (an Esc pressed right away must cancel the recording, not close Settings);
    // the old hotkey is paused in the background.
    setRecording(true)
    const next = await window.api.suspendHotkey(true)
    if (recordingRef.current) setInfo(next)
  }

  if (!info) return null
  const status = !info.accelerator ? 'Off' : info.registered ? 'Active everywhere, also with PaintApp in the tray' : info.error === 'taken' ? 'Another program already uses this combination; choose another one' : 'This combination cannot be used; choose another one'
  return (
    <div className="settings-group" data-testid="hotkey-setting">
      <div className="settings-group-title">Screenshot hotkey</div>
      <div className="hotkey-row">
        <span className={`hotkey-keys${recording ? ' recording' : ''}`} data-testid="hotkey-value">
          {recording ? 'Press the keys… (Esc cancels)' : formatAccelerator(info.accelerator)}
        </span>
        <button className="btn btn-small" onClick={() => void (recording ? stop() : startRecording())} data-testid="hotkey-change">
          {recording ? 'Cancel' : 'Change…'}
        </button>
        {info.accelerator && !recording && (
          <button className="btn btn-small" onClick={() => void stop('')} data-testid="hotkey-off">
            Turn off
          </button>
        )}
        {!info.accelerator && !recording && (
          <button className="btn btn-small" onClick={() => void stop(info.defaultAccelerator)} data-testid="hotkey-default">
            Use {formatAccelerator(info.defaultAccelerator)}
          </button>
        )}
      </div>
      <p className={`small ${info.accelerator && !info.registered ? 'error-text' : 'muted'}`} data-testid="hotkey-status">
        {problem ?? status}
      </p>
      <p className="muted small">Freezes the screen, lets you drag a region and opens it in a new tab. Esc cancels and leaves PaintApp as it was.</p>
    </div>
  )
}

function AboutDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="About PaintApp" onCancel={onClose} testId="about-dialog" actions={<button className="btn btn-primary" onClick={onClose}>Close</button>}>
      <p>
        <strong>PaintApp</strong> {window.api.version}
      </p>
      <p className="muted">A Paint-style image editor where every stroke, shape, text and image stays an editable object. Screenshots, many file formats, undo history, layers.</p>
      <p className="muted small">Electron {navigator.userAgent.match(/Electron\/([\d.]+)/)?.[1] ?? ''}</p>
    </Dialog>
  )
}

function AutoCloseSetting() {
  const on = useEditor((s) => s.ui.autoCloseTabs)
  const days = useEditor((s) => s.ui.autoCloseDays)
  const setUi = useEditor((s) => s.setUi)
  const [text, setText] = useState(String(days))
  return (
    <div className="settings-group" data-testid="autoclose-setting">
      <div className="settings-group-title">Tabs</div>
      <div className="autoclose-row">
        <label className="check">
          <input type="checkbox" checked={on} onChange={(e) => setUi({ autoCloseTabs: e.target.checked })} data-testid="autoclose-on" /> Close tabs not changed for
        </label>
        <input
          type="number"
          className="days-input"
          min={1}
          max={365}
          value={text}
          disabled={!on}
          aria-label="Days"
          onChange={(e) => {
            setText(e.target.value)
            const n = Math.round(Number(e.target.value))
            if (n >= 1 && n <= 365) setUi({ autoCloseDays: n })
          }}
          onBlur={() => setText(String(useEditor.getState().ui.autoCloseDays))}
          data-testid="autoclose-days"
        />
        <span className={on ? '' : 'muted'}>{days === 1 ? 'day' : 'days'}</span>
      </div>
      <p className="muted small">
        Checked at start-up and every hour; the tab on screen stays open. Unsaved pictures are not lost: they are kept as PNG files in the{' '}
        <button className="link-button" onClick={() => void window.api.openArchive()} data-testid="autoclose-folder">
          Closed tabs folder
        </button>
        .
      </p>
    </div>
  )
}

function ConfirmCloseDialog({ onClose, dialog }: { onClose: () => void; dialog: Extract<DialogKind, { kind: 'confirmClose' }> }) {
  const tabs = useEditor((s) => s.tabs)
  const [busy, setBusy] = useState(false)
  const pending = dialog.tabIds.map((id) => tabs.find((t) => t.id === id)).filter((t): t is NonNullable<typeof t> => !!t && isDirty(t))
  const tab = pending[0]
  const finish = useCallback(() => {
    onClose()
    if (dialog.then === 'quit') window.api.closeReply(true)
  }, [onClose, dialog.then])
  useEffect(() => {
    // Everything saved or closed: finish the operation.
    if (!tab) finish()
  }, [tab, finish])
  // Show the image the question is about.
  useEffect(() => {
    if (tab && pending.length === 1 && useEditor.getState().activeId !== tab.id) useEditor.getState().activateTab(tab.id)
  }, [tab, pending.length])
  if (!tab) return null
  const cancel = () => {
    onClose()
    // Tell the main process the quit is off (closing the window means close-to-tray again).
    if (dialog.then === 'quit') window.api.closeReply(false)
  }
  const dontSave = () => {
    for (const t of pending) useEditor.getState().closeTab(t.id)
    finish()
  }
  // Saves one image after the other (an untitled one asks for a file name); cancelling a file
  // dialog stops there and the question stays for the rest.
  const save = async () => {
    setBusy(true)
    try {
      for (const t of pending) {
        useEditor.getState().activateTab(t.id)
        if (!(await cmd.save(t.id))) return
        useEditor.getState().closeTab(t.id)
      }
    } finally {
      setBusy(false)
    }
  }
  const many = pending.length > 1
  return (
    <Dialog
      title="Unsaved changes"
      onCancel={cancel}
      testId="confirm-close-dialog"
      actions={
        <>
          <button className="btn" onClick={cancel} disabled={busy} data-testid="confirm-cancel">
            Cancel
          </button>
          <button className="btn" onClick={dontSave} disabled={busy} data-testid="dont-save">
            {many ? "Don't save any" : "Don't save"}
          </button>
          <button className="btn btn-primary" onClick={() => void save()} disabled={busy} data-testid="save-and-close">
            {many ? 'Save all' : 'Save'}
          </button>
        </>
      }
    >
      {many ? (
        <>
          <p className="dialog-message">
            Save the changes to these <strong>{pending.length}</strong> images?
          </p>
          <ul className="confirm-close-list" data-testid="confirm-close-list">
            {pending.map((t) => (
              <li key={t.id} data-testid="confirm-close-item">
                {t.title}
              </li>
            ))}
          </ul>
          <p className="muted">Images without changes are already closed.</p>
        </>
      ) : (
        <p className="dialog-message">
          Save the changes to <strong>{tab.title}</strong>?
        </p>
      )}
    </Dialog>
  )
}
