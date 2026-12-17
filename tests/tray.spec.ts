// Startup with Windows and the system tray. The startup entry goes to a scratch file
// (PA_LOGIN_FILE), never to the real HKCU Run key.

import { expect, test, type ElectronApplication } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeApp, dragWorld, launchApp, pickTool, type AppCtx } from './helpers'

const scratch = mkdtempSync(join(tmpdir(), 'paintapp-tray-'))
const loginFile = join(scratch, 'login.json')

const mainVisible = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.isVisible()))
const trayExists = (app: ElectronApplication) => app.evaluate(() => {
  const t = (globalThis as { __paintTray?: { isDestroyed(): boolean } | null }).__paintTray
  return !!t && !t.isDestroyed()
})
const clickTray = (app: ElectronApplication, label: string) =>
  app.evaluate((_e, l) => {
    const menu = (globalThis as { __paintTrayMenu?: { items: { label: string; click: () => void }[] } }).__paintTrayMenu
    const item = menu?.items.find((i) => i.label === l)
    if (!item) throw new Error(`no tray item ${l}`)
    item.click()
  }, label)
const trayChecked = (app: ElectronApplication, label: string) =>
  app.evaluate((_e, l) => (globalThis as { __paintTrayMenu?: { items: { label: string; checked: boolean }[] } }).__paintTrayMenu?.items.find((i) => i.label === l)?.checked, label)
const readLogin = () => (existsSync(loginFile) ? (JSON.parse(readFileSync(loginFile, 'utf8')) as { openAtLogin: boolean; args: string[] }) : null)

test.describe.configure({ mode: 'serial' })

let ctx: AppCtx

test.afterAll(async () => {
  await closeApp(ctx)
})

test('settings: start with Windows (hidden) writes the startup entry; no tray icon by default', async () => {
  ctx = await launchApp({ env: { PA_LOGIN_FILE: loginFile } })
  const { page, app } = ctx
  expect(await trayExists(app)).toBe(false)
  await page.keyboard.press('Control+,')
  await expect(page.getByTestId('settings-dialog')).toBeVisible()
  await expect(page.getByTestId('startup-login')).not.toBeChecked()
  await expect(page.getByTestId('startup-hidden')).toBeDisabled()
  await page.getByTestId('startup-login').check()
  await expect(page.getByTestId('startup-hidden')).toBeEnabled()
  await expect(page.getByTestId('startup-hidden')).toBeChecked() // hidden by default
  let login = readLogin()!
  expect(login.openAtLogin).toBe(true)
  expect(login.args).toContain('--hidden')
  // The entry starts this project (a dev checkout: electron.exe + the app folder).
  expect(login.args[0].toLowerCase()).toContain('paintapp')
  await page.getByTestId('startup-hidden').uncheck()
  login = readLogin()!
  expect(login.openAtLogin).toBe(true)
  expect(login.args).not.toContain('--hidden')
  await page.getByTestId('startup-login').uncheck()
  expect(readLogin()!.openAtLogin).toBe(false)
  await expect(page.getByTestId('startup-hidden')).toBeDisabled()
})

test('close to tray: closing hides the window, the tray opens it again, its menu follows the settings', async () => {
  const { page, app } = ctx
  await page.getByTestId('startup-tray').check()
  await expect.poll(() => trayExists(app)).toBe(true)
  expect(await trayChecked(app, 'Keep running in the tray when closed')).toBe(true)
  expect(await trayChecked(app, 'Start with Windows')).toBe(false)
  await page.keyboard.press('Escape')
  // Unsaved work, then close the window: it hides, nothing is asked, the work stays.
  await pickTool(page, 'pen')
  await dragWorld(page, [100, 100], [400, 300])
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.close())
  await expect.poll(() => mainVisible(app)).toBe(false)
  expect(app.process().exitCode).toBeNull()
  // Tray: open.
  await clickTray(app, 'Open PaintApp')
  await expect.poll(() => mainVisible(app)).toBe(true)
  await expect(page.getByTestId('tab-dirty')).toBeVisible()
  await expect(page.getByTestId('confirm-close-dialog')).toBeHidden()
  // Tray: toggle "Start with Windows" from the menu.
  await clickTray(app, 'Start with Windows')
  expect(readLogin()!.openAtLogin).toBe(true)
  await expect.poll(() => trayChecked(app, 'Start with Windows')).toBe(true)
  await clickTray(app, 'Start with Windows')
  expect(readLogin()!.openAtLogin).toBe(false)
})

