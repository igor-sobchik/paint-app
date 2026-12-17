// Drawing tools: pen (brushes), line, arrow, shapes, polygon, text. Each leaves an editable object
// behind and paints the right pixels.

import { expect, test } from '@playwright/test'
import { clickWorld, closeApp, dragWorld, expectNoErrors, launchApp, objects, pickTool, pixelAt, selection, shot, state, type AppCtx, worldToScreen } from './helpers'

let ctx: AppCtx
test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  ctx = await launchApp()
})
test.afterAll(async () => {
  await closeApp(ctx)
})

const near = (c: number[], r: number, g: number, b: number, tol = 40) => Math.abs(c[0] - r) <= tol && Math.abs(c[1] - g) <= tol && Math.abs(c[2] - b) <= tol

test('pen draws a stroke object with the chosen colour and width', async () => {
  const { page } = ctx
  await pickTool(page, 'pen')
  // Red from the palette, width 12.
  await page.getByTestId('swatches').locator('button[title^="#ed1c24"]').click()
  await page.getByTestId('stroke-width').locator('input[type=number]').fill('12')
  await dragWorld(page, [100, 100], [400, 160], { steps: 25 })
  const objs = await objects(page)
  expect(objs).toHaveLength(1)
  expect(objs[0].type).toBe('stroke')
  expect(objs[0].stroke).toBe('#ed1c24')
  expect(objs[0].strokeWidth).toBe(12)
  expect(objs[0].points as number).toBeGreaterThanOrEqual(2)
  // Pixel on the path is red, off the path is white.
  expect(near(await pixelAt(page, 250, 130), 237, 28, 36)).toBe(true)
  expect(near(await pixelAt(page, 250, 300), 255, 255, 255)).toBe(true)
  await expect(page.getByTestId('canvas-size')).toHaveText('1280 × 720 px')
})

test('shift constrains the pen to a straight line; each brush kind works', async () => {
  const { page } = ctx
  await dragWorld(page, [100, 300], [400, 420], { steps: 10, modifiers: ['Shift'] })
  let objs = await objects(page)
  expect(objs).toHaveLength(2)
  expect(objs[1].points).toBe(2)
  for (const brush of ['marker', 'calligraphy', 'spray']) {
    await page.getByTestId('brush').locator(`button[data-value=${brush}]`).click()
    await dragWorld(page, [100, 450 + 40 * ['marker', 'calligraphy', 'spray'].indexOf(brush)], [500, 470 + 40 * ['marker', 'calligraphy', 'spray'].indexOf(brush)], { steps: 15 })
  }
  objs = await objects(page)
  expect(objs.map((o) => o.brush)).toEqual(['pen', 'pen', 'marker', 'calligraphy', 'spray'])
  await page.getByTestId('brush').locator('button[data-value=pen]').click()
  await shot(page, 'draw-brushes')
})

test('line and arrow tools create line objects; shift snaps to 45°', async () => {
  const { page } = ctx
  await pickTool(page, 'line')
  await dragWorld(page, [600, 100], [900, 180])
  await pickTool(page, 'arrow')
  await dragWorld(page, [600, 250], [900, 330], { modifiers: ['Shift'] })
  const objs = await objects(page)
  const line = objs[objs.length - 2]
  const arrow = objs[objs.length - 1]
  expect(line.type).toBe('line')
  expect(line.headEnd).toBe('none')
  expect(arrow.type).toBe('line')
  expect(arrow.headEnd).toBe('arrow')
  // Snapped to 45°: dx == dy (300, 300) ... the closer multiple of 45° for (300, 80) is 0°.
  expect(Math.abs((arrow.y2 as number) - (arrow.y1 as number))).toBeLessThan(1)
  // Changing the end head with a selection applies to the object.
  await pickTool(page, 'select')
  await clickWorld(page, [750, 250])
  expect(await selection(page)).toEqual([arrow.id])
  await page.getByTestId('head-end').selectOption('triangle')
  const after = await objects(page)
  expect(after[after.length - 1].headEnd).toBe('triangle')
})

test('shape tool draws every kind; shift makes squares, alt draws from the centre', async () => {
  const { page } = ctx
  await pickTool(page, 'shape')
  await page.getByTestId('fill-mode').locator('button[data-value=both]').click()
  // Fill colour 2 = yellow (right-click a swatch).
  await page.getByTestId('swatches').locator('button[title^="#fff200"]').click({ button: 'right' })
  await dragWorld(page, [100, 100], [300, 200])
  let objs = await objects(page)
  const rect = objs[objs.length - 1]
  expect(rect.type).toBe('shape')
  expect(rect.kind).toBe('rect')
  expect(rect.w).toBeCloseTo(200, 0)
  expect(rect.h).toBeCloseTo(100, 0)
  expect(rect.fill).toBe('#fff200')
  expect(near(await pixelAt(page, 200, 150), 255, 242, 0)).toBe(true)

  await dragWorld(page, [400, 100], [500, 300], { modifiers: ['Shift'] })
  objs = await objects(page)
  const sq = objs[objs.length - 1]
  expect(sq.w).toBeCloseTo(sq.h as number, 0)

  await dragWorld(page, [700, 200], [760, 240], { modifiers: ['Alt'] })
  objs = await objects(page)
  const centred = objs[objs.length - 1]
  expect((centred.x as number) + (centred.w as number) / 2).toBeCloseTo(700, 0)
  expect((centred.y as number) + (centred.h as number) / 2).toBeCloseTo(200, 0)

  // Every shape kind can be chosen and drawn.
  const kinds = ['roundRect', 'ellipse', 'triangle', 'rightTriangle', 'diamond', 'pentagon', 'hexagon', 'star4', 'star5', 'star6', 'arrowRight', 'arrowLeft', 'arrowUp', 'arrowDown', 'heart', 'lightning', 'cross', 'calloutRect', 'calloutRound']
  let i = 0
  for (const kind of kinds) {
    await page.getByTestId('shape-kind').click()
    await page.getByTestId(`shape-${kind}`).click()
    const x = 60 + (i % 10) * 115
    const y = 400 + Math.floor(i / 10) * 130
    await dragWorld(page, [x, y], [x + 90, y + 90])
    i++
  }
  objs = await objects(page)
  expect(objs.slice(-kinds.length).map((o) => o.kind)).toEqual(kinds)
  await shot(page, 'draw-shapes')
  await expectNoErrors(ctx)
})

