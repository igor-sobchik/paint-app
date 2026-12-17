// Files: saving in every format, opening images and projects, insert image, paste, drag & drop,
// the dirty flag, close confirmation, settings persisting across a restart.

import { expect, test } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clickWorld, closeApp, dragWorld, expectNoErrors, launchApp, objects, pickTool, pixelAt, shot, state, type AppCtx } from './helpers'

let ctx: AppCtx
let dir: string
test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'paintapp-files-'))
  ctx = await launchApp()
  const { page } = ctx
  await pickTool(page, 'shape')
  await page.getByTestId('fill-mode').locator('button[data-value=both]').click()
  await page.getByTestId('swatches').locator('button[title^="#ed1c24"]').click({ button: 'right' })
  await dragWorld(page, [100, 100], [500, 400])
  await pickTool(page, 'text')
  await clickWorld(page, [600, 100])
  await page.getByTestId('text-editor').pressSequentially('Saved text')
  await page.keyboard.press('Control+Enter')
})
test.afterAll(async () => {
  await closeApp(ctx)
})

/** Makes the next save dialog answer with `path` (no real dialog in tests). */
async function stubSave(path: string) {
  await ctx.app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof dialog.showSaveDialog
  }, path)
}

async function stubOpen(paths: string[]) {
  await ctx.app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: p })) as typeof dialog.showOpenDialog
  }, paths)
}

const magic = (file: string) => [...readFileSync(file).subarray(0, 8)]

test('saves PNG and the tab is clean afterwards; the title shows the file', async () => {
  const { page } = ctx
  await expect(page.getByTestId('tab-dirty')).toBeVisible()
  const file = join(dir, 'pic.png')
  await stubSave(file)
  await page.keyboard.press('Control+s')
  await expect(page.getByTestId('last-log')).toContainText('Saved pic.png')
  expect(magic(file).slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47])
  await expect(page.getByTestId('tab-dirty')).toBeHidden()
  await expect(page.getByTestId('tab')).toContainText('pic.png')
  // The next Save goes straight to the same file.
  await pickTool(page, 'pen')
  await dragWorld(page, [700, 500], [900, 600])
  await expect(page.getByTestId('tab-dirty')).toBeVisible()
  const size = statSync(file).size
  await ctx.app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = (async () => {
      throw new Error('dialog should not open')
    }) as typeof dialog.showSaveDialog
  })
  await page.keyboard.press('Control+s')
  await expect(page.getByTestId('tab-dirty')).toBeHidden()
  await expect.poll(() => statSync(file).size).not.toBe(size)
})

test('saves every other format with the right header', async () => {
  const { page } = ctx
  const cases: [string, number[]][] = [
    ['gif', [0x47, 0x49, 0x46, 0x38]],
    ['bmp', [0x42, 0x4d]],
    ['tif', [0x49, 0x49, 0x2a, 0x00]],
    ['ico', [0x00, 0x00, 0x01, 0x00]],
    ['svg', [0x3c, 0x73, 0x76, 0x67]],
    ['paint', [0x7b]]
  ]
  for (const [ext, head] of cases) {
    const file = join(dir, `pic.${ext}`)
    await stubSave(file)
    await page.keyboard.press('Control+Shift+s')
    await expect(page.getByTestId('last-log')).toContainText(`Saved pic.${ext}`)
    expect(magic(file).slice(0, head.length), ext).toEqual(head)
  }
  // Lossy formats ask for a quality first.
  for (const ext of ['jpg', 'pdf', 'webp']) {
    const file = join(dir, `pic.${ext}`)
    await stubSave(file)
    await page.keyboard.press('Control+Shift+s')
    await expect(page.getByTestId('save-options-dialog')).toBeVisible()
    await page.getByTestId('save-options-ok').click()
    await expect(page.getByTestId('last-log')).toContainText(`Saved pic.${ext}`)
  }
  expect(magic(join(dir, 'pic.jpg')).slice(0, 3)).toEqual([0xff, 0xd8, 0xff])
  expect(magic(join(dir, 'pic.webp')).slice(0, 4)).toEqual([0x52, 0x49, 0x46, 0x46])
  expect(readFileSync(join(dir, 'pic.pdf'), 'latin1').startsWith('%PDF-1.4')).toBe(true)
  expect(readFileSync(join(dir, 'pic.pdf'), 'latin1')).toContain('%%EOF')
  const svg = readFileSync(join(dir, 'pic.svg'), 'utf8')
  expect(svg).toContain('<rect')
  expect(svg).toContain('Saved text')
  // The GIF is a real one: dimensions in the header.
  const gif = readFileSync(join(dir, 'pic.gif'))
  expect(gif.readUInt16LE(6)).toBe(1280)
  expect(gif.readUInt16LE(8)).toBe(720)
  const bmp = readFileSync(join(dir, 'pic.bmp'))
  expect(bmp.readInt32LE(18)).toBe(1280)
  expect(bmp.readInt32LE(22)).toBe(720)
})

