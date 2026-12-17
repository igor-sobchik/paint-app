// Old tabs close by themselves: a tab whose picture has not changed (edited, saved) for the set
// number of days (Settings › Tabs, a week by default). Checked at start-up and every hour; the tab
// on screen stays while the window is open. An unsaved picture (a hotkey screenshot, say) is not
// thrown away: it is written as a PNG file to the "Closed tabs" folder first, and its tab stays
// open if that fails.

import { canvasToBytes } from './model/assets'
import { renderDoc } from './model/render'
import { isDirty, useEditor, type DocTab } from './store/editor'

const DAY = 24 * 60 * 60 * 1000
const st = () => useEditor.getState()

/** Notes the time of every change to a tab's picture (or its saved state). */
export function trackChanges(): () => void {
  return useEditor.subscribe((s, prev) => {
    if (s.tabs === prev.tabs) return
    const before = new Map(prev.tabs.map((t) => [t.id, t]))
    const now = Date.now()
    for (const t of s.tabs) {
      const p = before.get(t.id)
      if (p && (p.doc !== t.doc || p.savedDoc !== t.savedDoc)) st().updateTab(t.id, { changedAt: now })
    }
  })
}

async function tabPng(t: DocTab): Promise<Uint8Array> {
  return canvasToBytes(renderDoc(t.doc, t.assets, { background: true }))
}

/** Closes the old tabs now; returns how many were closed. */
export async function closeOldTabs(now = Date.now()): Promise<number> {
  const { ui, tabs, activeId } = st()
  if (!ui.autoCloseTabs || !(ui.autoCloseDays >= 1)) return 0
  const limit = ui.autoCloseDays * DAY
  const onScreen = await window.api.windowVisible().catch(() => true)
  const old = tabs.filter((t) => now - t.changedAt >= limit && !t.transientBase && !t.editingTextId && !(onScreen && t.id === activeId))
  let closed = 0
  let kept = 0
  for (const t of old) {
    if (isDirty(t)) {
      try {
        await window.api.archiveTab(t.title, await tabPng(t))
        kept++
      } catch (e) {
        console.error(`"${t.title}" could not be kept in the Closed tabs folder; it stays open`, e)
        continue
      }
    }
    // Still there and still unchanged (no edit while the PNG was written)?
    const now2 = st().tabs.find((x) => x.id === t.id)
    if (!now2 || now2.doc !== t.doc) continue
    st().closeTab(t.id)
    closed++
  }
  if (closed) {
    const days = ui.autoCloseDays === 1 ? 'a day' : `${ui.autoCloseDays} days`
    st().toast(`Closed ${closed} tab${closed > 1 ? 's' : ''} not changed for ${days}${kept ? `; ${kept} unsaved kept in the Closed tabs folder` : ''}`)
  }
  return closed
}

/** At start-up and then every hour. */
export function startAutoClose(): void {
  trackChanges()
  const run = () => void closeOldTabs().catch((e) => console.error('closing old tabs failed', e))
  run()
  window.setInterval(run, 60 * 60 * 1000)
}
