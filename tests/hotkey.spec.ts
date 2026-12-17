// The global screenshot hotkey: recorded in Settings, registered with Windows, fired from the
// background or the tray, capture into a new tab, cancel leaves PaintApp as it was.
// PA_REAL_INPUT=1 also presses the real keys through Windows (it moves focus on the desktop).

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { closeApp, launchApp, type AppCtx, visibleOverlayCount, waitOverlay, waitOverlaysGone } from './helpers'

const COMBO = 'Ctrl+Alt+Shift+F11'
let ctx: AppCtx
test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  ctx = await launchApp()
})
test.afterAll(async () => {
  await closeApp(ctx)
})

const isRegistered = (app: ElectronApplication, acc = COMBO) => app.evaluate(({ globalShortcut }, a) => globalShortcut.isRegistered(a), acc)
const mainVisible = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.getTitle().includes('PaintApp') && w.isVisible()))
const tabs = (page: Page) => page.getByTestId('tab').count()
const waitOverlays = (app: ElectronApplication) => waitOverlay(app)

test('Settings records a hotkey, Windows registers it, bad keys are explained, Esc cancels recording', async () => {
  const { page, app } = ctx
  await page.keyboard.press('Control+,')
  const value = page.getByTestId('hotkey-value')
  await expect(value).toHaveText('Off') // tests start with it off
  await page.getByTestId('hotkey-change').click()
  await expect(value).toContainText('Press the keys')
  // A plain letter would block typing everywhere: refused, still recording.
  await page.keyboard.press('a')
  await expect(page.getByTestId('hotkey-status')).toContainText('Add Ctrl')
  await expect(value).toContainText('Press the keys')
  await page.keyboard.press('Control+Alt+Shift+F11')
  await expect(value).toHaveText('Ctrl + Alt + Shift + F11')
  await expect(page.getByTestId('hotkey-status')).toContainText('Active everywhere')
  expect(await isRegistered(app)).toBe(true)
  const file = join(ctx.dataDir, 'electron', 'settings.json')
  await expect.poll(() => existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).screenshotHotkey).toBe(COMBO)
  // Recording again pauses the old hotkey; Esc cancels and it is back, the dialog stays open.
  await page.getByTestId('hotkey-change').click()
  await expect.poll(() => isRegistered(app)).toBe(false)
  await page.keyboard.press('Escape')
  await expect(value).toHaveText('Ctrl + Alt + Shift + F11')
  await expect(page.getByTestId('settings-dialog')).toBeVisible()
  expect(await isRegistered(app)).toBe(true)
  // The tray menu shows it (once there is a tray).
})

test('a combination another program holds is reported', async () => {
  const { page, app } = ctx
  // Hold Ctrl+Alt+Shift+F9 "elsewhere" (here: a second registration in the same app).
  const held = await app.evaluate(({ globalShortcut }) => globalShortcut.register('Ctrl+Alt+Shift+F9', () => undefined))
  expect(held).toBe(true)
  await page.getByTestId('hotkey-change').click()
  await page.keyboard.press('Control+Alt+Shift+F9')
  await expect(page.getByTestId('hotkey-status')).toContainText('Another program')
  await app.evaluate(({ globalShortcut }) => globalShortcut.unregister('Ctrl+Alt+Shift+F9'))
  // Back to the working one.
  await page.getByTestId('hotkey-change').click()
  await page.keyboard.press('Control+Alt+Shift+F11')
  await expect(page.getByTestId('hotkey-status')).toContainText('Active everywhere')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('settings-dialog')).toBeHidden()
})

type Notice = { title: string; body: string; tabId: string | null; via: string }
const notice = (app: ElectronApplication) => app.evaluate(() => {
  const n = (globalThis as { __paintNotice?: Notice }).__paintNotice
  return n ? { title: n.title, body: n.body, tabId: n.tabId, via: n.via } : null
})
const clickNotice = (app: ElectronApplication) => app.evaluate(() => (globalThis as { __paintNotice?: { click: () => void } }).__paintNotice!.click())
const activeTabId = (page: Page) => page.evaluate(() => (window as unknown as { __editor: { getState: () => { activeId: string } } }).__editor.getState().activeId)

