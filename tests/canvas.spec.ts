// Canvas resize handles (Win 98 Paint style) and Crop to content.

import { expect, test, type Page } from '@playwright/test'
import { canvasBox, closeApp, dragWorld, launchApp, objects, pickTool, pixelAt, shot, state, type AppCtx } from './helpers'

let ctx: AppCtx
test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  ctx = await launchApp()
})
test.afterAll(async () => {
  await closeApp(ctx)
})

type View = { zoom: number; panX: number; panY: number }
const view = (page: Page) => state<View>(page, '(s) => s.activeTab().view')
const size = (page: Page) => state<{ w: number; h: number }>(page, '(s) => ({ w: s.activeTab().doc.width, h: s.activeTab().doc.height })')

/** The canvas sits in the middle of the viewport (it is smaller than the viewport here). */
async function expectCentred(page: Page): Promise<void> {
  const box = await canvasBox(page)
  await expect
    .poll(async () => {
      const v = await view(page)
      const { w, h } = await size(page)
      return [Math.abs(Math.round(v.panX - (box.width - w * v.zoom) / 2)), Math.abs(Math.round(v.panY - (box.height - h * v.zoom) / 2))]
    })
    .toEqual([0, 0])
}

/** Screen point (page coordinates) of a canvas handle. */
async function handle(page: Page, edge: 'e' | 's' | 'se'): Promise<[number, number]> {
  const v = await view(page)
  const { w, h } = await size(page)
  const box = await canvasBox(page)
  const right = box.x + v.panX + w * v.zoom + 4.5
  const bottom = box.y + v.panY + h * v.zoom + 4.5
  if (edge === 'e') return [right, box.y + v.panY + (h * v.zoom) / 2]
  if (edge === 's') return [box.x + v.panX + (w * v.zoom) / 2, bottom]
  return [right, bottom]
}

async function dragFrom(page: Page, from: [number, number], dx: number, dy: number, opts: { shift?: boolean; escape?: boolean } = {}) {
  await page.mouse.move(from[0], from[1])
  if (opts.shift) await page.keyboard.down('Shift')
  await page.mouse.down()
  await page.mouse.move(from[0] + dx / 2, from[1] + dy / 2, { steps: 4 })
  await page.mouse.move(from[0] + dx, from[1] + dy, { steps: 4 })
  if (opts.escape) await page.keyboard.press('Escape')
  await page.mouse.up()
  if (opts.shift) await page.keyboard.up('Shift')
}

test('dragging the corner handle resizes the canvas; the picture stays put, the zoom stays, the canvas is centred; undo restores', async () => {
  const { page } = ctx
  // Something on the canvas, and the pen tool active (the handle must win over the tool).
  await pickTool(page, 'shape')
  await dragWorld(page, [100, 100], [300, 250])
  await pickTool(page, 'pen')
  const before = await objects(page)
  const v0 = await view(page)
  // Dragging away from the canvas grows it; a few hundred screen px = that / zoom canvas px.
  const [hx, hy] = await handle(page, 'se')
  // The cursor shows the resize arrows over the handle.
  await page.mouse.move(hx, hy)
  await expect(page.getByTestId('canvas')).toHaveCSS('cursor', 'nwse-resize')
  await dragFrom(page, [hx, hy], -200, -100)
  const s1 = await size(page)
  expect(s1.w).toBeCloseTo(1280 - 200 / v0.zoom, -1)
  expect(s1.h).toBeCloseTo(720 - 100 / v0.zoom, -1)
  await expect(page.getByTestId('canvas-size')).toHaveText(`${s1.w} × ${s1.h} px`)
  // No stroke was drawn, the shape did not move; same zoom, the smaller canvas centred again.
  const after = await objects(page)
  expect(after).toHaveLength(before.length)
  expect(after[0].x).toBe(before[0].x)
  expect(after[0].y).toBe(before[0].y)
  await expectCentred(page)
  expect((await view(page)).zoom).toBe(v0.zoom)
  await expect(page.getByTestId('tab-dirty')).toBeVisible()
  await shot(page, 'canvas-resized')
  await page.keyboard.press('Control+z')
  expect(await size(page)).toEqual({ w: 1280, h: 720 })
})

