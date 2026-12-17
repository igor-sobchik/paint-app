// UI: command palette, shortcuts dialog, context menu, colour popover, screenshots of a screen
// source, keyboard tool switching, the menu bar.

import { expect, test } from '@playwright/test'
import { clickWorld, closeApp, dragWorld, expectNoErrors, launchApp, objects, pickTool, selection, shot, state, type AppCtx, waitOverlay, waitOverlaysGone } from './helpers'

let ctx: AppCtx
test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  ctx = await launchApp()
})
test.afterAll(async () => {
  await closeApp(ctx)
})

test('single-key shortcuts switch tools; X swaps colours', async () => {
  const { page } = ctx
  for (const [key, tool] of [
    ['v', 'select'],
    ['m', 'rectSelect'],
    ['q', 'lasso'],
    ['b', 'pen'],
    ['e', 'eraser'],
    ['g', 'fill'],
    ['t', 'text'],
    ['l', 'line'],
    ['a', 'arrow'],
    ['u', 'shape'],
    ['p', 'polygon'],
    ['z', 'zoom'],
    ['h', 'hand']
  ]) {
    await page.keyboard.press(key)
    await expect(page.getByTestId(`tool-${tool}`)).toHaveAttribute('aria-pressed', 'true')
  }
  const before = await state<{ stroke: string; fill: string }>(page, '(s) => ({ stroke: s.options.stroke, fill: s.options.fill })')
  await page.keyboard.press('x')
  const after = await state<{ stroke: string; fill: string }>(page, '(s) => ({ stroke: s.options.stroke, fill: s.options.fill })')
  expect(after).toEqual({ stroke: before.fill, fill: before.stroke })
  await page.keyboard.press('x')
})

test('the command palette runs commands', async () => {
  const { page } = ctx
  await page.keyboard.press('Control+Shift+p')
  await expect(page.getByTestId('palette')).toBeVisible()
  await page.getByTestId('palette-input').fill('tool brush')
  await expect(page.getByTestId('palette-item').first()).toHaveAttribute('data-id', 'tool:pen')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('palette')).toBeHidden()
  await expect(page.getByTestId('tool-pen')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Control+Shift+p')
  await page.getByTestId('palette-input').fill('grid')
  await page.keyboard.press('Enter')
  expect(await state<boolean>(page, '(s) => s.ui.grid')).toBe(true)
  await page.keyboard.press('Control+g')
  expect(await state<boolean>(page, '(s) => s.ui.grid')).toBe(false)
  await page.keyboard.press('Control+r')
  expect(await state<boolean>(page, '(s) => s.ui.rulers')).toBe(true)
  await shot(page, 'ui-rulers')
  await page.keyboard.press('Control+r')
})

test('shortcuts dialog and about dialog open and close', async () => {
  const { page } = ctx
  await page.keyboard.press('F1')
  await expect(page.getByTestId('shortcuts-dialog')).toBeVisible()
  await expect(page.getByTestId('shortcuts-dialog')).toContainText('Rectangle select')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('shortcuts-dialog')).toBeHidden()
  await page.getByTestId('more-menu').click()
  await page.getByRole('menuitem', { name: 'About PaintApp' }).click()
  await expect(page.getByTestId('about-dialog')).toBeVisible()
  await page.keyboard.press('Escape')
})

test('Escape closes a dialog also when the focus is not inside it', async () => {
  const { page } = ctx
  await page.keyboard.press('Control+,')
  await expect(page.getByTestId('settings-dialog')).toBeVisible()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('settings-dialog')).toBeHidden()
})

