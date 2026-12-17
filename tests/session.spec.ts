// Hot exit: closing PaintApp never asks; every open tab (objects, images, undo history, view,
// active tab, unsaved state, file path) is kept in the session folder and restored on the next
// start. The session is also written a moment after each change (crash / forced reboot safety).

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeApp, dragWorld, launchApp, objects, pickTool, pixelAt, state, type AppCtx } from './helpers'

let ctx: AppCtx
let dataDir: string
const files = mkdtempSync(join(tmpdir(), 'paintapp-session-files-'))
test.describe.configure({ mode: 'serial' })

test.afterAll(async () => {
  await closeApp(ctx)
})

const sessionDir = () => join(dataDir, 'electron', 'session')
type Snapshot = { title: string; dirty: boolean; size: string; objects: string; past: number; future: number; zoom: number; path: string | null }

function snapshot(page: Page): Promise<{ active: number; tabs: Snapshot[] }> {
  return state(
    page,
    `(s) => ({ active: s.tabs.findIndex((t) => t.id === s.activeId), tabs: s.tabs.map((t) => ({ title: t.title, dirty: t.doc !== t.savedDoc, size: t.doc.width + 'x' + t.doc.height, objects: JSON.stringify(t.doc.objects), past: t.past.length, future: t.future.length, zoom: Math.round(t.view.zoom * 1000), path: t.path })) })`
  )
}

/** Closes the main window the normal way (×) and waits for PaintApp to exit; fails on any dialog. */
async function closeNormally(app: ElectronApplication, page: Page): Promise<void> {
  const exited = new Promise<void>((res) => app.process().once('exit', () => res()))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.close())
  // A question would show here; the page closing (no question) just means: wait for the exit.
  const dialog = page.getByTestId('confirm-close-dialog').waitFor({ timeout: 25_000 }).then(
    () => 'dialog',
    () => exited.then(() => 'exited')
  )
  const outcome = await Promise.race([exited.then(() => 'exited'), dialog])
  if (outcome !== 'exited') console.log('errors while closing:', JSON.stringify(ctx.errors))
  expect(outcome).toBe('exited')
}

test('closing with unsaved tabs asks nothing; all tabs come back as they were', async () => {
  test.setTimeout(120_000)
  ctx = await launchApp()
  dataDir = ctx.dataDir
  const { page, app } = ctx
  // Tab 1: a filled shape, a stroke, a cut (image pieces = bitmap assets), history to undo.
  await pickTool(page, 'shape')
  await page.getByTestId('fill-mode').locator('button[data-value=both]').click()
  await page.getByTestId('swatches').locator('button[title^="#00a2e8"]').click({ button: 'right' })
  await dragWorld(page, [100, 100], [500, 300])
  await pickTool(page, 'pen')
  await dragWorld(page, [600, 400], [900, 500])
  await pickTool(page, 'rectSelect')
  await dragWorld(page, [300, 50], [600, 350])
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+z') // the cut undone: a redo step remains
  // Tab 2: transparent 640×480 with a red line, zoomed in, the active one.
  await page.keyboard.press('Control+n')
  await page.getByTestId('new-width').fill('640')
  await page.getByTestId('new-height').fill('480')
  await page.getByTestId('new-bg').selectOption('transparent')
  await page.getByTestId('new-ok').click()
  await page.getByTestId('swatches').locator('button[title^="#ed1c24"]').click()
  await pickTool(page, 'line')
  await dragWorld(page, [50, 50], [500, 400])
  await page.keyboard.press('Control+=')
  const before = await snapshot(page)
  expect(before.tabs).toHaveLength(2)
  expect(before.active).toBe(1)
  expect(before.tabs[0].future).toBe(1)
  expect(before.tabs.every((t) => t.dirty)).toBe(true)

  await closeNormally(app, page)
  expect(existsSync(join(sessionDir(), 'session.json'))).toBe(true)

  ctx = await launchApp({ dataDir })
  const after = await snapshot(ctx.page)
  expect(after).toEqual(before)
  await expect(ctx.page.getByTestId('tab')).toHaveCount(2)
  await expect(ctx.page.getByTestId('tab-dirty')).toHaveCount(2)
  // Pixels: the red line on the transparent tab.
  expect(await pixelAt(ctx.page, 275, 225)).toEqual([237, 28, 36, 255])
  expect((await pixelAt(ctx.page, 600, 30))[3]).toBe(0)
  // History works: redo the cut in tab 1 (image pieces come from the session's PNG files).
  await ctx.page.getByTestId('tab').first().click()
  await ctx.page.keyboard.press('Control+y')
  const objs = await objects(ctx.page)
  expect(objs.filter((o) => o.type === 'image').length).toBe(2)
  expect(await pixelAt(ctx.page, 400, 200)).toEqual([0, 162, 232, 255])
  await ctx.page.keyboard.press('Control+z')
  await ctx.page.keyboard.press('Control+z')
  expect((await objects(ctx.page)).length).toBe(1)
  // New tabs keep counting after the restored ones.
  await ctx.page.keyboard.press('Control+n')
  await ctx.page.getByTestId('new-ok').click()
  await expect(ctx.page.getByTestId('tab').last()).toContainText('Untitled 3')
})

