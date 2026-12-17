// Command palette: "Save to temp folder and copy path" writes the active tab as a PNG to
// %TEMP%\PaintApp and puts the full path on the clipboard; "…and show in Explorer" writes it and
// shows it selected in Explorer. The tab keeps its unsaved state.

import { expect, test } from '@playwright/test'
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { closeApp, dragWorld, launchApp, pickTool, state, type AppCtx } from './helpers'

let ctx: AppCtx
const temp = mkdtempSync(join(tmpdir(), 'paintapp-temp-test-'))
const tempDir = join(temp, 'PaintApp')

test.describe.configure({ mode: 'serial' })
test.beforeAll(async () => {
  ctx = await launchApp({ env: { TEMP: temp, TMP: temp } })
  // Record "show in folder" instead of opening Explorer.
  await ctx.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __shown: string[] }
    g.__shown = []
    shell.showItemInFolder = (p: string) => void g.__shown.push(p)
  })
  await pickTool(ctx.page, 'pen')
  await dragWorld(ctx.page, [40, 40], [300, 200])
})
test.afterAll(async () => {
  await closeApp(ctx)
})

async function runFromPalette(query: string, id: string): Promise<void> {
  const { page } = ctx
  await page.keyboard.press('Control+Shift+p')
  await page.getByTestId('palette-input').fill(query)
  await expect(page.getByTestId('palette-item').first()).toHaveAttribute('data-id', id)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('palette')).toBeHidden()
}

const isPng = (file: string) => readFileSync(file).subarray(1, 4).toString() === 'PNG'

test('save to temp folder and copy path', async () => {
  await ctx.app.evaluate(({ clipboard }) => clipboard.writeText(''))
  await runFromPalette('temp copy path', 'saveTempCopyPath')
  await expect.poll(() => ctx.app.evaluate(({ clipboard }) => clipboard.readText())).not.toBe('')
  const path = await ctx.app.evaluate(({ clipboard }) => clipboard.readText())
  expect(dirname(path)).toBe(tempDir)
  expect(path).toMatch(/\.png$/)
  expect(existsSync(path) && isPng(path)).toBe(true)
  // Still unsaved: the temp copy is not the tab's file.
  expect(await state<string | null>(ctx.page, '(s) => s.activeTab().path')).toBeNull()
})

test('save to temp folder and show in Explorer', async () => {
  const before = readdirSync(tempDir).length
  await runFromPalette('temp explorer', 'saveTempReveal')
  await expect.poll(() => ctx.app.evaluate(() => (globalThis as unknown as { __shown: string[] }).__shown.length)).toBe(1)
  const shown = await ctx.app.evaluate(() => (globalThis as unknown as { __shown: string[] }).__shown[0])
  expect(dirname(shown)).toBe(tempDir)
  expect(existsSync(shown) && isPng(shown)).toBe(true)
  // Same second, same title: a new file next to the first, never overwriting it.
  expect(readdirSync(tempDir).length).toBe(before + 1)
})
