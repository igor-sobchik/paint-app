// Recognize text (Ctrl+Shift+T): the picture's words become a selectable layer; drag selects words,
// Ctrl+C copies them, Ctrl+A / Copy all copy everything, Esc clears the selection and then closes;
// editing the picture closes the layer. Both engines: the Snipping Tool's (when installed) and
// Windows OCR. Windows only.

import { expect, test, type Page } from '@playwright/test'
import { clickWorld, closeApp, launchApp, pickTool, shot, type AppCtx } from './helpers'

let ctx: AppCtx
test.describe.configure({ mode: 'serial' })
test.skip(process.platform !== 'win32', 'Text recognition needs Windows')
test.afterAll(async () => {
  await closeApp(ctx)
})

const clipboardText = () => ctx.app.evaluate(({ clipboard }) => clipboard.readText())
const setEngine = (engine: string) => ctx.app.evaluate((_e, v) => (process.env.PA_OCR_ENGINE = v), engine)

async function addText(page: Page, at: [number, number], text: string): Promise<void> {
  await pickTool(page, 'text')
  await page.getByTestId('font-size').fill('32')
  await clickWorld(page, at)
  await page.getByTestId('text-editor').pressSequentially(text)
  await page.keyboard.press('Control+Enter')
  await expect(page.getByTestId('text-editor')).toBeHidden()
}

test('Snipping Tool engine (auto): recognize, select words by dragging, copy', async () => {
  ctx = await launchApp()
  const { page } = ctx
  await addText(page, [60, 60], 'Invoice 4711 total 1299.50 EUR')
  await addText(page, [60, 140], 'Привет мир, hello world')
  await page.keyboard.press('Control+Shift+T')
  await expect(page.getByTestId('text-layer')).toBeVisible()
  // The first request starts the helper and loads the engine.
  await expect(page.getByTestId('text-panel-title')).toContainText('words', { timeout: 60_000 })
  await shot(page, 'ocr-layer')
  await expect(page.getByTestId('text-panel-title')).toContainText('2 lines')
  const engine = await page.locator('.text-panel-engine').textContent()
  console.log('engine:', engine)

  // Copy all (no selection): both lines, as written.
  await page.getByTestId('text-copy').click()
  const all = await clipboardText()
  expect(all).toContain('Invoice 4711 total 1299.50 EUR')
  if (engine?.includes('Snipping')) expect(all).toContain('Привет мир, hello world')

  // Drag from the 2nd word to the 3rd: "4711 total".
  const w1 = (await page.locator('[data-word="1"]').boundingBox())!
  const w2 = (await page.locator('[data-word="2"]').boundingBox())!
  await page.mouse.move(w1.x + 2, w1.y + w1.height / 2)
  await page.mouse.down()
  await page.mouse.move(w2.x + w2.width / 2, w2.y + w2.height / 2, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('.text-layer-word.selected')).toHaveCount(2)
  await page.keyboard.press('Control+C')
  await expect.poll(clipboardText).toBe('4711 total')

  // Double-click a word: its whole line.
  await page.mouse.dblclick(w2.x + w2.width / 2, w2.y + w2.height / 2)
  await expect(page.locator('.text-layer-word.selected')).toHaveCount(5)

  // Ctrl+A: everything; the text panel shows all of it.
  await page.keyboard.press('Control+A')
  await expect(page.locator('.text-layer-word.selected')).toHaveCount(await page.locator('.text-layer-word').count())
  await page.getByTestId('text-show').click()
  await expect(page.getByTestId('text-panel-text')).toHaveValue(/Invoice 4711/)

  // Esc: first the selection, then the layer.
  await page.getByTestId('canvas-host').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Control+A')
  await page.keyboard.press('Escape')
  await expect(page.locator('.text-layer-word.selected')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('text-layer')).toBeHidden()
  expect(ctx.errors).toEqual([])
})

test('the toolbar button toggles; an edit of the picture closes the layer', async () => {
  const { page } = ctx
  await page.getByTestId('recognize-text').click()
  await expect(page.getByTestId('text-panel-title')).toContainText('lines', { timeout: 30_000 })
  await page.getByTestId('recognize-text').click()
  await expect(page.getByTestId('text-layer')).toBeHidden()
  await page.keyboard.press('Control+Shift+T')
  await expect(page.getByTestId('text-panel-title')).toContainText('lines', { timeout: 30_000 })
  await page.evaluate(() => (window as unknown as { __editor: { getState: () => { undo: () => void } } }).__editor.getState().undo())
  await expect(page.getByTestId('text-layer')).toBeHidden()
})

test('Windows OCR engine', async () => {
  const { page } = ctx
  await page.evaluate(() => (window as unknown as { __editor: { getState: () => { redo: () => void } } }).__editor.getState().redo())
  await setEngine('windows')
  await page.keyboard.press('Control+Shift+T')
  await expect(page.getByTestId('text-panel-title')).toContainText('lines', { timeout: 30_000 })
  await expect(page.locator('.text-panel-engine')).toHaveText('Windows OCR')
  await page.keyboard.press('Control+C')
  await expect.poll(clipboardText).toContain('Invoice 4711 total')
  await page.keyboard.press('Escape')
  await setEngine('')
  expect(ctx.errors).toEqual([])
})