test('a saved file stays a clean tab with its path; Ctrl+S writes it without a dialog', async () => {
  test.setTimeout(120_000)
  const { page, app } = ctx
  const file = join(files, 'kept.paint')
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof dialog.showSaveDialog
  }, file)
  await page.getByTestId('tab').first().click()
  await page.keyboard.press('Control+s')
  await expect(page.getByTestId('tab').first()).toContainText('kept.paint')
  await expect(page.getByTestId('tab').first().getByTestId('tab-dirty')).toHaveCount(0)
  // Close the third (empty) tab: it is not part of the next session.
  await page.getByTestId('tab').last().click()
  await page.keyboard.press('Control+w')
  await expect(page.getByTestId('tab')).toHaveCount(2)
  await closeNormally(app, page)

  ctx = await launchApp({ dataDir })
  const p = ctx.page
  await expect(p.getByTestId('tab')).toHaveCount(2)
  await expect(p.getByTestId('tab').first()).toContainText('kept.paint')
  await expect(p.getByTestId('tab').first().getByTestId('tab-dirty')).toHaveCount(0)
  const snap = await snapshot(p)
  expect(snap.tabs[0].path).toBe(file)
  // Ctrl+S on the restored tab goes straight to the file.
  await ctx.app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = (async () => {
      throw new Error('no dialog expected')
    }) as typeof dialog.showSaveDialog
  })
  await p.getByTestId('tab').first().click()
  await pickTool(p, 'pen')
  await dragWorld(p, [50, 600], [200, 650])
  await expect(p.getByTestId('tab').first().getByTestId('tab-dirty')).toHaveCount(1)
  await p.keyboard.press('Control+s')
  await expect(p.getByTestId('tab').first().getByTestId('tab-dirty')).toHaveCount(0)
  expect(JSON.parse(readFileSync(file, 'utf8')).doc.objects.length).toBe(2)
})

test('a crash loses nothing older than a moment: the autosave kept it', async () => {
  test.setTimeout(120_000)
  const { page } = ctx
  await page.getByTestId('tab').last().click()
  await pickTool(page, 'shape')
  await dragWorld(page, [100, 300], [250, 420])
  const before = await snapshot(page)
  // The autosave runs a moment after the change.
  await page.waitForTimeout(3000)
  // A hard stop: no close event, no final save.
  await closeApp(ctx)
  ctx = await launchApp({ dataDir })
  const after = await snapshot(ctx.page)
  expect(after.tabs.map((t) => t.objects)).toEqual(before.tabs.map((t) => t.objects))
  // Image files nothing refers to any more are removed: the cut pieces left every history when a
  // new edit dropped the redo steps that held them.
  const referenced = await state<number>(ctx.page, `(s) => new Set(s.tabs.flatMap((t) => [t.doc, ...t.past.map((p) => p.doc), ...t.future.map((f) => f.doc)]).flatMap((d) => d.objects).filter((o) => o.type === 'image').map((o) => o.assetId)).size`)
  expect(readdirSync(join(sessionDir(), 'assets')).length).toBe(referenced)
})
