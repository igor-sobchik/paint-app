// Starting without a tab, and closing several tabs at once (Close others / to the right / all):
// tabs without changes close at once, the unsaved ones get one question together.

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeApp, dragWorld, expectNoErrors, launchApp, pickTool, state, type AppCtx } from './helpers'

let ctx: AppCtx
const dir = mkdtempSync(join(tmpdir(), 'paintapp-tabs-'))
test.describe.configure({ mode: 'serial' })

test.afterAll(async () => {
  await closeApp(ctx)
})

const titles = (page: Page) => state<string[]>(page, '(s) => s.tabs.map((t) => t.title)')

/** A new 640×480 tab; `dirty` draws a stroke on it. */
async function newTab(page: Page, dirty: boolean): Promise<string> {
  await page.keyboard.press('Control+n')
  await page.getByTestId('new-width').fill('640')
  await page.getByTestId('new-height').fill('480')
  await page.getByTestId('new-ok').click()
  if (dirty) {
    await pickTool(page, 'pen')
    await dragWorld(page, [50, 50], [300, 300])
  }
  return state<string>(page, '(s) => s.activeTab().title')
}

async function tabMenu(page: Page, title: string, item: string): Promise<void> {
  await page.getByTestId('tab').filter({ hasText: title }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: item, exact: true }).click()
}

/** Save dialogs answer with these paths in turn; `null` cancels that one. */
async function stubSaves(app: ElectronApplication, paths: (string | null)[]): Promise<void> {
  await app.evaluate(({ dialog }, list) => {
    const queue = [...list]
    dialog.showSaveDialog = (async () => {
      const p = queue.shift()
      return p ? { canceled: false, filePath: p } : { canceled: true, filePath: undefined }
    }) as typeof dialog.showSaveDialog
  }, paths)
}

const menuItem = (app: ElectronApplication, id: string) =>
  app.evaluate(({ Menu }, i) => {
    const it = Menu.getApplicationMenu()?.getMenuItemById(i)
    return it ? { enabled: it.enabled } : null
  }, id)

test('the first start opens no tab: the "No image open" screen, and it comes back after closing the last tab', async () => {
  ctx = await launchApp({ empty: true })
  const { page, app } = ctx
  await expect(page.getByTestId('empty-state')).toBeVisible()
  await expect(page.getByTestId('tab')).toHaveCount(0)
  await expect.poll(() => menuItem(app, 'closeAll')).toEqual({ enabled: false })
  await page.getByTestId('empty-state').getByRole('button', { name: 'New…' }).click()
  await page.getByTestId('new-ok').click()
  await expect(page.getByTestId('tab')).toHaveCount(1)
  await expect(page.getByTestId('empty-state')).toBeHidden()
  await expect.poll(() => menuItem(app, 'closeAll')).toEqual({ enabled: true })
  await page.keyboard.press('Control+w')
  await expect(page.getByTestId('tab')).toHaveCount(0)
  await expect(page.getByTestId('empty-state')).toBeVisible()

  // A restart after that stays empty too (the session has no tabs).
  const exited = new Promise<void>((res) => app.process().once('exit', () => res()))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.close())
  await exited
  ctx = await launchApp({ dataDir: ctx.dataDir, empty: true })
  await expect(ctx.page.getByTestId('empty-state')).toBeVisible()
  await expect(ctx.page.getByTestId('tab')).toHaveCount(0)
  await expectNoErrors(ctx)
  await closeApp(ctx)
})

test('Close others: clean tabs go at once, one question lists every unsaved one; Cancel keeps them, Don\'t save closes them all', async () => {
  ctx = await launchApp()
  const { page } = ctx
  const keep = await state<string>(page, '(s) => s.activeTab().title')
  const b = await newTab(page, true)
  await newTab(page, false)
  const d = await newTab(page, true)
  await expect(page.getByTestId('tab')).toHaveCount(4)

  await tabMenu(page, keep, 'Close others')
  await expect(page.getByTestId('confirm-close-dialog')).toBeVisible()
  await expect(page.getByTestId('confirm-close-item')).toHaveText([b, d])
  await expect(page.getByTestId('save-and-close')).toHaveText('Save all')
  // The clean tab is already gone.
  expect(await titles(page)).toEqual([keep, b, d])
  await page.getByTestId('confirm-cancel').click()
  await expect(page.getByTestId('confirm-close-dialog')).toBeHidden()
  expect(await titles(page)).toEqual([keep, b, d])

  await tabMenu(page, keep, 'Close others')
  await page.getByTestId('dont-save').click()
  await expect(page.getByTestId('confirm-close-dialog')).toBeHidden()
  expect(await titles(page)).toEqual([keep])
  await expect(page.getByRole('menuitem')).toHaveCount(0)
})

test('Close all with Save all saves every unsaved image (a file name each) and leaves the empty screen', async () => {
  const { page, app } = ctx
  const a = await newTab(page, true)
  const b = await newTab(page, true)
  const files = [join(dir, 'one.png'), join(dir, 'two.png')]
  await stubSaves(app, files)
  await tabMenu(page, b, 'Close all')
  await expect(page.getByTestId('confirm-close-item')).toHaveText([a, b])
  await page.getByTestId('save-and-close').click()
  await expect(page.getByTestId('tab')).toHaveCount(0)
  await expect(page.getByTestId('confirm-close-dialog')).toBeHidden()
  await expect(page.getByTestId('empty-state')).toBeVisible()
  expect(files.every((f) => existsSync(f))).toBe(true)
})

test('Save all stops where a file dialog is cancelled: the saved ones close, the question stays for the rest', async () => {
  const { page, app } = ctx
  const a = await newTab(page, true)
  const b = await newTab(page, true)
  const c = await newTab(page, true)
  await stubSaves(app, [join(dir, 'three.png'), null])
  // Close all from the File menu this time (the native menu sends the command).
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('closeAll')!.click())
  await expect(page.getByTestId('confirm-close-item')).toHaveText([a, b, c])
  await page.getByTestId('save-and-close').click()
  await expect(page.getByTestId('confirm-close-item')).toHaveText([b, c])
  expect(await titles(page)).toEqual([b, c])
  expect(existsSync(join(dir, 'three.png'))).toBe(true)
  await expect(page.getByTestId('save-and-close')).toBeEnabled()
  await page.getByTestId('dont-save').click()
  await expect(page.getByTestId('tab')).toHaveCount(0)
})

test('Close tabs to the right, and Ctrl+Alt+W closes all; a single unsaved tab gets the one-image question', async () => {
  const { page } = ctx
  const a = await newTab(page, false)
  const b = await newTab(page, false)
  await newTab(page, false)
  const d = await newTab(page, true)
  await tabMenu(page, b, 'Close tabs to the right')
  await expect(page.getByTestId('confirm-close-dialog')).toContainText(`Save the changes to ${d}?`)
  await expect(page.getByTestId('confirm-close-list')).toHaveCount(0)
  await expect(page.getByTestId('save-and-close')).toHaveText('Save')
  await page.getByTestId('dont-save').click()
  expect(await titles(page)).toEqual([a, b])
  // Nothing to the right of the last tab.
  await page.getByTestId('tab').filter({ hasText: b }).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Close tabs to the right' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await page.getByTestId('tab').filter({ hasText: b }).click()
  await page.keyboard.press('Control+Alt+w')
  await expect(page.getByTestId('tab')).toHaveCount(0)
  await expect(page.getByTestId('confirm-close-dialog')).toBeHidden()
  await expectNoErrors(ctx)
})
