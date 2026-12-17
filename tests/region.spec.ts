// Paint-style region selection (rectangle / free-form), the eraser, the fill bucket, the colour
// picker, cropping and zooming.

import { expect, test } from '@playwright/test'
import { clickWorld, closeApp, dragWorld, expectNoErrors, launchApp, objects, pickTool, pixelAt, selection, shot, state, type AppCtx } from './helpers'

let ctx: AppCtx
test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  ctx = await launchApp()
})
test.afterAll(async () => {
  await closeApp(ctx)
})

const sum = (c: number[]) => c[0] + c[1] + c[2]

test('a rectangle selection that cuts a shape splits it into an inside and an outside piece', async () => {
  const { page } = ctx
  await pickTool(page, 'shape')
  await page.getByTestId('fill-mode').locator('button[data-value=both]').click()
  await page.getByTestId('swatches').locator('button[title^="#00a2e8"]').click({ button: 'right' })
  await dragWorld(page, [100, 100], [500, 300]) // blue filled rect
  await pickTool(page, 'pen')
  await dragWorld(page, [700, 100], [900, 200]) // a stroke far away
  expect(await objects(page)).toHaveLength(2)

  await pickTool(page, 'rectSelect')
  await dragWorld(page, [300, 50], [600, 350]) // cuts the rect in half, misses the stroke
  const objs = await objects(page)
  // The rect became two image pieces; the stroke is untouched.
  expect(objs).toHaveLength(3)
  const images = objs.filter((o) => o.type === 'image')
  expect(images).toHaveLength(2)
  expect(objs.find((o) => o.type === 'stroke')).toBeTruthy()
  const sel = await selection(page)
  expect(sel).toHaveLength(1)
  const inside = objs.find((o) => o.id === sel[0])!
  // The cut edge is exact; the far edges carry the 2 px of outline that sticks out of the shape.
  expect(inside.x).toBeCloseTo(300, 0)
  expect(inside.w).toBeCloseTo(202, 0)
  const outside = images.find((o) => o.id !== sel[0])!
  expect(outside.x).toBeCloseTo(98, 0)
  expect(outside.w).toBeCloseTo(202, 0)
  // Pixels: still blue on both sides.
  expect(await pixelAt(page, 200, 200)).toEqual([0, 162, 232, 255])
  expect(await pixelAt(page, 400, 200)).toEqual([0, 162, 232, 255])
  await shot(page, 'region-split')

  // Dragging inside the region moves the piece (and leaves the background behind).
  await dragWorld(page, [400, 200], [400, 500])
  const moved = (await objects(page)).find((o) => o.id === sel[0])!
  expect(moved.y).toBeCloseTo(398, 0)
  expect(await pixelAt(page, 400, 200)).toEqual([255, 255, 255, 255])
  expect(await pixelAt(page, 400, 500)).toEqual([0, 162, 232, 255])
  // Delete removes the piece; the rest stays.
  await page.keyboard.press('Delete')
  expect((await objects(page)).length).toBe(2)
  expect(await pixelAt(page, 400, 500)).toEqual([255, 255, 255, 255])
  expect(await pixelAt(page, 200, 200)).toEqual([0, 162, 232, 255])
  // Undo brings it back as one step.
  await page.keyboard.press('Control+z')
  expect((await objects(page)).length).toBe(3)
})

test('a region fully containing objects selects them as editable objects', async () => {
  const { page } = ctx
  const before = await objects(page)
  await dragWorld(page, [650, 50], [950, 250]) // around the stroke
  const after = await objects(page)
  expect(after.length).toBe(before.length)
  const sel = await selection(page)
  expect(sel).toHaveLength(1)
  expect(after.find((o) => o.id === sel[0])!.type).toBe('stroke')
  await page.keyboard.press('Escape')
  expect(await selection(page)).toEqual([])
  expect(await state<unknown>(page, '(s) => s.activeTab().region')).toBeNull()
})

