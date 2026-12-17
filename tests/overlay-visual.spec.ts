// A real region capture with the main window hidden, photographed from inside the overlay, and
// the picture landing on the canvas afterwards.

import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { SCREENS, closeApp, launchApp, objects, shot, type AppCtx, waitOverlay } from './helpers'

let ctx: AppCtx
test.beforeAll(async () => {
  ctx = await launchApp()
})
test.afterAll(async () => {
  await closeApp(ctx)
})

test('the overlay shows the hint, the Cancel button and the countdown; a drag lands on the canvas', async () => {
  test.setTimeout(90_000)
  const { page, app } = ctx
  const n = (await objects(page)).length
  await page.evaluate(() => void (window as unknown as { __shotRegion: (o: unknown) => Promise<void> }).__shotRegion({ hideWindow: true, delayMs: 0, target: 'insert' }))
  const overlay = await waitOverlay(app, { frame: true })
  await expect(overlay.locator('#hint')).toBeVisible()
  await expect(overlay.locator('#cancel')).toBeVisible()
  await expect(overlay.locator('#countdown')).toContainText(/closes in \d+ s/)
  await overlay.mouse.move(200, 200)
  await overlay.mouse.down()
  await overlay.mouse.move(700, 500, { steps: 8 })
  await expect(overlay.locator('#label')).toHaveText('500 × 300')
  await overlay.screenshot({ path: join(SCREENS, 'overlay-dragging.png') })
  await overlay.mouse.up()
  await expect.poll(async () => (await objects(page)).length, { timeout: 20_000 }).toBe(n + 1)
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length)).toBe(1)
  await shot(page, 'overlay-result')
})