test('polygon tool: clicks add points, Enter finishes, Esc cancels', async () => {
  const { page } = ctx
  const before = (await objects(page)).length
  await pickTool(page, 'polygon')
  await page.getByTestId('fill-mode').locator('button[data-value=outline]').click()
  await clickWorld(page, [900, 420])
  await clickWorld(page, [1000, 420])
  await clickWorld(page, [1000, 520])
  await page.keyboard.press('Enter')
  let objs = await objects(page)
  expect(objs).toHaveLength(before + 1)
  const poly = objs[objs.length - 1]
  expect(poly.type).toBe('stroke')
  expect(poly.smooth).toBe(false)
  expect(poly.points).toBe(3)
  expect(poly.closed).toBe(false)
  // Clicking the first point closes it.
  await clickWorld(page, [900, 560])
  await clickWorld(page, [1000, 560])
  await clickWorld(page, [1000, 660])
  await clickWorld(page, [900, 560])
  objs = await objects(page)
  expect(objs).toHaveLength(before + 2)
  expect(objs[objs.length - 1].closed).toBe(true)
  // Escape cancels.
  await clickWorld(page, [1100, 560])
  await clickWorld(page, [1200, 560])
  await page.keyboard.press('Escape')
  expect((await objects(page)).length).toBe(before + 2)
})

test('text tool: click, type, commit; double-click edits; empty text is dropped', async () => {
  const { page } = ctx
  const before = (await objects(page)).length
  await pickTool(page, 'text')
  await page.getByTestId('font-size').fill('36')
  await clickWorld(page, [650, 60])
  const editor = page.getByTestId('text-editor')
  await expect(editor).toBeVisible()
  await editor.pressSequentially('Hello Paint')
  await page.keyboard.press('Control+Enter')
  await expect(editor).toBeHidden()
  let objs = await objects(page)
  expect(objs).toHaveLength(before + 1)
  const t = objs[objs.length - 1]
  expect(t.type).toBe('text')
  expect(t.text).toBe('Hello Paint')
  expect(t.fontSize).toBe(36)
  expect(t.w as number).toBeGreaterThan(100)
  // Double-click to edit with the select tool, append text.
  await pickTool(page, 'select')
  const [sx, sy] = await worldToScreen(page, (t.x as number) + 20, (t.y as number) + 15)
  const box = (await page.getByTestId('canvas').boundingBox())!
  await page.mouse.dblclick(box.x + sx, box.y + sy)
  await expect(editor).toBeVisible()
  await page.keyboard.press('End')
  await page.keyboard.type('!')
  await page.keyboard.press('Control+Enter')
  objs = await objects(page)
  expect(objs[objs.length - 1].text).toBe('Hello Paint!')
  // Undo restores the previous text (one step per edit).
  await page.keyboard.press('Control+z')
  objs = await objects(page)
  expect(objs[objs.length - 1].text).toBe('Hello Paint')
  await page.keyboard.press('Control+y')
  // An empty new text leaves nothing behind and no history step.
  const past = await state<number>(page, '(s) => s.activeTab().past.length')
  await pickTool(page, 'text')
  await clickWorld(page, [650, 150])
  await expect(editor).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(editor).toBeHidden()
  expect((await objects(page)).length).toBe(before + 1)
  expect(await state<number>(page, '(s) => s.activeTab().past.length')).toBe(past)
  await shot(page, 'draw-text')
  await expectNoErrors(ctx)
})

test('undo and redo walk the history; the History panel can jump', async () => {
  const { page } = ctx
  const n = (await objects(page)).length
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  expect((await objects(page)).length).toBeLessThan(n)
  await page.keyboard.press('Control+y')
  await page.keyboard.press('Control+Shift+z')
  expect((await objects(page)).length).toBe(n)
  await page.getByTestId('sidebar-history').click()
  const rows = page.getByTestId('history-row')
  const count = await rows.count()
  expect(count).toBeGreaterThan(5)
  await rows.nth(1).click()
  expect((await objects(page)).length).toBeLessThanOrEqual(1)
  await rows.nth(count - 1).click()
  expect((await objects(page)).length).toBe(n)
  await page.getByTestId('sidebar-properties').click()
})
