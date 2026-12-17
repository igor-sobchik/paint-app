// After a hotkey capture the window must come back drawn, not as an empty frame with only the
// title bar (seen by the user now and then). What counts is the real screen: a GDI copy through
// the capture helper, sampled inside the window (Chromium's own page picture and
// document.visibilityState stay fine even when nothing is drawn).
// PA_PAINT_ROUNDS / PA_PAINT_MODES (tray,open,covered,minimized) / PA_PAINT_IDLE_MS stretch the
// first test into a stress run.

import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeApp, launchApp, waitOverlay, waitOverlaysGone, type AppCtx } from './helpers'

let ctx: AppCtx
test.describe.configure({ mode: 'serial' })
test.afterAll(async () => {
  await closeApp(ctx)
})

const shotDir = mkdtempSync(join(tmpdir(), 'paintapp-paint-'))
const mainVisible = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.getTitle().includes('PaintApp') && w.isVisible()))
const hideMain = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region' && w.getTitle() !== 'cover')!.hide())
const paintLog = () => {
  const f = join(ctx.dataDir, 'electron', 'paintapp.log')
  return existsSync(f) ? readFileSync(f, 'utf8') : ''
}

/** Distinct colours really on screen inside the main window's content area. */
async function onScreen(app: ElectronApplication): Promise<number> {
  const info = await app.evaluate(async ({ BrowserWindow, screen }, dir) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() !== 'Select a region' && x.getTitle() !== 'cover')!
    const copy = (globalThis as unknown as { __paintScreenCopy: (d: string) => Promise<{ screens: { file: string; x: number; y: number; w: number; h: number }[] } | null> }).__paintScreenCopy
    const shot = await copy(dir)
    return { screens: shot?.screens ?? [], rect: screen.dipToScreenRect(w, w.getContentBounds()) }
  }, shotDir)
  const r = info.rect
  const cx = r.x + r.width / 2
  const cy = r.y + r.height / 2
  const s = info.screens.find((x) => cx >= x.x && cx < x.x + x.w && cy >= x.y && cy < x.y + x.h)
  if (!s) throw new Error(`the window is on no screen: rect ${JSON.stringify(r)} screens ${JSON.stringify(info.screens.map((x) => ({ x: x.x, y: x.y, w: x.w, h: x.h })))}`)
  const buf = readFileSync(s.file)
  const off = buf.readUInt32LE(10)
  const width = buf.readInt32LE(18)
  const hRaw = buf.readInt32LE(22)
  const bpp = buf.readUInt16LE(28) / 8
  const height = Math.abs(hRaw)
  const stride = Math.ceil((width * bpp) / 4) * 4
  const colours = new Set<number>()
  for (let y = Math.max(0, r.y - s.y); y < Math.min(height, r.y - s.y + r.height); y += 5) {
    const row = hRaw > 0 ? height - 1 - y : y
    for (let x = Math.max(0, r.x - s.x); x < Math.min(width, r.x - s.x + r.width); x += 5) {
      const i = off + row * stride + x * bpp
      colours.add((buf[i + 2] << 16) | (buf[i + 1] << 8) | buf[i])
    }
  }
  return colours.size
}

/** A hotkey capture; PaintApp stays where it was, then its notification is clicked to bring it up. */
async function hotkeyCapture(app: ElectronApplication, page: Page, at: number): Promise<void> {
  const before = await page.getByTestId('tab').count()
  await app.evaluate(() => {
    delete (globalThis as { __paintNotice?: unknown }).__paintNotice
    ;(globalThis as { __paintHotkey?: () => void }).__paintHotkey?.()
  })
  const overlay = await waitOverlay(app, { frame: true })
  await overlay.mouse.move(100 + at, 100)
  await overlay.mouse.down()
  await overlay.mouse.move(400, 300, { steps: 5 })
  await overlay.mouse.up()
  await waitOverlaysGone(app)
  await expect.poll(() => page.getByTestId('tab').count(), { timeout: 20_000 }).toBe(before + 1)
  await expect.poll(() => app.evaluate(() => !!(globalThis as { __paintNotice?: unknown }).__paintNotice)).toBe(true)
  await app.evaluate(() => (globalThis as { __paintNotice?: { click: () => void } }).__paintNotice!.click())
  await expect.poll(() => mainVisible(app)).toBe(true)
}