test('what shows inside the rectangle and the captured picture match the screen, also after the overlay is resized', async () => {
  test.setTimeout(120_000)
  const { page, app } = ctx
  // Structured content to capture: PaintApp's own toolbar, kept visible.
  const main = await app.evaluate(({ BrowserWindow, screen }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle().includes('PaintApp'))!
    const b = w.getContentBounds()
    const d = screen.getDisplayMatching(b)
    return { b, d: d.bounds }
  })
  const n = (await objects(page)).length
  // PaintApp must be on top of everything else for the frozen frame to show its swatches.
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle().includes('PaintApp'))!
    w.setAlwaysOnTop(true)
    w.moveTop()
    w.focus()
  })
  await page.waitForTimeout(400)
  await page.evaluate(() => void (window as unknown as { __shotRegion: (o: unknown) => Promise<void> }).__shotRegion({ hideWindow: false, delayMs: 0, target: 'insert' }))
  // The overlay on PaintApp's display, with the frozen picture in (live mode shows the real
  // screen first).
  const overlay = await waitOverlay(app, { display: main.d, frame: true })
  // Imitate Windows resizing the overlay after it opened (DPI change between displays).
  await app.evaluate(({ BrowserWindow }, d) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'Select a region' && x.getBounds().x === d.x && x.getBounds().y === d.y)
    w?.setBounds({ x: d.x, y: d.y, width: d.width - 37, height: d.height - 53 })
  }, main.d)
  // Windows rounds the size at fractional scaling (125 %): within a pixel.
  await expect.poll(async () => Math.abs((await overlay.evaluate(() => window.innerWidth)) - (main.d.width - 37))).toBeLessThanOrEqual(1)
  // A rectangle over the toolbar of PaintApp (overlay CSS px = display DIPs at this size, roughly).
  const vw = await overlay.evaluate(() => window.innerWidth)
  const vh = await overlay.evaluate(() => window.innerHeight)
  const sx = vw / main.d.width
  const sy = vh / main.d.height
  // The colour swatches in the options bar: small, high-contrast squares.
  const sw = await page.getByTestId('swatches').boundingBox()
  const r = { x: Math.round((main.b.x - main.d.x + sw!.x - 4) * sx), y: Math.round((main.b.y - main.d.y + sw!.y - 4) * sy), w: Math.round(sw!.width + 8), h: Math.round(sw!.height + 8) }
  await overlay.mouse.move(r.x, r.y)
  await overlay.mouse.down()
  await overlay.mouse.move(r.x + r.w, r.y + r.h, { steps: 6 })
  await expect(overlay.locator('#label')).toHaveText(`${r.w} × ${r.h}`)
  // 1. Inside the rectangle the overlay shows the frozen image exactly in place: compare a
  //    screenshot with the selection against one of the same spot without it (hidden #sel).
  const clip = { x: r.x + 3, y: r.y + 3, width: r.w - 6, height: r.h - 6 }
  const withSel = await overlay.screenshot({ clip, path: join(SCREENS, 'align-with-sel.png') })
  await overlay.evaluate(() => {
    document.getElementById('sel')!.style.visibility = 'hidden'
    document.body.classList.remove('selecting')
    document.getElementById('dim')!.style.display = 'none'
  })
  const plain = await overlay.screenshot({ clip, path: join(SCREENS, 'align-plain.png') })
  await overlay.screenshot({ path: join(SCREENS, 'align-full.png') })
  await overlay.evaluate(() => {
    document.getElementById('sel')!.style.visibility = ''
    document.body.classList.add('selecting')
    document.getElementById('dim')!.style.display = ''
  })
  await overlay.mouse.up()
  await expect.poll(async () => (await objects(page)).length, { timeout: 20_000 }).toBe(n + 1)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.getTitle().includes('PaintApp'))?.setAlwaysOnTop(false))
  const img = (await objects(page))[n]
  // 2. The captured picture matches what was shown (scaled to the same size, inset the same way).
  const result = await page.evaluate(
    async ([a, b, id, insetX, insetY, rw, rh]) => {
      const load = (src: string) =>
        new Promise<HTMLImageElement>((res) => {
          const i = new Image()
          i.onload = () => res(i)
          i.src = src
        })
      const W = 160
      const H = 24
      const sample = (src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, dx = 0) => {
        const c = document.createElement('canvas')
        c.width = W
        c.height = H
        c.getContext('2d')!.drawImage(src, sx + dx, sy, sw, sh, 0, 0, W, H)
        return c.getContext('2d')!.getImageData(0, 0, W, H).data
      }
      const diff = (p: Uint8ClampedArray, q: Uint8ClampedArray) => {
        let s = 0
        for (let i = 0; i < p.length; i += 4) s += Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2])
        return s / (p.length / 4) / 3
      }
      const A = await load(a as string)
      const B = await load(b as string)
      const s = (window as unknown as { __editor: { getState: () => { activeTab: () => { assets: Map<string, { canvas: HTMLCanvasElement }> } } } }).__editor.getState()
      const asset = s.activeTab().assets.get(id as string)!.canvas
      const kx = asset.width / (rw as number)
      const ky = asset.height / (rh as number)
      const shown = sample(A, 0, 0, A.width, A.height)
      const under = sample(B, 0, 0, B.width, B.height)
      const cropX = (insetX as number) * kx
      const cropY = (insetY as number) * ky
      const cw = asset.width - 2 * cropX
      const ch = asset.height - 2 * cropY
      const captured = sample(asset, cropX, cropY, cw, ch)
      const shifted = sample(asset, cropX, cropY, cw - 8 * kx, ch, 8 * kx)
      // Where does the picture match what was shown best? (Shifts of -6..6 screen px.)
      const scan: Record<string, number> = {}
      for (let dx = -6; dx <= 6; dx++) {
        const x0 = cropX + Math.min(0, dx) * kx
        scan[dx] = diff(sample(asset, Math.max(0, x0 + dx * kx), cropY, cw - Math.abs(dx) * kx, ch), sample(A, Math.max(0, -dx) * (A.width / cw) * kx, 0, A.width - Math.abs(dx) * (A.width / cw) * kx, A.height))
      }
      const best = Number(Object.entries(scan).sort((a, b) => a[1] - b[1])[0][0])
      // How detailed the area is (a flat area could not show a shift at all).
      let detail = 0
      for (let i = 4; i < shown.length; i += 4) detail += Math.abs(shown[i] - shown[i - 4])
      return { shownVsUnder: diff(shown, under), capturedVsShown: diff(captured, shown), shiftedVsShown: diff(shifted, shown), detail: detail / (shown.length / 4), best, scan }
    },
    [`data:image/png;base64,${withSel.toString('base64')}`, `data:image/png;base64,${plain.toString('base64')}`, img.assetId, 3, 3, r.w, r.h] as const
  )
  console.log('overlay alignment:', JSON.stringify(result), 'rect', JSON.stringify(r), 'main', JSON.stringify(main), 'vw', vw, vh)
  expect(result.detail).toBeGreaterThan(5) // the swatches are colourful (a shift would show)
  expect(result.shownVsUnder).toBeLessThan(6) // inside the rectangle = the frozen image there
  expect(result.capturedVsShown).toBeLessThan(12) // the picture = what was shown (resampling noise)
  expect(Math.abs(result.best)).toBeLessThanOrEqual(1) // and it lines up: the best match is not shifted
  expect(result.shiftedVsShown).toBeGreaterThan(result.capturedVsShown * 1.5) // an 8 px shift is clearly worse
  await page.keyboard.press('Control+z')
})
