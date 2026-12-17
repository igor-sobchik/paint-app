// The region-capture overlay: a frozen screenshot of its display, dimmed, with a rubber band.
// The window is created hidden ahead of time and reused: every capture starts with an init that
// resets this page. It must never trap the user: Escape, a right-click and the Cancel button all
// cancel at any time, the pointer is captured so a drag always gets its release, and a countdown
// ends the pick on its own when the deadline passes (the main process enforces it too).

interface OverlayInit {
  displayId: string
  dataUrl?: string
  bytes?: Uint8Array
  mime?: string
  crop?: boolean
  live?: boolean
  scaleFactor: number
  timeoutMs?: number
}

interface OverlayFrame {
  bytes?: Uint8Array
  mime?: string
  missing?: boolean
}

type Rect = { x: number; y: number; w: number; h: number }

declare const overlay:
  | {
      onInit: (cb: (init: OverlayInit) => void) => void
      onFrame: (cb: (frame: OverlayFrame) => void) => void
      onClear: (cb: () => void) => void
      ready: (kind: 'init' | 'frame') => void
      picking: () => void
      done: (result: (Rect & { vw: number; vh: number; png?: Uint8Array }) | null) => void
    }
  | undefined

const shot = document.getElementById('shot') as HTMLImageElement
const sel = document.getElementById('sel') as HTMLDivElement
const label = document.getElementById('label') as HTMLDivElement
const hint = document.getElementById('hint') as HTMLDivElement
const countdown = document.getElementById('countdown') as HTMLSpanElement
const cancelBtn = document.getElementById('cancel') as HTMLButtonElement
const vl = document.getElementById('vl') as HTMLDivElement
const hl = document.getElementById('hl') as HTMLDivElement

let start: { x: number; y: number } | null = null
let activePointer: number | null = null
/** No pick in progress (before the first init, and after a report). */
let finished = true
let deadlineTimer: number | null = null
/** Crop here (native capture) rather than in the app. */
let cropHere = false
let objectUrl: string | null = null
/** Increases with every init: a late decode of an older picture is ignored. */
let generation = 0
/** Resolves when the frozen frame is decoded (true) or will not come (false). */
let frameReady: Promise<boolean> = Promise.resolve(false)
let resolveFrame: (ok: boolean) => void = () => undefined

function stopCountdown(): void {
  if (deadlineTimer) window.clearInterval(deadlineTimer)
  deadlineTimer = null
}

function dropPicture(): void {
  shot.removeAttribute('src')
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = null
}

/** The rectangle at full resolution, as PNG bytes. */
async function cropPng(r: Rect): Promise<Uint8Array> {
  const kx = shot.naturalWidth / window.innerWidth
  const ky = shot.naturalHeight / window.innerHeight
  const sx = Math.max(0, Math.round(r.x * kx))
  const sy = Math.max(0, Math.round(r.y * ky))
  const sw = Math.max(1, Math.min(shot.naturalWidth - sx, Math.round((r.x + r.w) * kx) - sx))
  const sh = Math.max(1, Math.min(shot.naturalHeight - sy, Math.round((r.y + r.h) * ky) - sy))
  const c = document.createElement('canvas')
  c.width = sw
  c.height = sh
  c.getContext('2d')!.drawImage(shot, sx, sy, sw, sh, 0, 0, sw, sh)
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'))
  if (!blob) throw new Error('encoding failed')
  return new Uint8Array(await blob.arrayBuffer())
}

/** Reports the result to the main process; if that is impossible, closes the window instead. */
function report(rect: Rect | null): void {
  if (finished) return
  finished = true
  stopCountdown()
  if (!rect) reset()
  const send = (result: Parameters<NonNullable<typeof overlay>['done']>[0]) => {
    try {
      if (!overlay) throw new Error('bridge missing')
      overlay.done(result)
    } catch (err) {
      console.log('[overlay] report failed, closing', String(err))
      // Without the bridge the main process sees the window close and treats it as a cancel.
      window.close()
    }
  }
  if (!rect) return send(null)
  // The viewport size goes along: the crop is the same fraction of the frozen frame as the
  // rectangle is of this window, whatever size Windows gave the window in the end.
  const base = { ...rect, vw: window.innerWidth, vh: window.innerHeight }
  if (!cropHere) return send(base)
  try {
    overlay?.picking()
  } catch {
    /* hiding early is only nicer */
  }
  // Live mode: the frozen frame may still be on its way (it is the picture at hotkey time).
  const gen = generation
  const late = new Promise<boolean>((res) => window.setTimeout(() => res(false), 10_000))
  Promise.race([frameReady, late])
    .then((ok) => {
      if (gen !== generation) return send(null)
      if (!ok) return send(base)
      return cropPng(rect).then((png) => send({ ...base, png }))
    })
    .catch(() => send(base))
}

function startCountdown(timeoutMs: number): void {
  stopCountdown()
  const endsAt = Date.now() + timeoutMs
  const tick = () => {
    const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))
    countdown.textContent = `closes in ${left} s`
    if (left <= 0) report(null)
  }
  tick()
  deadlineTimer = window.setInterval(tick, 500)
}

function rectOf(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }
}

function show(r: Rect) {
  sel.style.display = 'block'
  sel.style.left = r.x + 'px'
  sel.style.top = r.y + 'px'
  sel.style.width = r.w + 'px'
  sel.style.height = r.h + 'px'
  document.body.classList.add('selecting')
  label.style.display = 'block'
  label.textContent = `${Math.round(r.w)} × ${Math.round(r.h)}`
  const lx = Math.min(window.innerWidth - 90, r.x)
  const ly = r.y + r.h + 24 > window.innerHeight ? r.y - 22 : r.y + r.h + 4
  label.style.left = lx + 'px'
  label.style.top = ly + 'px'
}