test('the right and bottom handles change one side only; Shift on the corner keeps the proportions', async () => {
  const { page } = ctx
  const v = await view(page)
  let [hx, hy] = await handle(page, 'e')
  await page.mouse.move(hx, hy)
  await expect(page.getByTestId('canvas')).toHaveCSS('cursor', 'ew-resize')
  await dragFrom(page, [hx, hy], -120, 80)
  let s = await size(page)
  expect(s.h).toBe(720)
  expect(s.w).toBeCloseTo(1280 - 120 / v.zoom, -1)
  ;[hx, hy] = await handle(page, 's')
  await page.mouse.move(hx, hy)
  await expect(page.getByTestId('canvas')).toHaveCSS('cursor', 'ns-resize')
  await dragFrom(page, [hx, hy], 90, -60)
  const s2 = await size(page)
  expect(s2.w).toBe(s.w)
  expect(s2.h).toBeCloseTo(720 - 60 / v.zoom, -1)
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  expect(await size(page)).toEqual({ w: 1280, h: 720 })
  ;[hx, hy] = await handle(page, 'se')
  await dragFrom(page, [hx, hy], -300, -30, { shift: true })
  s = await size(page)
  expect(s.w / s.h).toBeCloseTo(1280 / 720, 1)
  await page.keyboard.press('Control+z')
})

test('Escape during a handle drag cancels it; a click on the handle changes nothing', async () => {
  const { page } = ctx
  const past = await state<number>(page, '(s) => s.activeTab().past.length')
  const [hx, hy] = await handle(page, 'se')
  await dragFrom(page, [hx, hy], -150, -150, { escape: true })
  expect(await size(page)).toEqual({ w: 1280, h: 720 })
  await page.mouse.click(hx, hy)
  expect(await size(page)).toEqual({ w: 1280, h: 720 })
  expect(await state<number>(page, '(s) => s.activeTab().past.length')).toBe(past)
})

test('a canvas made larger by its handle can be drawn on in the new area', async () => {
  const { page } = ctx
  await page.keyboard.press('Control+0')
  const [hx, hy] = await handle(page, 'se')
  // Zoomed to fit, grow it a bit (towards the window edge there is room).
  await dragFrom(page, [hx, hy], 30, 20)
  const s = await size(page)
  expect(s.w).toBeGreaterThan(1280)
  expect(s.h).toBeGreaterThan(720)
  // The new strip is background and paintable.
  expect(await pixelAt(page, s.w - 2, s.h - 2)).toEqual([255, 255, 255, 255])
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+0')
})

test('Crop to content is greyed out on an empty canvas everywhere', async () => {
  const { page, app } = ctx
  await page.keyboard.press('Control+n')
  await page.getByTestId('new-ok').click()
  await expect(page.getByTestId('tab')).toHaveCount(2)
  await page.getByTestId('image-menu').click()
  await expect(page.getByTestId('crop-content')).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.getByTestId('sidebar-properties').click()
  await expect(page.getByTestId('canvas-crop-content')).toBeDisabled()
  await expect.poll(() => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('cropContent')?.enabled)).toBe(false)
  // The shortcut on an empty canvas only says so.
  await page.keyboard.press('Control+Alt+x')
  await expect(page.getByTestId('last-log')).toContainText('nothing on the canvas')
  expect(await size(page)).toEqual({ w: 1280, h: 720 })
})