test('opens images (PNG, BMP, GIF, WebP) and the project with its objects', async () => {
  const { page } = ctx
  for (const ext of ['png', 'bmp', 'gif', 'webp', 'jpg']) {
    await stubOpen([join(dir, `pic.${ext}`)])
    await page.keyboard.press('Control+o')
    await expect(page.getByTestId('tab').last()).toContainText(`pic.${ext}`)
    await expect(page.getByTestId('canvas-size')).toHaveText('1280 × 720 px')
    const objs = await objects(page)
    expect(objs).toHaveLength(1)
    expect(objs[0].type).toBe('image')
    // The red rectangle survived the round trip.
    const px = await pixelAt(page, 300, 250)
    expect(px[0]).toBeGreaterThan(200)
    expect(px[1]).toBeLessThan(80)
    await page.keyboard.press('Control+w')
  }
  await stubOpen([join(dir, 'pic.paint')])
  await page.keyboard.press('Control+o')
  await expect(page.getByTestId('tab').last()).toContainText('pic.paint')
  const objs = await objects(page)
  expect(objs.map((o) => o.type)).toEqual(['shape', 'text', 'stroke'])
  expect(objs[1].text).toBe('Saved text')
  await shot(page, 'files-project')
  await page.keyboard.press('Control+w')
  await expect(page.getByTestId('tab')).toHaveCount(1)
})

test('insert image adds an object and grows the canvas when needed', async () => {
  const { page } = ctx
  await stubOpen([join(dir, 'pic.png')])
  await page.getByTestId('insert-image').click()
  await expect.poll(async () => (await objects(page)).length).toBe(4)
  const img = (await objects(page))[3]
  expect(img.type).toBe('image')
  expect(img.w).toBe(1280)
  // Placed at the top-left of the view (≥ 0), the canvas grew to hold it.
  const size = await page.getByTestId('canvas-size').innerText()
  const [w, h] = size.split('×').map((s) => parseInt(s))
  expect(w).toBeGreaterThanOrEqual(1280 + (img.x as number))
  expect(h).toBeGreaterThanOrEqual(720 + (img.y as number))
  await page.keyboard.press('Control+z')
  await expect(page.getByTestId('canvas-size')).toHaveText('1280 × 720 px')
})

test('copy and paste keep objects editable; cut removes; the system clipboard gets a PNG', async () => {
  const { page } = ctx
  await pickTool(page, 'select')
  await clickWorld(page, [300, 250])
  const n = (await objects(page)).length
  await page.keyboard.press('Control+c')
  await expect(page.getByTestId('last-log')).toContainText('Copied')
  await page.keyboard.press('Control+v')
  await expect.poll(async () => (await objects(page)).length).toBe(n + 1)
  const pasted = (await objects(page))[n]
  expect(pasted.type).toBe('shape')
  expect(pasted.x).toBeCloseTo(112, 0)
  // The system clipboard holds an image of the selection.
  const png = await page.evaluate(() => window.api.clipboardReadImage())
  expect(png).toBeTruthy()
  await page.keyboard.press('Control+x')
  await expect.poll(async () => (await objects(page)).length).toBe(n)
  await page.keyboard.press('Control+v')
  await expect.poll(async () => (await objects(page)).length).toBe(n + 1)
  await page.keyboard.press('Delete')
})

