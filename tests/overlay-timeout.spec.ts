// The emergency deadline: an overlay nobody finishes closes itself and the window comes back.

import { expect, test } from '@playwright/test'
import { closeApp, launchApp, objects, waitOverlay, waitOverlaysGone, type AppCtx } from './helpers'

let ctx: AppCtx
test.beforeAll(async () => {
  ctx = await launchApp({ env: { PA_OVERLAY_TIMEOUT_MS: '6000' } })
})
test.afterAll(async () => {
  await closeApp(ctx)
})

test('overlays close on their own after the deadline, also with the main window hidden', async () => {
  test.setTimeout(90_000)
  const { page, app } = ctx
  const n = (await objects(page)).length
  // Hide the main window as a real capture does.
  await page.evaluate(() => void (window as unknown as { __shotRegion: (o: unknown) => Promise<void> }).__shotRegion({ hideWindow: true, delayMs: 0, target: 'insert' }))
  const overlay = await waitOverlay(app)
  await expect(overlay.locator('#countdown')).toContainText('closes in')
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible() && w.getTitle().includes('PaintApp')))).toBe(false)
  // Do nothing: the deadline closes the overlay.
  await waitOverlaysGone(app, 20_000)
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible() && w.getTitle().includes('PaintApp'))), { timeout: 15_000 }).toBe(true)
  // Normally nothing was captured; a real mouse drag on the overlay while the test ran (the
  // overlay covers the actual screens) would have produced one picture, which is also fine.
  expect((await objects(page)).length).toBeLessThanOrEqual(n + 1)
  const after = (await objects(page)).length
  // A second capture works after the first timed out.
  await page.evaluate(() => void (window as unknown as { __shotRegion: (o: unknown) => Promise<void> }).__shotRegion({ hideWindow: false, delayMs: 0, target: 'insert' }))
  const overlay2 = await waitOverlay(app)
  await overlay2.mouse.move(100, 100)
  await overlay2.mouse.down()
  await overlay2.mouse.move(300, 250, { steps: 5 })
  await overlay2.mouse.up()
  await expect.poll(async () => (await objects(page)).length, { timeout: 20_000 }).toBe(after + 1)
})
