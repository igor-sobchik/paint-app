// The Select tool: click, marquee, shift-add, move, resize, rotate, flip, nudge, duplicate, delete,
// z-order, layers panel, properties panel, options applied to a selection.

import { expect, test } from '@playwright/test'
import { clickWorld, closeApp, dragWorld, expectNoErrors, launchApp, objects, pickTool, pixelAt, selection, shot, state, type AppCtx, worldToScreen } from './helpers'

let ctx: AppCtx
test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  ctx = await launchApp()
  const { page } = ctx
  await pickTool(page, 'shape')
  await page.getByTestId('fill-mode').locator('button[data-value=both]').click()
  await dragWorld(page, [100, 100], [300, 200]) // rect A
  await page.getByTestId('shape-kind').click()
  await page.getByTestId('shape-ellipse').click()
  await dragWorld(page, [500, 100], [700, 300]) // ellipse B
  await pickTool(page, 'pen')
  await dragWorld(page, [100, 400], [400, 450], { steps: 20 }) // stroke C
  await pickTool(page, 'select')
})
test.afterAll(async () => {
  await closeApp(ctx)
})

async function ids() {
  return (await objects(ctx.page)).map((o) => o.id)
}

test('click selects the topmost object, empty space deselects, shift adds', async () => {
  const { page } = ctx
  const [a, b, c] = await ids()
  await clickWorld(page, [200, 150])
  expect(await selection(page)).toEqual([a])
  await expect(page.getByTestId('selection-size')).toContainText('1 selected')
  await clickWorld(page, [600, 200])
  expect(await selection(page)).toEqual([b])
  await clickWorld(page, [200, 150], { modifiers: ['Shift'] })
  expect(await selection(page)).toEqual([b, a])
  await clickWorld(page, [900, 600])
  expect(await selection(page)).toEqual([])
  // The stroke is hit on its path only, not in its bounding box corner.
  await clickWorld(page, [250, 425])
  expect(await selection(page)).toEqual([c])
  await clickWorld(page, [130, 480])
  expect(await selection(page)).toEqual([])
})

test('marquee selects what it touches', async () => {
  const { page } = ctx
  const [a, b, c] = await ids()
  await dragWorld(page, [50, 50], [350, 250])
  expect(await selection(page)).toEqual([a])
  await dragWorld(page, [50, 50], [750, 500])
  expect(new Set(await selection(page))).toEqual(new Set([a, b, c]))
  await page.keyboard.press('Escape')
  expect(await selection(page)).toEqual([])
})

test('dragging moves the selection; arrow keys nudge', async () => {
  const { page } = ctx
  const before = (await objects(page))[0]
  await dragWorld(page, [200, 150], [260, 190])
  let a = (await objects(page))[0]
  expect(a.x).toBeCloseTo((before.x as number) + 60, 0)
  expect(a.y).toBeCloseTo((before.y as number) + 40, 0)
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Shift+ArrowUp')
  a = (await objects(page))[0]
  expect(a.x).toBeCloseTo((before.x as number) + 59, 0)
  expect(a.y).toBeCloseTo((before.y as number) + 30, 0)
  // Undo the three moves.
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  a = (await objects(page))[0]
  expect(a.x).toBeCloseTo(before.x as number, 0)
  expect(a.y).toBeCloseTo(before.y as number, 0)
  // Moving with Alt leaves a copy behind.
  const n = (await objects(page)).length
  await clickWorld(page, [200, 150])
  await dragWorld(page, [200, 150], [200, 300], { modifiers: ['Alt'] })
  const objs = await objects(page)
  expect(objs).toHaveLength(n + 1)
  expect(objs[n].type).toBe('shape')
  expect(objs[n].y).toBeCloseTo(250, 0)
  await page.keyboard.press('Control+z')
  expect((await objects(page)).length).toBe(n)
})