test('from the tray: the hotkey captures into a new tab and the clipboard, PaintApp stays in the tray, a notification opens the tab', async () => {
  test.setTimeout(90_000)
  const { page, app } = ctx
  const before = await tabs(page)
  await app.evaluate(() => {
    delete (globalThis as { __paintNotice?: unknown }).__paintNotice
  })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.hide())
  await expect.poll(() => mainVisible(app)).toBe(false)
  await app.evaluate(() => (globalThis as { __paintHotkey?: () => void }).__paintHotkey?.())
  const overlay = await waitOverlays(app)
  // The window stays hidden while the region is chosen.
  expect(await mainVisible(app)).toBe(false)
  await overlay.mouse.move(120, 120)
  await overlay.mouse.down()
  await overlay.mouse.move(420, 320, { steps: 6 })
  await overlay.mouse.up()
  await expect.poll(() => tabs(page), { timeout: 20_000 }).toBe(before + 1)
  await expect(page.getByTestId('tab').last()).toContainText('Screenshot')
  await expect(page.getByTestId('last-log')).toContainText('copied to the clipboard')
  // A notification instead of the window: it names the size and the clipboard.
  await expect.poll(() => notice(app).then((n) => n?.title)).toBe('Screenshot taken')
  const n = (await notice(app))!
  expect(n.body).toMatch(/^\d+ × \d+ px, copied to the clipboard\. Click to open it in PaintApp\.$/)
  const shotTab = await activeTabId(page)
  expect(n.tabId).toBe(shotTab)
  // PaintApp sits in the tray: the tray icon shows it (no Start menu registration needed).
  expect(n.via).toBe('tray')
  await page.waitForTimeout(1000)
  expect(await mainVisible(app)).toBe(false)
  // The system clipboard holds the same picture as the new tab.
  const size = await page.evaluate(() => {
    const t = (window as unknown as { __editor: { getState: () => { activeTab: () => { doc: { width: number; height: number } } } } }).__editor.getState().activeTab()
    return [t.doc.width, t.doc.height]
  })
  const clip = await page.evaluate(async () => {
    const png = await (window as unknown as { api: { clipboardReadImage: () => Promise<Uint8Array | null> } }).api.clipboardReadImage()
    if (!png) return null
    const bmp = await createImageBitmap(new Blob([png as BlobPart], { type: 'image/png' }))
    return [bmp.width, bmp.height]
  })
  expect(clip).toEqual(size)
  expect(n.body.startsWith(`${size[0]} × ${size[1]} px`)).toBe(true)
  // Another tab is active meanwhile; the click brings PaintApp up on the screenshot's tab.
  await page.evaluate(() => {
    const s = (window as unknown as { __editor: { getState: () => { tabs: { id: string }[]; activateTab: (id: string) => void } } }).__editor.getState()
    s.activateTab(s.tabs[0].id)
  })
  await clickNotice(app)
  await expect.poll(() => mainVisible(app)).toBe(true)
  await expect.poll(() => activeTabId(page)).toBe(shotTab)
  // Ctrl+V in PaintApp pastes that picture.
  await page.keyboard.press('Control+v')
  await expect.poll(() => page.evaluate(() => (window as unknown as { __editor: { getState: () => { activeTab: () => { doc: { objects: unknown[] } } } } }).__editor.getState().activeTab().doc.objects.length)).toBe(2)
})

test('PaintApp open behind another window stays behind after a hotkey capture', async () => {
  test.setTimeout(90_000)
  const { page, app } = ctx
  const before = await tabs(page)
  // Another window in front, with the focus (like the program the user works in).
  await app.evaluate(({ BrowserWindow }) => {
    const main = BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!
    main.show()
    const b = main.getBounds()
    const cover = new BrowserWindow({ x: b.x + 40, y: b.y + 40, width: 600, height: 400, title: 'cover' })
    void cover.loadURL('data:text/html,<title>cover</title>')
    cover.focus()
    ;(globalThis as { __cover?: unknown }).__cover = cover
  })
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow()?.getTitle())).toBe('cover')
  await app.evaluate(() => {
    delete (globalThis as { __paintNotice?: unknown }).__paintNotice
    ;(globalThis as { __paintHotkey?: () => void }).__paintHotkey?.()
  })
  const overlay = await waitOverlays(app)
  await overlay.mouse.move(150, 150)
  await overlay.mouse.down()
  await overlay.mouse.move(350, 300, { steps: 5 })
  await overlay.mouse.up()
  await expect.poll(() => tabs(page), { timeout: 20_000 }).toBe(before + 1)
  await expect.poll(() => notice(app).then((n) => n?.title)).toBe('Screenshot taken')
  await page.waitForTimeout(800)
  // PaintApp was not brought forward: the main window has no focus.
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle().includes('PaintApp'))!.isFocused())).toBe(false)
  await app.evaluate(() => (globalThis as { __cover?: { destroy(): void } }).__cover!.destroy())
})

