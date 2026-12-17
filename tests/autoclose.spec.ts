// Old tabs close by themselves (Settings › Tabs, a week by default): tabs not changed for the set
// number of days; unsaved pictures are kept as PNG files in the Closed tabs folder first; the tab
// on screen stays while the window is open; the dates survive a restart.

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { closeApp, dragWorld, launchApp, pickTool, state, type AppCtx } from './helpers'

let ctx: AppCtx
test.describe.configure({ mode: 'serial' })
test.afterAll(async () => {
  await closeApp(ctx)
})

const DAY = 24 * 60 * 60 * 1000
const archive = () => join(ctx.dataDir, 'electron', 'Closed tabs')
const titles = (page: Page) => state<string[]>(page, '(s) => s.tabs.map((t) => t.title)')
const closeOld = (page: Page) => page.evaluate(() => (window as unknown as { __closeOldTabs: () => Promise<number> }).__closeOldTabs())

/** Makes a tab look untouched for `days` days. */
const age = (page: Page, title: string, days: number) =>
  page.evaluate(
    ([t, ms]) => {
      const s = (window as unknown as { __editor: { getState: () => { tabs: { id: string; title: string }[]; updateTab: (id: string, p: unknown) => void } } }).__editor.getState()
      const tab = s.tabs.find((x) => x.title === t)!
      s.updateTab(tab.id, { changedAt: Date.now() - ms })
    },
    [title, days * DAY] as const
  )

async function newTab(page: Page, dirty: boolean): Promise<string> {
  await page.keyboard.press('Control+n')
  await page.getByTestId('new-width').fill('320')
  await page.getByTestId('new-height').fill('200')
  await page.getByTestId('new-ok').click()
  if (dirty) {
    await pickTool(page, 'pen')
    await dragWorld(page, [20, 20], [200, 150])
  }
  return state<string>(page, '(s) => s.activeTab().title')
}

const mainWindow = (app: ElectronApplication, action: 'hide' | 'show') =>
  app.evaluate(({ BrowserWindow }, a) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')![a](), action)

test('Settings › Tabs: on, 7 days by default; the change is kept', async () => {
  ctx = await launchApp({ empty: true })
  const { page } = ctx
  await page.keyboard.press('Control+,')
  await expect(page.getByTestId('autoclose-on')).toBeChecked()
  await expect(page.getByTestId('autoclose-days')).toHaveValue('7')
  await page.getByTestId('autoclose-days').fill('3')
  await expect.poll(() => state<number>(page, '(s) => s.ui.autoCloseDays')).toBe(3)
  // Out of range: not taken, the field shows the setting again when left.
  await page.getByTestId('autoclose-days').fill('0')
  await page.getByTestId('autoclose-days').blur()
  await expect(page.getByTestId('autoclose-days')).toHaveValue('3')
  await page.getByTestId('autoclose-on').uncheck()
  await expect(page.getByTestId('autoclose-days')).toBeDisabled()
  await page.getByTestId('autoclose-on').check()
  // "Closed tabs folder" opens the folder (Explorer stubbed).
  await ctx.app.evaluate(({ shell }) => {
    shell.openPath = (async (p: string) => {
      ;(globalThis as { __opened?: string }).__opened = p
      return ''
    }) as typeof shell.openPath
  })
  await page.getByTestId('autoclose-folder').click()
  await expect.poll(() => ctx.app.evaluate(() => (globalThis as { __opened?: string }).__opened)).toBe(archive())
  await page.keyboard.press('Escape')
  // Kept in the settings file.
  await expect
    .poll(() => {
      const f = join(ctx.dataDir, 'electron', 'settings.json')
      return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).autoCloseDays : null
    })
    .toBe(3)
})

test('old tabs close, unsaved ones kept as PNG first; recent ones and the tab on screen stay', async () => {
  const { page, app } = ctx
  const clean = await newTab(page, false)
  const dirty = await newTab(page, true)
  const recent = await newTab(page, true)
  const onScreen = await newTab(page, true)
  await age(page, clean, 4)
  await age(page, dirty, 4)
  await age(page, recent, 2)
  await age(page, onScreen, 10)
  expect(await closeOld(page)).toBe(2)
  expect(await titles(page)).toEqual([recent, onScreen])
  await expect(page.getByTestId('last-log')).toContainText('Closed 2 tabs not changed for 3 days; 1 unsaved kept in the Closed tabs folder')
  // The unsaved picture as a PNG named after its tab.
  const files = readdirSync(archive())
  expect(files).toHaveLength(1)
  expect(files[0]).toMatch(new RegExp(`^\\d{4}-\\d\\d-\\d\\d \\d\\d-\\d\\d-\\d\\d ${dirty}\\.png$`))
  const png = readFileSync(join(archive(), files[0]))
  expect([...png.subarray(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG')
  expect(png.readUInt32BE(16)).toBe(320)
  expect(png.readUInt32BE(20)).toBe(200)
  // With PaintApp in the tray the tab on screen is not on screen: it closes too.
  await mainWindow(app, 'hide')
  expect(await closeOld(page)).toBe(1)
  expect(await titles(page)).toEqual([recent])
  await mainWindow(app, 'show')
})

test('an edit restarts the count; switched off nothing closes', async () => {
  const { page } = ctx
  const t = await newTab(page, false)
  await age(page, t, 30)
  await pickTool(page, 'pen')
  await dragWorld(page, [30, 30], [120, 90])
  // The edit counts as a change: the tab is young again.
  const changedAt = await state<number>(page, `(s) => s.tabs.find((x) => x.title === ${JSON.stringify(t)}).changedAt`)
  expect(Date.now() - changedAt).toBeLessThan(60_000)
  const other = (await titles(page))[0]
  await page.getByTestId('tab').first().click()
  await age(page, t, 30)
  await page.evaluate(() => (window as unknown as { __editor: { getState: () => { setUi: (p: unknown) => void } } }).__editor.getState().setUi({ autoCloseTabs: false }))
  expect(await closeOld(page)).toBe(0)
  expect(await titles(page)).toContain(t)
  await page.evaluate(() => (window as unknown as { __editor: { getState: () => { setUi: (p: unknown) => void } } }).__editor.getState().setUi({ autoCloseTabs: true }))
  expect(await closeOld(page)).toBe(1)
  expect(await titles(page)).toEqual([other])
})

test('the dates are kept in the session: an old tab closes at the next start', async () => {
  const { page, app } = ctx
  const keep = (await titles(page))[0]
  const old = await newTab(page, true)
  await page.getByTestId('tab').first().click()
  await age(page, old, 5)
  // Close normally (the session is saved) and start again.
  const exited = new Promise<void>((res) => app.process().once('exit', () => res()))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.close())
  await exited
  ctx = await launchApp({ dataDir: ctx.dataDir, empty: true })
  await expect.poll(() => titles(ctx.page)).toEqual([keep])
  expect(readdirSync(archive()).some((f) => f.endsWith(` ${old}.png`))).toBe(true)
})