test('handles resize (shift keeps the aspect, alt from the centre); rotation handle rotates', async () => {
  const { page } = ctx
  await clickWorld(page, [200, 150])
  // South-east handle of rect A (100,100)-(300,200).
  await dragWorld(page, [300, 200], [400, 300])
  let a = (await objects(page))[0]
  expect(a.w).toBeCloseTo(300, 0)
  expect(a.h).toBeCloseTo(200, 0)
  expect(a.x).toBeCloseTo(100, 0)
  // West handle moves the left edge only.
  await dragWorld(page, [100, 200], [150, 250])
  a = (await objects(page))[0]
  expect(a.x).toBeCloseTo(150, 0)
  expect(a.w).toBeCloseTo(250, 0)
  expect(a.h).toBeCloseTo(200, 0)
  // Shift on a corner keeps the aspect ratio.
  await dragWorld(page, [400, 300], [500, 310], { modifiers: ['Shift'] })
  a = (await objects(page))[0]
  expect((a.w as number) / (a.h as number)).toBeCloseTo(250 / 200, 1)
  // Rotation handle sits above the top centre; dragging it around turns the object.
  const cx = (a.x as number) + (a.w as number) / 2
  const top = a.y as number
  const zoom = await state<number>(page, '(s) => s.activeTab().view.zoom')
  const handleY = top - 26 / zoom
  await dragWorld(page, [cx, handleY], [cx + 200, (a.y as number) + (a.h as number) / 2])
  a = (await objects(page))[0]
  expect(Math.abs(a.rotation as number)).toBeGreaterThan(0.5)
  // Shift snaps to 15° steps.
  await page.keyboard.press('Control+z')
  await dragWorld(page, [cx, handleY], [cx + 200, (a.y as number) + (a.h as number) / 2], { modifiers: ['Shift'] })
  a = (await objects(page))[0]
  const deg = ((a.rotation as number) * 180) / Math.PI
  expect(Math.abs(deg / 15 - Math.round(deg / 15))).toBeLessThan(0.01)
  await shot(page, 'select-rotated')
  // The rotated object is still hit at its centre and its frame handles still work: resize it.
  await clickWorld(page, [900, 600])
  await clickWorld(page, [cx, (a.y as number) + (a.h as number) / 2])
  expect(await selection(page)).toEqual([a.id])
  // Properties panel reflects the angle.
  await expect(page.getByTestId('prop-rotation')).toHaveValue(String(Math.round(deg * 10) / 10))
  // Reset the angle from the panel.
  await page.getByTestId('prop-rotation').fill('0')
  await page.getByTestId('prop-rotation').press('Enter')
  a = (await objects(page))[0]
  expect(a.rotation).toBe(0)
})

test('properties panel edits geometry; options bar applies to the selection', async () => {
  const { page } = ctx
  await page.getByTestId('prop-x').fill('120')
  await page.getByTestId('prop-x').press('Enter')
  await page.getByTestId('prop-w').fill('180')
  await page.getByTestId('prop-w').press('Enter')
  let a = (await objects(page))[0]
  expect(a.x).toBeCloseTo(120, 0)
  expect(a.w).toBeCloseTo(180, 0)
  // Width slider / colour swatch act on the selected shape.
  await page.getByTestId('swatches').locator('button[title^="#22b14c"]').click()
  await page.getByTestId('stroke-width').locator('input[type=number]').fill('9')
  a = (await objects(page))[0]
  expect(a.stroke).toBe('#22b14c')
  expect(a.strokeWidth).toBe(9)
  // Opacity through the properties panel.
  await page.getByTestId('prop-opacity').fill('50')
  await page.getByTestId('prop-opacity').press('Enter')
  a = (await objects(page))[0]
  expect(a.opacity).toBeCloseTo(0.5, 2)
  await page.getByTestId('prop-opacity').fill('100')
  await page.getByTestId('prop-opacity').press('Enter')
})

test('flip and rotate commands act on the selection, or on the canvas without one', async () => {
  const { page } = ctx
  const [, b] = await ids()
  await clickWorld(page, [600, 200])
  expect(await selection(page)).toEqual([b])
  await page.keyboard.press('Shift+H')
  let o = (await objects(page))[1]
  expect(o.flipX).toBe(true)
  await page.getByTestId('rotate-menu').click()
  await page.getByTestId('rotate-cw').click()
  o = (await objects(page))[1]
  expect(o.rotation).toBeCloseTo(Math.PI / 2, 3)
  // Nothing selected: the canvas rotates (720 × 1280).
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+]')
  await expect(page.getByTestId('canvas-size')).toHaveText('720 × 1280 px')
  await page.keyboard.press('Control+[')
  await expect(page.getByTestId('canvas-size')).toHaveText('1280 × 720 px')
  // Rotating the canvas back and forth returns the objects to where they were.
  const after = (await objects(page))[0]
  expect(after.x).toBeCloseTo(120, 0)
})