test('Esc on the overlay leaves a hidden PaintApp hidden; with the window open it stays open', async () => {
  test.setTimeout(90_000)
  const { page, app } = ctx
  const before = await tabs(page)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.hide())
  await app.evaluate(() => (globalThis as { __paintHotkey?: () => void }).__paintHotkey?.())
  let overlay = await waitOverlays(app)
  await overlay.keyboard.press('Escape').catch(() => undefined)
  await waitOverlaysGone(app)
  await page.waitForTimeout(500)
  expect(await mainVisible(app)).toBe(false)
  expect(await tabs(page)).toBe(before)
  // Window open: the hotkey works the same and cancelling keeps it open.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.show())
  await app.evaluate(() => (globalThis as { __paintHotkey?: () => void }).__paintHotkey?.())
  overlay = await waitOverlays(app)
  await overlay.keyboard.press('Escape').catch(() => undefined)
  await waitOverlaysGone(app)
  expect(await mainVisible(app)).toBe(true)
  // A second press while the overlay is up does not stack a second capture.
  await app.evaluate(() => (globalThis as { __paintHotkey?: () => void }).__paintHotkey?.())
  overlay = await waitOverlays(app)
  await app.evaluate(() => (globalThis as { __paintHotkey?: () => void }).__paintHotkey?.())
  await page.waitForTimeout(800)
  expect(await visibleOverlayCount(app)).toBe(await app.evaluate(({ screen }) => screen.getAllDisplays().length))
  await overlay.keyboard.press('Escape').catch(() => undefined)
  await waitOverlaysGone(app)
})

test('the real keys, through Windows (PA_REAL_INPUT=1)', async () => {
  test.skip(process.env.PA_REAL_INPUT !== '1' || process.platform !== 'win32', 'set PA_REAL_INPUT=1 to press real keys')
  test.setTimeout(90_000)
  const { page, app } = ctx
  const before = await tabs(page)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.hide())
  const press = (keys: number[]) => {
    const down = keys.map((k) => `[K]::keybd_event(${k},0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 40`).join('; ')
    const up = [...keys].reverse().map((k) => `[K]::keybd_event(${k},0,2,[UIntPtr]::Zero); Start-Sleep -Milliseconds 40`).join('; ')
    const script = `Add-Type 'using System; using System.Runtime.InteropServices; public static class K { [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e); }'; ${down}; ${up}`
    execFileSync('powershell', ['-NoProfile', '-Command', script], { stdio: 'ignore' })
  }
  // Ctrl+Alt+Shift+F11 (VK 0x11, 0x12, 0x10, 0x7A), then Escape (0x1B).
  press([0x11, 0x12, 0x10, 0x7a])
  await waitOverlays(app)
  expect(await mainVisible(app)).toBe(false)
  await page.waitForTimeout(600)
  press([0x1b])
  await waitOverlaysGone(app)
  await page.waitForTimeout(500)
  expect(await mainVisible(app)).toBe(false)
  expect(await tabs(page)).toBe(before)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.show())
})

test('the hotkey survives a restart; Turn off releases it', async () => {
  const { app } = ctx
  const dataDir = ctx.dataDir
  await closeApp(ctx)
  ctx = await launchApp({ dataDir })
  expect(await isRegistered(ctx.app)).toBe(true)
  void app
  await ctx.page.keyboard.press('Control+,')
  await expect(ctx.page.getByTestId('hotkey-value')).toHaveText('Ctrl + Alt + Shift + F11')
  await ctx.page.getByTestId('hotkey-off').click()
  await expect(ctx.page.getByTestId('hotkey-value')).toHaveText('Off')
  expect(await isRegistered(ctx.app)).toBe(false)
  await expect(ctx.page.getByTestId('hotkey-default')).toHaveText('Use Ctrl + PrtScn')
})