test('new document dialog, tabs, closing a dirty tab asks to save', async () => {
  const { page } = ctx
  await page.keyboard.press('Control+n')
  await expect(page.getByTestId('new-dialog')).toBeVisible()
  await page.getByTestId('new-width').fill('640')
  await page.getByTestId('new-height').fill('480')
  await page.getByTestId('new-bg').selectOption('transparent')
  await page.getByTestId('new-ok').click()
  await expect(page.getByTestId('tab')).toHaveCount(2)
  await expect(page.getByTestId('canvas-size')).toHaveText('640 × 480 px')
  expect(await pixelAt(page, 10, 10)).toEqual([0, 0, 0, 0])
  await pickTool(page, 'pen')
  await dragWorld(page, [50, 50], [300, 300])
  await page.getByTestId('tab').last().getByRole('button', { name: /Close/ }).click()
  await expect(page.getByTestId('confirm-close-dialog')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByTestId('tab')).toHaveCount(2)
  await page.keyboard.press('Control+w')
  await expect(page.getByTestId('confirm-close-dialog')).toBeVisible()
  await page.getByTestId('dont-save').click()
  await expect(page.getByTestId('tab')).toHaveCount(1)
  // Transparent PNG keeps alpha.
  await page.keyboard.press('Control+n')
  await page.getByTestId('new-bg').selectOption('transparent')
  await page.getByTestId('new-ok').click()
  await dragWorld(page, [50, 50], [300, 300])
  const file = join(dir, 'alpha.png')
  await stubSave(file)
  await page.keyboard.press('Control+s')
  await expect(page.getByTestId('last-log')).toContainText('Saved alpha.png')
  await page.keyboard.press('Control+w')
  await expect(page.getByTestId('tab')).toHaveCount(1)
  await stubOpen([file])
  await page.keyboard.press('Control+o')
  await expect(page.getByTestId('tab')).toHaveCount(2)
  expect(await pixelAt(page, 10, 10)).toEqual([255, 255, 255, 255]) // opened images get a white canvas
  const alpha = await page.evaluate(() => {
    const s = (window as unknown as { __editor: { getState: () => { activeTab: () => { assets: Map<string, { canvas: HTMLCanvasElement }> } } } }).__editor.getState()
    const a = [...s.activeTab().assets.values()][0]
    return a.canvas.getContext('2d')!.getImageData(10, 10, 1, 1).data[3]
  })
  expect(alpha).toBe(0)
  await page.keyboard.press('Control+w')
})

test('canvas size and resize dialogs', async () => {
  const { page } = ctx
  await page.keyboard.press('Control+Shift+c')
  await expect(page.getByTestId('canvas-size-dialog')).toBeVisible()
  await page.getByTestId('canvas-width').fill('1480')
  await page.getByTestId('canvas-height').fill('920')
  await page.getByTestId('anchor-c').click()
  await page.getByTestId('canvas-size-ok').click()
  await expect(page.getByTestId('canvas-size')).toHaveText('1480 × 920 px')
  // Centre anchor: the rectangle moved by (100, 100).
  const rect = (await objects(page))[0]
  expect(rect.x).toBeCloseTo(200, 0)
  expect(rect.y).toBeCloseTo(200, 0)
  await page.keyboard.press('Control+Shift+e')
  await expect(page.getByTestId('resize-dialog')).toBeVisible()
  await page.getByTestId('resize-width').fill('50')
  await page.getByTestId('resize-ok').click()
  await expect(page.getByTestId('canvas-size')).toHaveText('740 × 460 px')
  const half = (await objects(page))[0]
  expect(half.w).toBeCloseTo(200, 0)
  expect(half.strokeWidth).toBeCloseTo(2, 0)
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await expect(page.getByTestId('canvas-size')).toHaveText('1280 × 720 px')
})

test('settings and theme persist across a restart', async () => {
  const { page } = ctx
  await page.getByTestId('more-menu').click()
  await page.getByRole('menuitem', { name: 'Theme: Dark' }).click()
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(21, 23, 28)')
  await page.getByTestId('sidebar-toggle').click()
  await expect(page.getByTestId('sidebar')).toBeHidden()
  await page.getByTestId('stroke-width').locator('input[type=number]').fill('17')
  await expect.poll(() => existsSync(join(ctx.dataDir, 'electron', 'settings.json'))).toBe(true)
  await page.waitForTimeout(700)
  await closeApp(ctx)
  ctx = await launchApp({ dataDir: ctx.dataDir })
  const p2 = ctx.page
  expect(await p2.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(21, 23, 28)')
  await expect(p2.getByTestId('sidebar')).toBeHidden()
  expect(await state<number>(p2, '(s) => s.options.strokeWidth')).toBe(17)
  await p2.getByTestId('sidebar-toggle').click()
  await shot(p2, 'files-dark')
  await expectNoErrors(ctx)
})