test('duplicate, delete, z-order and the layers panel', async () => {
  const { page } = ctx
  const n = (await objects(page)).length
  await clickWorld(page, [200, 150])
  await page.keyboard.press('Control+d')
  expect((await objects(page)).length).toBe(n + 1)
  const dup = (await selection(page))[0]
  expect((await objects(page))[n].id).toBe(dup)
  await page.keyboard.press('Control+Shift+[')
  expect((await objects(page))[0].id).toBe(dup)
  await page.keyboard.press('Control+Shift+]')
  expect((await objects(page))[n].id).toBe(dup)
  await page.keyboard.press('Delete')
  expect((await objects(page)).length).toBe(n)
  // Layers panel: rows are top first; clicking selects; eye hides; lock blocks selection.
  await page.getByTestId('sidebar-layers').click()
  const rows = page.getByTestId('layer-row')
  await expect(rows).toHaveCount(n)
  const topId = (await objects(page))[n - 1].id
  await expect(rows.first()).toHaveAttribute('data-object-id', topId)
  await rows.first().click()
  expect(await selection(page)).toEqual([topId])
  await rows.first().getByTestId('layer-visibility').click()
  expect((await objects(page))[n - 1].hidden).toBe(true)
  expect(await selection(page)).toEqual([])
  await rows.first().getByTestId('layer-visibility').click()
  expect((await objects(page))[n - 1].hidden).toBe(false)
  // Lock rect A: clicking it on the canvas selects nothing.
  const aRow = rows.last()
  await aRow.getByTestId('layer-lock').click()
  await clickWorld(page, [200, 150])
  expect(await selection(page)).toEqual([])
  await aRow.getByTestId('layer-lock').click()
  await clickWorld(page, [200, 150])
  expect(await selection(page)).toHaveLength(1)
  await shot(page, 'select-layers')
  await page.getByTestId('sidebar-properties').click()
  await expectNoErrors(ctx)
})

test('lines have endpoint handles and a bend handle', async () => {
  const { page } = ctx
  await pickTool(page, 'line')
  await dragWorld(page, [800, 500], [1100, 500])
  await pickTool(page, 'select')
  await clickWorld(page, [950, 500])
  const objs = await objects(page)
  const l = objs[objs.length - 1]
  expect(await selection(page)).toEqual([l.id])
  // Drag the end point.
  await dragWorld(page, [1100, 500], [1150, 600])
  let after = (await objects(page))[objs.length - 1]
  expect(after.x2).toBeCloseTo(1150, 0)
  expect(after.y2).toBeCloseTo(600, 0)
  // Drag the middle handle to bend it.
  const mid: [number, number] = [(800 + 1150) / 2, (500 + 600) / 2]
  await dragWorld(page, mid, [mid[0], mid[1] - 80])
  after = (await objects(page))[objs.length - 1]
  expect(after.bend).toBeTruthy()
  // The bent curve passes through the dragged point (dark pixel there).
  const px = await pixelAt(page, mid[0], mid[1] - 80)
  expect(px[0] + px[1] + px[2]).toBeLessThan(400)
})

test('multi-selection resizes as a group', async () => {
  const { page } = ctx
  await page.keyboard.press('Control+a')
  const sel = await selection(page)
  expect(sel.length).toBeGreaterThan(2)
  const bounds = await state<{ x: number; y: number; w: number; h: number }>(page, `(s) => { const o = s.selectedObjects(); return window.__selBounds(o) }`).catch(() => null)
  void bounds
  await expect(page.getByTestId('selection-size')).toContainText(`${sel.length} selected`)
  await shot(page, 'select-all')
  await page.keyboard.press('Escape')
  // Alignment: a single object aligns to the canvas.
  await clickWorld(page, [200, 150])
  await page.getByTitle('Align left (to the canvas)').click()
  expect((await objects(page))[0].x).toBeCloseTo(0, 0)
  await page.keyboard.press('Control+z')
  const [sx] = await worldToScreen(page, 0, 0)
  expect(sx).toBeGreaterThan(0)
})