test('quit from the tray asks nothing: the unsaved image is kept in the session and comes back', async () => {
  const { page, app } = ctx
  const dataDir = ctx.dataDir
  const objectsBefore = await page.evaluate(() => (window as unknown as { __editor: { getState: () => { activeTab: () => { doc: { objects: unknown[] } } } } }).__editor.getState().activeTab().doc.objects.length)
  expect(objectsBefore).toBeGreaterThan(0) // the stroke drawn above, never saved
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.close())
  await expect.poll(() => mainVisible(app)).toBe(false)
  const exited = new Promise<void>((res) => app.process().once('exit', () => res()))
  await clickTray(app, 'Quit PaintApp')
  // No question: PaintApp saves the session and quits.
  await exited
  ctx = await launchApp({ dataDir, env: { PA_LOGIN_FILE: loginFile } })
  await expect(ctx.page.getByTestId('tab-dirty')).toBeVisible()
  const objectsAfter = await ctx.page.evaluate(() => (window as unknown as { __editor: { getState: () => { activeTab: () => { doc: { objects: unknown[] } } } } }).__editor.getState().activeTab().doc.objects.length)
  expect(objectsAfter).toBe(objectsBefore)
  await closeApp(ctx)
})

test('a --hidden start (the startup entry) stays in the tray until opened', async () => {
  ctx = await launchApp({ args: ['--hidden'], env: { PA_LOGIN_FILE: loginFile } })
  const { page, app } = ctx
  await page.waitForTimeout(800)
  expect(await mainVisible(app)).toBe(false)
  expect(await trayExists(app)).toBe(true)
  await clickTray(app, 'Open PaintApp')
  await expect.poll(() => mainVisible(app)).toBe(true)
  await expect(page.getByTestId('canvas-size')).toHaveText('1280 × 720 px')
  // Close to tray is off here: with the window open again the tray icon goes away, and closing
  // a clean window quits.
  await expect.poll(() => trayExists(app)).toBe(false)
  const exited = new Promise<void>((res) => app.process().once('exit', () => res()))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.close())
  await exited
})

test('without the tray options, closing a clean window quits as before', async () => {
  ctx = await launchApp({ env: { PA_LOGIN_FILE: loginFile } })
  const { app } = ctx
  expect(await trayExists(app)).toBe(false)
  const exited = new Promise<void>((res) => app.process().once('exit', () => res()))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.close())
  await exited
})

// The real thing: the Windows Run key, under a throwaway value name that is removed afterwards.
test.describe('real Windows startup entry', () => {
  test.skip(process.platform !== 'win32', 'Windows only')
  const NAME = 'PaintAppE2E'
  const RUN = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
  const query = () => {
    try {
      return execFileSync('reg', ['query', RUN, '/v', NAME], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    } catch {
      return ''
    }
  }
  const remove = () => {
    try {
      if (query()) execFileSync('reg', ['delete', RUN, '/v', NAME, '/f'], { stdio: 'ignore' })
    } catch {
      /* already gone */
    }
  }
  test.beforeAll(remove)
  test.afterAll(() => {
    remove()
    expect(query()).toBe('')
  })

  test('the checkboxes write, change and remove the Run value, and read it back', async () => {
    ctx = await launchApp({ env: { PA_LOGIN_NAME: NAME } })
    const { page } = ctx
    await page.keyboard.press('Control+,')
    const login = page.getByTestId('startup-login')
    const hidden = page.getByTestId('startup-hidden')
    await expect(login).not.toBeChecked()
    await login.check()
    await expect(login).toBeChecked()
    await expect.poll(query).toContain('--hidden')
    expect(query()).toContain('electron.exe')
    expect(query()).toContain('PaintApp"')
    // Read back after reopening the dialog (the state comes from the registry, not memory).
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+,')
    await expect(login).toBeChecked()
    await expect(hidden).toBeChecked()
    await hidden.uncheck()
    await expect.poll(query).not.toContain('--hidden')
    expect(query()).toContain(NAME)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+,')
    await expect(login).toBeChecked()
    await expect(hidden).not.toBeChecked()
    await login.uncheck()
    await expect.poll(query).toBe('')
    await expect(login).not.toBeChecked()
    await expect(page.getByTestId('startup-error')).toBeHidden()
    await closeApp(ctx)
  })
})