function reset(): void {
  // A pick that ended mid-drag (Esc) must not keep holding the pointer: the next capture's clicks
  // (the Cancel button) would all go to the page instead.
  if (activePointer !== null) {
    try {
      document.body.releasePointerCapture(activePointer)
    } catch {
      /* not captured */
    }
  }
  start = null
  activePointer = null
  sel.style.display = 'none'
  document.body.classList.remove('selecting')
  label.style.display = 'none'
  vl.style.display = 'block'
  hl.style.display = 'block'
}

if (overlay) {
  overlay.onInit(async (init) => {
    const gen = ++generation
    reset()
    hint.style.display = 'block'
    dropPicture()
    document.body.classList.remove('has-frame')
    frameReady = new Promise<boolean>((res) => (resolveFrame = res))
    if (init.live) {
      // Usable at once over the live screen; the frozen frame arrives through onFrame.
      cropHere = true
      finished = false
      startCountdown(init.timeoutMs ?? 60_000)
      overlay?.ready('init')
      return
    }
    cropHere = !!(init.crop && init.bytes)
    if (init.bytes) {
      objectUrl = URL.createObjectURL(new Blob([init.bytes as BlobPart], { type: init.mime || 'image/bmp' }))
      shot.src = objectUrl
    } else if (init.dataUrl) {
      shot.src = init.dataUrl
    }
    const d0 = performance.now()
    try {
      // Show only a fully decoded picture (no black flash, no half-drawn frame).
      await shot.decode()
    } catch {
      /* shown anyway */
    }
    console.log(`[overlay] decode ${Math.round(performance.now() - d0)} ms ${shot.naturalWidth}x${shot.naturalHeight}`)
    if (gen !== generation) return
    document.body.classList.add('has-frame')
    resolveFrame(true)
    finished = false
    startCountdown(init.timeoutMs ?? 60_000)
    overlay?.ready('frame')
  })
  overlay.onFrame(async (frame) => {
    const gen = generation
    if (frame.missing || !frame.bytes) {
      resolveFrame(false)
      return
    }
    dropPicture()
    objectUrl = URL.createObjectURL(new Blob([frame.bytes as BlobPart], { type: frame.mime || 'image/bmp' }))
    shot.src = objectUrl
    const d0 = performance.now()
    try {
      await shot.decode()
    } catch {
      if (gen === generation) resolveFrame(false)
      return
    }
    if (gen !== generation) return
    console.log(`[overlay] frame decoded in ${Math.round(performance.now() - d0)} ms`)
    document.body.classList.add('has-frame')
    resolveFrame(true)
    overlay?.ready('frame')
  })
  overlay.onClear(() => {
    generation++
    finished = true
    stopCountdown()
    reset()
    dropPicture()
    document.body.classList.remove('has-frame')
    resolveFrame(false)
  })
} else {
  hint.textContent = 'The capture overlay could not start. Press Esc.'
}

window.addEventListener('pointermove', (e) => {
  vl.style.left = e.clientX + 'px'
  hl.style.top = e.clientY + 'px'
  if (start && (activePointer === null || e.pointerId === activePointer)) show(rectOf(start, { x: e.clientX, y: e.clientY }))
})

window.addEventListener('pointerdown', (e) => {
  if (finished) return
  if (e.button === 2) {
    e.preventDefault()
    report(null)
    return
  }
  if (e.button !== 0) return
  if ((e.target as HTMLElement).closest('#hint')) return // the Cancel button
  start = { x: e.clientX, y: e.clientY }
  activePointer = e.pointerId
  // Capture: the release reaches this page even if the pointer crosses to another screen.
  try {
    document.body.setPointerCapture(e.pointerId)
  } catch {
    /* capture is best effort */
  }
  vl.style.display = 'none'
  hl.style.display = 'none'
  show(rectOf(start, start))
})

function finishDrag(e: PointerEvent): void {
  if (!start || finished) return
  if (activePointer !== null && e.pointerId !== activePointer) return
  const r = rectOf(start, { x: e.clientX, y: e.clientY })
  try {
    document.body.releasePointerCapture(e.pointerId)
  } catch {
    /* not captured */
  }
  if (r.w < 2 || r.h < 2) {
    // A click: nothing selected yet, start again.
    reset()
    return
  }
  report(r)
}

window.addEventListener('pointerup', finishDrag)
window.addEventListener('pointercancel', () => reset())
window.addEventListener('lostpointercapture', () => {
  // The system took the pointer away (e.g. a window switch): forget the drag rather than
  // leaving a stale start point behind.
  if (start) reset()
})

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault()
    report(null)
  } else if (e.key === 'Enter' && start) {
    // Enter confirms a rectangle that is being dragged (keyboard users / lost mouse-up).
    const r = { x: parseFloat(sel.style.left), y: parseFloat(sel.style.top), w: parseFloat(sel.style.width), h: parseFloat(sel.style.height) }
    if (r.w >= 2 && r.h >= 2) report(r)
  }
})

// No native drag-and-drop or text selection may start in the overlay.
window.addEventListener('dragstart', (e) => e.preventDefault())
window.addEventListener('selectstart', (e) => e.preventDefault())

window.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  report(null)
})

cancelBtn.addEventListener('click', (e) => {
  e.stopPropagation()
  report(null)
})

// The window going away during a pick ends the pick too.
window.addEventListener('pagehide', () => {
  if (!finished) report(null)
})
