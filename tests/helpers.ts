import { _electron as electron, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const APP_DIR = resolve(__dirname, '..')
export const SCREENS = join(APP_DIR, 'test-results', 'screens')

export interface AppCtx {
  app: ElectronApplication
  page: Page
  dataDir: string
  errors: string[]
}

/**
 * Launches the built app on a fresh profile (or `dataDir` to simulate a restart). PaintApp starts
 * without a tab; tests get a plain 1280×720 one unless `empty` (a restart keeps the session's tabs).
 */
export async function launchApp(opts: { dataDir?: string; args?: string[]; colorScheme?: null | 'light' | 'dark'; env?: Record<string, string>; empty?: boolean } = {}): Promise<AppCtx> {
  const dataDir = opts.dataDir ?? mkdtempSync(join(tmpdir(), 'paintapp-e2e-'))
  // No colour-scheme emulation by default: the page follows the app's own theme (nativeTheme).
  const app = await electron.launch({
    args: ['.', ...(opts.args ?? [])],
    cwd: APP_DIR,
    colorScheme: opts.colorScheme === undefined ? null : opts.colorScheme,
    env: { ...process.env, PA_DATA_DIR: dataDir, PA_DEBUG: '1', PA_TEST: '1', PA_NATIVE_DIR: join(tmpdir(), 'paintapp-native-test'), ...opts.env }
  })
  app.process().stderr?.on('data', (d: Buffer) => {
    const text = String(d)
    if (text.includes('[pickRegion]') || text.includes('[hotkey]') || text.includes('[native]')) console.log('[main]', text.trim())
  })
  const page = await app.firstWindow()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`)
  })
  await expect(page.getByTestId('canvas')).toBeVisible({ timeout: 30_000 })
  await page.waitForFunction(() => (window as unknown as { __ready?: boolean }).__ready === true, undefined, { timeout: 15_000 })
  if (opts.empty) {
    mkdirSync(SCREENS, { recursive: true })
    return { app, page, dataDir, errors }
  }
  // The tabs of the last session (a restart on the same profile), or a fresh one.
  if (!(await state<number>(page, '(s) => s.tabs.length'))) await page.evaluate(() => (window as unknown as { __newTab: () => void }).__newTab())
  await expect(page.getByTestId('tab').first()).toBeVisible({ timeout: 15_000 })
  // The first canvas fits itself into the viewport right after it opens; wait for that so test
  // coordinates computed from the view stay valid.
  await expect.poll(() => state<boolean>(page, '(s) => { const v = s.activeTab().view; return !(v.zoom === 1 && v.panX === 0 && v.panY === 0) }')).toBe(true)
  mkdirSync(SCREENS, { recursive: true })
  return { app, page, dataDir, errors }
}

export async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(SCREENS, `${name}.png`) })
}

/** The canvas element's bounding box and a helper to drag in it (coordinates relative to the box). */
export async function canvasBox(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.getByTestId('canvas').boundingBox()
  if (!box) throw new Error('No canvas')
  return box
}

export async function drag(page: Page, from: [number, number], to: [number, number], opts: { steps?: number; modifiers?: ('Shift' | 'Alt' | 'Control')[]; button?: 'left' | 'middle' | 'right' } = {}): Promise<void> {
  const box = await canvasBox(page)
  for (const m of opts.modifiers ?? []) await page.keyboard.down(m)
  await page.mouse.move(box.x + from[0], box.y + from[1])
  await page.mouse.down({ button: opts.button ?? 'left' })
  const steps = opts.steps ?? 12
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(box.x + from[0] + ((to[0] - from[0]) * i) / steps, box.y + from[1] + ((to[1] - from[1]) * i) / steps)
  }
  await page.mouse.up({ button: opts.button ?? 'left' })
  for (const m of opts.modifiers ?? []) await page.keyboard.up(m)
}

export async function clickCanvas(page: Page, at: [number, number], opts: { modifiers?: ('Shift' | 'Alt' | 'Control')[]; button?: 'left' | 'right'; clickCount?: number } = {}): Promise<void> {
  const box = await canvasBox(page)
  for (const m of opts.modifiers ?? []) await page.keyboard.down(m)
  await page.mouse.click(box.x + at[0], box.y + at[1], { button: opts.button, clickCount: opts.clickCount })
  for (const m of opts.modifiers ?? []) await page.keyboard.up(m)
}

/** Quits the app at once (the window's close handler would ask about unsaved changes). */
export async function closeApp(ctx: AppCtx | undefined): Promise<void> {
  if (!ctx) return
  try {
    await ctx.app.evaluate(({ app }) => app.exit(0))
  } catch {
    /* already gone */
  }
  await ctx.app.close().catch(() => undefined)
}

/** Reads editor state from the renderer through the store on window (exposed in tests only). */
export function state<T>(page: Page, fn: string): Promise<T> {
  return page.evaluate(`(() => { const s = window.__editor.getState(); return (${fn})(s) })()`) as Promise<T>
}

export async function objects(page: Page): Promise<{ id: string; type: string; [k: string]: unknown }[]> {
  return state(page, '(s) => s.activeTab().doc.objects.map(o => ({ ...o, points: o.points ? o.points.length : undefined }))')
}

export async function selection(page: Page): Promise<string[]> {
  return state(page, '(s) => s.activeTab().selection')
}

/** Screen position (relative to the canvas element) of a world point. */
export async function worldToScreen(page: Page, x: number, y: number): Promise<[number, number]> {
  const v = await state<{ zoom: number; panX: number; panY: number }>(page, '(s) => s.activeTab().view')
  return [x * v.zoom + v.panX, y * v.zoom + v.panY]
}

export async function screenToWorld(page: Page, x: number, y: number): Promise<[number, number]> {
  const v = await state<{ zoom: number; panX: number; panY: number }>(page, '(s) => s.activeTab().view')
  return [(x - v.panX) / v.zoom, (y - v.panY) / v.zoom]
}

/** Drags between world coordinates. */
export async function dragWorld(page: Page, from: [number, number], to: [number, number], opts: Parameters<typeof drag>[3] = {}): Promise<void> {
  const a = await worldToScreen(page, from[0], from[1])
  const b = await worldToScreen(page, to[0], to[1])
  await drag(page, a, b, opts)
}

export async function clickWorld(page: Page, at: [number, number], opts: Parameters<typeof clickCanvas>[2] = {}): Promise<void> {
  const a = await worldToScreen(page, at[0], at[1])
  await clickCanvas(page, a, opts)
}

export async function pickTool(page: Page, tool: string): Promise<void> {
  await page.getByTestId(`tool-${tool}`).click()
  await expect(page.getByTestId(`tool-${tool}`)).toHaveAttribute('aria-pressed', 'true')
}

/** The colour of a canvas pixel at world coordinates, from the flattened document. */
export async function pixelAt(page: Page, x: number, y: number): Promise<[number, number, number, number]> {
  return page.evaluate(([px, py]) => {
    const s = (window as unknown as { __editor: { getState: () => { activeTab: () => { doc: unknown; assets: Map<string, unknown> } } } }).__editor.getState()
    const t = s.activeTab()
    const r = (window as unknown as { __render: (doc: unknown, assets: Map<string, unknown>, opts: unknown) => HTMLCanvasElement }).__render(t.doc, t.assets, { rect: { x: px, y: py, w: 1, h: 1 }, background: true })
    const d = r.getContext('2d')!.getImageData(0, 0, 1, 1).data
    return [d[0], d[1], d[2], d[3]] as [number, number, number, number]
  }, [x, y])
}

// ---------------------------------------------------------------------------------------------
// Region overlays: hidden windows made ahead of time and reused, so "an overlay is up" means a
// visible one (they never open or close per capture).
// ---------------------------------------------------------------------------------------------

export const OVERLAY_TITLE = 'Select a region'

export function visibleOverlayCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ BrowserWindow }, t) => BrowserWindow.getAllWindows().filter((w) => w.getTitle() === t && w.isVisible()).length, OVERLAY_TITLE)
}

/**
 * Waits until the overlays are up on every display and returns the one on `display` (default:
 * the primary). `frame`: also wait for the frozen picture (live mode shows the real screen first).
 */
export async function waitOverlay(app: ElectronApplication, opts: { display?: { x: number; y: number }; frame?: boolean } = {}): Promise<Page> {
  const displays = await app.evaluate(({ screen }) => screen.getAllDisplays().length)
  await expect.poll(() => visibleOverlayCount(app), { timeout: 20_000 }).toBe(displays)
  const at = opts.display ?? (await app.evaluate(({ screen }) => screen.getPrimaryDisplay().bounds))
  let found: Page | null = null
  await expect
    .poll(
      async () => {
        for (const p of app.windows()) {
          if (p.isClosed() || !p.url().includes('overlay.html')) continue
          const info = await p.evaluate(() => ({ x: window.screenX, y: window.screenY, v: document.visibilityState })).catch(() => null)
          if (info && info.v === 'visible' && info.x === at.x && info.y === at.y) {
            found = p
            return true
          }
        }
        return false
      },
      { timeout: 10_000 }
    )
    .toBe(true)
  const page = found as unknown as Page
  await expect(page.locator('#hint')).toBeVisible()
  if (opts.frame) await page.waitForFunction(() => document.body.classList.contains('has-frame'), undefined, { timeout: 15_000 })
  return page
}

export async function waitOverlaysGone(app: ElectronApplication, timeout = 15_000): Promise<void> {
  await expect.poll(() => visibleOverlayCount(app), { timeout }).toBe(0)
}

export async function expectNoErrors(ctx: AppCtx): Promise<void> {
  const real = ctx.errors.filter((e) => !/Autofill|DevTools|ResizeObserver loop/.test(e))
  expect(real, real.join('\n')).toEqual([])
}

export async function waitForLog(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.getByTestId('last-log')).toContainText(text)
}

export function locatorText(l: Locator): Promise<string> {
  return l.innerText()
}