test('the window is drawn after every hotkey capture: from the tray, open, covered, minimized; maximized', async () => {
  test.setTimeout(900_000)
  ctx = await launchApp()
  const { page, app } = ctx
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.maximize())
  const modes = (process.env.PA_PAINT_MODES ?? 'tray,open,covered,minimized').split(',')
  const rounds = Number(process.env.PA_PAINT_ROUNDS ?? modes.length)
  for (let i = 0; i < rounds; i++) {
    const mode = modes[i % modes.length]
    if (mode === 'tray') {
      await hideMain(app)
      await expect.poll(() => mainVisible(app)).toBe(false)
      await page.waitForTimeout(Number(process.env.PA_PAINT_IDLE_MS ?? 0))
    }
    if (mode === 'minimized') await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.minimize())
    if (mode === 'covered') {
      // Another opaque window over the whole PaintApp window (like a maximized browser).
      await app.evaluate(({ BrowserWindow }) => {
        const main = BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region' && w.getTitle() !== 'cover')!
        const b = main.getBounds()
        const cover = new BrowserWindow({ x: b.x - 20, y: b.y - 20, width: b.width + 40, height: b.height + 40, title: 'cover', backgroundColor: '#336699' })
        void cover.loadURL('data:text/html,<title>cover</title><body style="background:%23336699">')
        ;(globalThis as { __cover?: unknown }).__cover = cover
      })
      await page.waitForTimeout(1000)
    }
    await hotkeyCapture(app, page, i * 7)
    await page.waitForTimeout(1500)
    const n = await onScreen(app)
    console.log(`round ${i} (${mode}): ${n} colours on screen`)
    await app.evaluate(() => {
      const c = (globalThis as { __cover?: { isDestroyed(): boolean; destroy(): void } }).__cover
      if (c && !c.isDestroyed()) c.destroy()
    })
    expect(n, `round ${i} (${mode})`).toBeGreaterThan(4)
  }
  // No empty window was found (and fixed) behind the scenes either.
  const log = paintLog()
  if (log) console.log(log)
  expect(log).not.toContain('empty window')
})

test('a window that stays empty after a capture is replaced by a new one with the same tabs; logged', async () => {
  test.setTimeout(120_000)
  const { page, app } = ctx
  // Something to keep: a drawn shape on the active tab, and the tab count.
  const before = await page.evaluate(() => {
    const s = (window as unknown as { __editor: { getState: () => { tabs: { title: string; doc: { objects: unknown[] } }[]; activeTab: () => { title: string } } } }).__editor.getState()
    return { titles: s.tabs.map((t) => t.title), objects: s.tabs.map((t) => t.doc.objects.length), active: s.activeTab().title }
  })
  await hideMain(app)
  await expect.poll(() => mainVisible(app)).toBe(false)
  const oldId = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region' && w.getTitle() !== 'cover')!.id)
  // The next two checks see an empty top strip: a moment later it is still empty -> replaced.
  await app.evaluate(() => {
    ;(globalThis as { __paintFakeFlat?: number }).__paintFakeFlat = 2
  })
  await hotkeyCapture(app, page, 3)
  const tabsAfterShot = before.titles.length + 1
  await expect.poll(paintLog, { timeout: 15_000 }).toContain('replacing the window')
  // A new main window, the old one gone, the app still running.
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows().filter((w) => w.getTitle() !== 'Select a region' && w.id !== id && w.isVisible()).length, oldId), { timeout: 15_000 })
    .toBe(1)
  expect(await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id), oldId)).toBeNull()
  const fresh = app.windows().find((p) => !p.isClosed() && p.url().includes('index.html'))!
  expect(fresh).toBeTruthy()
  expect(page.isClosed()).toBe(true)
  await fresh.waitForFunction(() => (window as unknown as { __ready?: boolean }).__ready === true)
  // Same tabs (the screenshot included), same pictures, maximized as before, really drawn.
  const after = await fresh.evaluate(() => {
    const s = (window as unknown as { __editor: { getState: () => { tabs: { title: string; doc: { objects: unknown[] } }[] } } }).__editor.getState()
    return { titles: s.tabs.map((t) => t.title), objects: s.tabs.map((t) => t.doc.objects.length) }
  })
  expect(after.titles).toHaveLength(tabsAfterShot)
  expect(after.titles.slice(0, before.titles.length)).toEqual(before.titles)
  expect(after.objects.slice(0, before.objects.length)).toEqual(before.objects)
  expect(after.titles[after.titles.length - 1]).toContain('Screenshot')
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() !== 'Select a region')!.isMaximized())).toBe(true)
  expect(paintLog()).toContain('session saved')
  await fresh.waitForTimeout(1500)
  expect(await onScreen(app)).toBeGreaterThan(4)
  // The new window was checked as well and found drawn (no second replacement).
  expect(paintLog().match(/replacing the window/g)).toHaveLength(1)
  // The hotkey and the tray still talk to the new window.
  ctx.page = fresh
  await hotkeyCapture(app, fresh, 9)
})