test('Crop to content cuts the canvas down to the drawing, exactly, and undo brings it back', async () => {
  const { page, app } = ctx
  await pickTool(page, 'shape')
  await page.getByTestId('fill-mode').locator('button[data-value=both]').click()
  await page.getByTestId('swatches').locator('button[title^="#ed1c24"]').click({ button: 'right' })
  await page.getByTestId('stroke-width').locator('input[type=number]').fill('4')
  await dragWorld(page, [200, 150], [400, 300])
  await pickTool(page, 'pen')
  await dragWorld(page, [600, 400], [700, 420])
  // Enabled now, in all three places.
  await expect.poll(() => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('cropContent')?.enabled)).toBe(true)
  await expect(page.getByTestId('canvas-crop-content')).toBeEnabled()
  await page.getByTestId('image-menu').click()
  await expect(page.getByTestId('crop-content')).toBeEnabled()
  await page.getByTestId('crop-content').click()
  // Shape outline 4 px: from 198 to 402; the stroke reaches 702 x 422 (+ antialiasing).
  const s = await size(page)
  expect(s.w).toBeGreaterThanOrEqual(503)
  expect(s.w).toBeLessThanOrEqual(507)
  expect(s.h).toBeGreaterThanOrEqual(273)
  expect(s.h).toBeLessThanOrEqual(277)
  const rect = (await objects(page))[0]
  expect(rect.x as number).toBeGreaterThanOrEqual(1)
  expect(rect.x as number).toBeLessThanOrEqual(3)
  // The outline touches the new edges; nothing was cut off.
  const left = await pixelAt(page, 0, 70)
  expect(left[0] + left[1] + left[2]).toBeLessThan(500)
  await expect(page.getByTestId('last-log')).toContainText(`Cropped to ${s.w} × ${s.h}`)
  await shot(page, 'canvas-cropped')
  // Again: already fits.
  await page.keyboard.press('Control+Alt+x')
  await expect(page.getByTestId('last-log')).toContainText('already fits')
  await page.keyboard.press('Control+z')
  expect(await size(page)).toEqual({ w: 1280, h: 720 })
  expect((await objects(page))[0].x).toBeCloseTo(200, 0)
})

test('Crop to content on a transparent canvas trims to the visible pixels', async () => {
  const { page } = ctx
  await page.keyboard.press('Control+n')
  await page.getByTestId('new-width').fill('400')
  await page.getByTestId('new-height').fill('300')
  await page.getByTestId('new-bg').selectOption('transparent')
  await page.getByTestId('new-ok').click()
  await pickTool(page, 'shape')
  await page.getByTestId('fill-mode').locator('button[data-value=fill]').click()
  await dragWorld(page, [50, 60], [150, 110])
  await page.keyboard.press('Control+Alt+x')
  const s = await size(page)
  expect(s.w).toBeGreaterThanOrEqual(100)
  expect(s.w).toBeLessThanOrEqual(103)
  expect(s.h).toBeGreaterThanOrEqual(50)
  expect(s.h).toBeLessThanOrEqual(53)
  // From the context menu too (undo, then crop again there).
  await page.keyboard.press('Control+z')
  await pickTool(page, 'select')
  const box = await canvasBox(page)
  const v = await view(page)
  await page.mouse.click(box.x + v.panX + 300 * v.zoom, box.y + v.panY + 250 * v.zoom, { button: 'right' })
  await page.getByTestId('ctx-crop-content').click()
  expect((await size(page)).w).toBeLessThanOrEqual(103)
})

test('the canvas stays centred when the window or the side panel changes size, and on a tab from another window size', async () => {
  const { page, app } = ctx
  const main = 'BrowserWindow.getAllWindows().find((w) => w.getTitle() !== "Select a region")'
  void main
  await expectCentred(page)
  // A smaller and a bigger window.
  const b0 = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.getBounds())
  await app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.setBounds({ ...b, width: b.width - 200, height: b.height - 120 }), b0)
  await expectCentred(page)
  await app.evaluate(({ BrowserWindow }, b) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.setBounds(b), b0)
  await expectCentred(page)
  // The side panel closed and opened.
  await page.evaluate(() => (window as unknown as { __editor: { getState: () => { setUi: (p: unknown) => void } } }).__editor.getState().setUi({ sidebarOpen: false }))
  await expectCentred(page)
  await page.evaluate(() => (window as unknown as { __editor: { getState: () => { setUi: (p: unknown) => void } } }).__editor.getState().setUi({ sidebarOpen: true }))
  await expectCentred(page)
  // A tab whose saved view is off to the side (another window size): centred when shown.
  const first = await state<string>(page, '(s) => s.activeId')
  await page.keyboard.press('Control+n')
  await page.getByTestId('new-width').fill('400')
  await page.getByTestId('new-height').fill('300')
  await page.getByTestId('new-ok').click()
  await expectCentred(page)
  await page.evaluate((id) => {
    const s = (window as unknown as { __editor: { getState: () => { tabs: { id: string; view: { zoom: number } }[]; setView: (id: string, v: unknown) => void; activateTab: (id: string) => void } } }).__editor.getState()
    s.setView(id, { zoom: s.tabs.find((t) => t.id === id)!.view.zoom, panX: 5, panY: 7 })
  }, first)
  await page.getByTestId('tab').first().click()
  await expectCentred(page)
})