test('free-form selection cuts along the lasso', async () => {
  const { page } = ctx
  await pickTool(page, 'lasso')
  const box = (await page.getByTestId('canvas').boundingBox())!
  const v = await state<{ zoom: number; panX: number; panY: number }>(page, '(s) => s.activeTab().view')
  const pt = (x: number, y: number) => [box.x + x * v.zoom + v.panX, box.y + y * v.zoom + v.panY] as const
  // A triangle over the left piece of the blue rect.
  const tri: [number, number][] = [
    [120, 120],
    [280, 120],
    [200, 280]
  ]
  await page.mouse.move(...pt(...tri[0]))
  await page.mouse.down()
  for (const [x, y] of [tri[1], tri[2], tri[0]]) {
    for (let i = 1; i <= 8; i++) {
      // interpolate from the previous
    }
    await page.mouse.move(...pt(x, y), { steps: 8 })
  }
  await page.mouse.up()
  const sel = await selection(page)
  expect(sel).toHaveLength(1)
  const piece = (await objects(page)).find((o) => o.id === sel[0])!
  expect(piece.type).toBe('image')
  expect(piece.w as number).toBeLessThan(170)
  await dragWorld(page, [200, 170], [200, 600])
  // The triangle's old area shows the background, its corner area was not part of the lasso.
  expect(await pixelAt(page, 200, 170)).toEqual([255, 255, 255, 255])
  expect(await pixelAt(page, 110, 270)).toEqual([0, 162, 232, 255])
  await shot(page, 'region-lasso')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Escape')
})

test('crop to selection shrinks the canvas to the region', async () => {
  const { page } = ctx
  await pickTool(page, 'rectSelect')
  await dragWorld(page, [50, 50], [650, 350])
  await page.getByTestId('crop').click()
  await expect(page.getByTestId('canvas-size')).toHaveText('600 × 300 px')
  expect(await pixelAt(page, 150, 150)).toEqual([0, 162, 232, 255])
  await page.keyboard.press('Control+z')
  await expect(page.getByTestId('canvas-size')).toHaveText('1280 × 720 px')
})

test('the pixel eraser punches holes (the touched vector becomes an image); object mode removes objects', async () => {
  const { page } = ctx
  await pickTool(page, 'select')
  await page.keyboard.press('Escape')
  const before = await objects(page)
  const stroke = before.find((o) => o.type === 'stroke')!
  await pickTool(page, 'eraser')
  await page.getByTestId('eraser-mode').locator('button[data-value=pixel]').click()
  await page.getByTestId('eraser-size').locator('input[type=number]').fill('30')
  // Erase across the middle of the left blue piece.
  await dragWorld(page, [200, 80], [200, 320], { steps: 20 })
  let after = await objects(page)
  expect(after.length).toBe(before.length)
  expect(await pixelAt(page, 200, 200)).toEqual([255, 255, 255, 255])
  expect(await pixelAt(page, 150, 200)).toEqual([0, 162, 232, 255])
  // The stroke is a vector still (not touched).
  expect(after.find((o) => o.id === stroke.id)).toBeTruthy()
  // Erasing the stroke turns it into an image with a gap.
  await dragWorld(page, [800, 80], [800, 220], { steps: 10 })
  after = await objects(page)
  expect(after.find((o) => o.id === stroke.id)).toBeFalsy()
  expect(after.filter((o) => o.type === 'image').length).toBe(before.filter((o) => o.type === 'image').length + 1)
  // Object mode: one drag over an object removes it entirely.
  await page.getByTestId('eraser-mode').locator('button[data-value=object]').click()
  const n = after.length
  await dragWorld(page, [140, 250], [160, 260])
  expect((await objects(page)).length).toBe(n - 1)
  await page.keyboard.press('Control+z')
  expect((await objects(page)).length).toBe(n)
  await shot(page, 'region-eraser')
  await expectNoErrors(ctx)
})