test('the context menu acts on the object under the cursor', async () => {
  const { page } = ctx
  await pickTool(page, 'shape')
  await page.getByTestId('fill-mode').locator('button[data-value=both]').click()
  await dragWorld(page, [100, 100], [300, 250])
  await dragWorld(page, [200, 150], [400, 300])
  await pickTool(page, 'select')
  await page.keyboard.press('Escape')
  await clickWorld(page, [150, 120], { button: 'right' })
  const [a, b] = (await objects(page)).map((o) => o.id)
  expect(await selection(page)).toEqual([a])
  await page.getByRole('menuitem', { name: 'Bring to front' }).click()
  expect((await objects(page)).map((o) => o.id)).toEqual([b, a])
  await clickWorld(page, [150, 120], { button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  expect((await objects(page)).map((o) => o.id)).toEqual([b])
  await page.keyboard.press('Control+z')
  expect((await objects(page)).length).toBe(2)
})

test('the colour popover edits the colour by hex and sliders', async () => {
  const { page } = ctx
  await page.keyboard.press('Escape')
  await page.getByTestId('color-1').click()
  await expect(page.getByTestId('color-popover')).toBeVisible()
  await page.getByTestId('color-hex').fill('#123456')
  expect(await state<string>(page, '(s) => s.options.stroke')).toBe('#123456')
  const sv = page.getByTestId('color-sv')
  const box = (await sv.boundingBox())!
  await page.mouse.click(box.x + box.width - 2, box.y + 2) // top-right: full saturation and value
  const c = await state<string>(page, '(s) => s.options.stroke')
  expect(c).not.toBe('#123456')
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByTestId('color-popover')).toBeHidden()
  // Recent colours show up in the swatches.
  await expect(page.getByTestId('swatches').locator(`button[title^="${c}"]`)).toBeVisible()
})

test('screenshot of a screen source inserts an image at the screen size', async () => {
  test.setTimeout(60_000)
  const { page } = ctx
  const sources = await page.evaluate(() => window.api.captureSources(['screen']))
  expect(sources.length).toBeGreaterThan(0)
  const n = (await objects(page)).length
  await page.getByTestId('screenshot-menu').click()
  await page.getByTestId('shot-screen').click()
  await expect(page.getByTestId('screenshot-dialog')).toBeVisible()
  await expect(page.getByTestId('source-card').first()).toBeVisible()
  await page.getByTestId('shot-target').selectOption('newTab')
  // Keep the window visible so the test can keep driving it.
  await page.getByText('Hide PaintApp').click()
  await page.getByTestId('source-card').first().click()
  await expect(page.getByTestId('tab')).toHaveCount(2, { timeout: 30_000 })
  await expect(page.getByTestId('last-log')).toContainText('Captured')
  const objs = await objects(page)
  expect(objs).toHaveLength(1)
  expect(objs[0].type).toBe('image')
  expect(objs[0].w as number).toBeGreaterThan(400)
  await shot(page, 'ui-screenshot')
  await page.keyboard.press('Control+w')
  await page.getByTestId('dont-save').click()
  expect((await objects(page)).length).toBe(n)
  await expectNoErrors(ctx)
})

const startRegionShot = (page: import('@playwright/test').Page) =>
  page.evaluate(() => void (window as unknown as { __shotRegion: (o: unknown) => Promise<void> }).__shotRegion({ hideWindow: false, delayMs: 0, target: 'insert' }))

test('region screenshot: the overlay windows take a rectangle and the crop lands on the canvas', async () => {
  test.setTimeout(90_000)
  const { page, app } = ctx
  const n = (await objects(page)).length
  await startRegionShot(page)
  const overlay = await waitOverlay(app)
  await expect(overlay.locator('#countdown')).toContainText('closes in')
  // A plain click selects nothing and leaves the overlay ready for a real drag.
  await overlay.mouse.click(50, 50)
  await expect(overlay.locator('#sel')).toBeHidden()
  // Drag a 300×200 rectangle.
  await overlay.mouse.move(100, 100)
  await overlay.mouse.down()
  await overlay.mouse.move(250, 200, { steps: 5 })
  await overlay.mouse.move(400, 300, { steps: 5 })
  await expect(overlay.locator('#label')).toHaveText('300 × 200')
  await overlay.mouse.up()
  await expect.poll(async () => (await objects(page)).length, { timeout: 20_000 }).toBe(n + 1)
  const img = (await objects(page))[n]
  expect(img.type).toBe('image')
  const scale = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor)
  expect(img.w).toBeCloseTo(300 * scale, 0)
  expect(img.h).toBeCloseTo(200 * scale, 0)
  await waitOverlaysGone(app)
  await page.keyboard.press('Control+z')
  expect((await objects(page)).length).toBe(n)
})

test('region screenshot can always be left: Escape, Cancel button, right-click, Escape in the main window', async () => {
  test.setTimeout(120_000)
  const { page, app } = ctx
  const n = (await objects(page)).length
  const open = async () => {
    await startRegionShot(page)
    return waitOverlay(app)
  }
  const gone = async () => {
    await waitOverlaysGone(app)
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length)).toBe(1)
    expect((await objects(page)).length).toBe(n)
  }
  const step = (name: string) => console.log('[escape-routes]', name)
  // Escape (the overlay may close before the key-up arrives).
  step('escape')
  let o = await open()
  await o.keyboard.press('Escape').catch(() => undefined)
  await gone()
  // Escape after a drag has started.
  step('escape mid-drag')
  o = await open()
  await o.mouse.move(100, 100)
  await o.mouse.down()
  await o.mouse.move(200, 200, { steps: 3 })
  await o.keyboard.press('Escape').catch(() => undefined)
  await gone()
  // The button is let go of later, as a person would.
  await o.mouse.up().catch(() => undefined)
  // The Cancel button.
  step('cancel button')
  o = await open()
  await o.locator('#cancel').click().catch(() => undefined)
  await gone()
  // Right-click.
  step('right-click')
  o = await open()
  await o.mouse.click(300, 300, { button: 'right' }).catch(() => undefined)
  await gone()
  // Escape in the main window while the overlays are up.
  step('escape in main window')
  o = await open()
  await page.keyboard.press('Escape')
  await gone()
  // The main window is back and usable.
  await expect(page.getByTestId('canvas')).toBeVisible()
})

test('the native menu sends actions to the window', async () => {
  const { page } = ctx
  await ctx.app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()?.items.find((i) => i.label === '&Image')?.submenu?.items.find((i) => i.label === 'Rotate 90° right')
    item?.click()
  })
  await expect(page.getByTestId('canvas-size')).toHaveText('720 × 1280 px')
  await page.keyboard.press('Control+z')
  await expect(page.getByTestId('canvas-size')).toHaveText('1280 × 720 px')
  // Theme from the menu.
  await ctx.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('theme-light')?.click())
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(244, 245, 247)')
  await shot(page, 'ui-light')
  await ctx.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('theme-system')?.click())
})
