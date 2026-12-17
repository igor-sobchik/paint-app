import { expect, test } from '@playwright/test'
import { closeApp, expectNoErrors, launchApp, shot, type AppCtx } from './helpers'

let ctx: AppCtx
test.beforeAll(async () => {
  ctx = await launchApp()
})
test.afterAll(async () => {
  await closeApp(ctx)
})

test('starts with an untitled canvas and the main UI', async () => {
  const { page } = ctx
  await expect(page.getByTestId('tool-strip')).toBeVisible()
  await expect(page.getByTestId('options-bar')).toBeVisible()
  await expect(page.getByTestId('sidebar')).toBeVisible()
  await expect(page.getByTestId('canvas-size')).toHaveText('1280 × 720 px')
  await shot(page, 'smoke-start')
  await expectNoErrors(ctx)
})