test('fill bucket: flood fill of the background, colouring a shape, with undo', async () => {
  const { page } = ctx
  await pickTool(page, 'shape')
  await page.getByTestId('fill-mode').locator('button[data-value=outline]').click()
  await page.getByTestId('swatches').locator('button[title^="#000000"]').click()
  await dragWorld(page, [900, 400], [1100, 600]) // an unfilled black square
  const n = (await objects(page)).length
  await pickTool(page, 'fill')
  await page.getByTestId('swatches').locator('button[title^="#ff7f27"]').click()
  // Clicking inside the outline-only square: the square is hit (geometric interior is not a hit for
  // unfilled shapes), so the flood fills the enclosed background area.
  await clickWorld(page, [1000, 500])
  await expect.poll(async () => (await objects(page)).length).toBe(n + 1)
  expect(await pixelAt(page, 1000, 500)).toEqual([255, 127, 39, 255])
  expect(await pixelAt(page, 1200, 650)).toEqual([255, 255, 255, 255])
  const fill = (await objects(page))[n]
  expect(fill.type).toBe('image')
  expect(fill.w as number).toBeLessThan(205)
  // Shift+click on the square's outline recolours the object itself.
  await clickWorld(page, [900, 500], { modifiers: ['Shift'] })
  const sq = (await objects(page))[n - 1]
  expect(sq.fill).toBe('#ff7f27')
  // Fill tolerance: filling the white background changes the whole outside.
  await page.getByTestId('swatches').locator('button[title^="#efe4b0"]').click()
  await clickWorld(page, [1200, 650])
  await expect.poll(async () => (await objects(page)).length).toBe(n + 2)
  expect(await pixelAt(page, 1200, 650)).toEqual([239, 228, 176, 255])
  expect(await pixelAt(page, 20, 20)).toEqual([239, 228, 176, 255])
  await page.keyboard.press('Control+z')
  expect(await pixelAt(page, 20, 20)).toEqual([255, 255, 255, 255])
  await shot(page, 'region-fill')
})

test('the colour picker picks colour 1 (left) or colour 2 (right) and returns to the previous tool', async () => {
  const { page } = ctx
  await pickTool(page, 'pen')
  await pickTool(page, 'picker')
  await clickWorld(page, [1000, 500])
  expect(await state<string>(page, '(s) => s.options.stroke')).toBe('#ff7f27')
  await expect(page.getByTestId('tool-pen')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('i')
  await expect(page.getByTestId('tool-picker')).toHaveAttribute('aria-pressed', 'true')
  await clickWorld(page, [150, 200], { button: 'right' })
  expect(await state<string>(page, '(s) => s.options.fill')).toBe('#00a2e8')
})

test('zoom: ctrl+wheel around the cursor, fit, 100%, keyboard', async () => {
  const { page } = ctx
  const z0 = await state<number>(page, '(s) => s.activeTab().view.zoom')
  const box = (await page.getByTestId('canvas').boundingBox())!
  await page.mouse.move(box.x + 300, box.y + 300)
  await page.mouse.wheel(0, -300)
  // Playwright's synthetic wheel carries no modifiers: dispatch a Ctrl+wheel on the canvas itself.
  await page.getByTestId('canvas').evaluate((el, [cx, cy]) => el.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, ctrlKey: true, clientX: cx, clientY: cy, bubbles: true, cancelable: true })), [box.x + 300, box.y + 300])
  const z1 = await state<number>(page, '(s) => s.activeTab().view.zoom')
  expect(z1).toBeGreaterThan(z0)
  await page.keyboard.press('Control+1')
  expect(await state<number>(page, '(s) => s.activeTab().view.zoom')).toBe(1)
  await expect(page.getByTestId('zoom-level')).toHaveText('100%')
  await page.keyboard.press('Control+0')
  expect(await state<number>(page, '(s) => s.activeTab().view.zoom')).toBeCloseTo(z0, 3)
  await page.keyboard.press('Control+=')
  expect(await state<number>(page, '(s) => s.activeTab().view.zoom')).toBeGreaterThan(z0)
  await page.keyboard.press('Control+-')
  // Zoom tool: click zooms in, alt+click out.
  await pickTool(page, 'zoom')
  const z2 = await state<number>(page, '(s) => s.activeTab().view.zoom')
  await clickWorld(page, [300, 300])
  expect(await state<number>(page, '(s) => s.activeTab().view.zoom')).toBeCloseTo(z2 * 2, 2)
  await clickWorld(page, [300, 300], { modifiers: ['Alt'] })
  expect(await state<number>(page, '(s) => s.activeTab().view.zoom')).toBeCloseTo(z2, 2)
  // Hand tool pans.
  await pickTool(page, 'hand')
  const p0 = await state<number>(page, '(s) => s.activeTab().view.panX')
  await page.keyboard.press('Control+=')
  await page.keyboard.press('Control+=')
  await page.keyboard.press('Control+=')
  const p1 = await state<number>(page, '(s) => s.activeTab().view.panX')
  await dragWorld(page, [300, 300], [200, 300])
  const p2 = await state<number>(page, '(s) => s.activeTab().view.panX')
  expect(p2).not.toBeCloseTo(p1, 0)
  void p0
  await page.keyboard.press('Control+0')
  await expectNoErrors(ctx)
})
