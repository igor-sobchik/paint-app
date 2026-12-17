// The highlighter: a brush tool with its own defaults (wide, yellow marker), its own shortcut and
// its own options, kept apart from the other tools and restored after a restart.

import { expect, test } from '@playwright/test'
import { closeApp, dragWorld, expectNoErrors, launchApp, objects, pickTool, pixelAt, shot, state, type AppCtx } from './helpers'

let ctx: AppCtx
test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  ctx = await launchApp()
})
test.afterAll(async () => {
  await closeApp(ctx)
})

const near = (c: number[], r: number, g: number, b: number, tol = 40) => Math.abs(c[0] - r) <= tol && Math.abs(c[1] - g) <= tol && Math.abs(c[2] - b) <= tol

test('Y picks the highlighter; it draws a wide yellow marker stroke', async () => {
  const { page } = ctx
  await page.keyboard.press('y')
  await expect(page.getByTestId('tool-highlight')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('stroke-width').locator('input[type=number]')).toHaveValue('24')
  await expect(page.getByTestId('brush').locator('button[data-value=marker]')).toHaveAttribute('aria-pressed', 'true')
  await dragWorld(page, [100, 100], [500, 100], { steps: 20 })
  const objs = await objects(page)
  expect(objs).toHaveLength(1)
  expect(objs[0]).toMatchObject({ type: 'stroke', stroke: '#ffeb00', strokeWidth: 24, brush: 'marker' })
  expect(near(await pixelAt(page, 300, 108), 255, 235, 0)).toBe(true)
  await shot(page, 'highlight')
})

test('the highlighter and the brush keep their own colour and width', async () => {
  const { page } = ctx
  await pickTool(page, 'pen')
  expect(await state<string>(page, '(s) => s.options.stroke')).toBe('#1d2330')
  expect(await state<number>(page, '(s) => s.options.strokeWidth')).toBe(4)
  await page.getByTestId('swatches').locator('button[title^="#ed1c24"]').click()
  await page.getByTestId('stroke-width').locator('input[type=number]').fill('7')

  await pickTool(page, 'highlight')
  expect(await state<string>(page, '(s) => s.options.stroke')).toBe('#ffeb00')
  await page.getByTestId('swatches').locator('button[title^="#22b14c"]').click()
  await page.getByTestId('stroke-width').locator('input[type=number]').fill('40')

  // Other tools share the brush's slot.
  await pickTool(page, 'line')
  expect(await state<string>(page, '(s) => s.options.stroke')).toBe('#ed1c24')
  expect(await state<number>(page, '(s) => s.options.strokeWidth')).toBe(7)
  await pickTool(page, 'highlight')
  expect(await state<string>(page, '(s) => s.options.stroke')).toBe('#22b14c')
  expect(await state<number>(page, '(s) => s.options.strokeWidth')).toBe(40)
  await expectNoErrors(ctx)
})

test('both sets of options survive a restart', async () => {
  await ctx.page.waitForTimeout(700)
  await closeApp(ctx)
  ctx = await launchApp({ dataDir: ctx.dataDir })
  const { page } = ctx
  // The highlighter was the last tool: it comes back with its own options.
  await expect(page.getByTestId('tool-highlight')).toHaveAttribute('aria-pressed', 'true')
  expect(await state<string>(page, '(s) => s.options.stroke')).toBe('#22b14c')
  expect(await state<number>(page, '(s) => s.options.strokeWidth')).toBe(40)
  await pickTool(page, 'pen')
  expect(await state<string>(page, '(s) => s.options.stroke')).toBe('#ed1c24')
  expect(await state<number>(page, '(s) => s.options.strokeWidth')).toBe(7)
  await expectNoErrors(ctx)
})
