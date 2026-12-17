// Document tabs: one per open image, a dirty dot, close buttons and a "+".

import { useLayoutEffect, useRef, useState } from 'react'
import * as cmd from '../commands'
import { isDirty, useEditor } from '../store/editor'
import { ContextMenu, type MenuEntry } from './ContextMenu'

export function TabBar() {
  const tabs = useEditor((s) => s.tabs)
  const activeId = useEditor((s) => s.activeId)
  const activate = useEditor((s) => s.activateTab)
  const openDialog = useEditor((s) => s.openDialog)
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const scrolledOnStartup = useRef(false)

  // At startup the restored session's tabs arrive after the first render; once they do, scroll the bar
  // to its right end so the most recent tabs (new tabs are appended on the right) are visible.
  // After that, whenever a tab is opened, activated or closed, scroll the active tab into view. Only the
  // active id and the tab count are dependencies, so edits (the dirty dot) don't undo a manual scroll.
  useLayoutEffect(() => {
    const bar = barRef.current
    if (!bar || tabs.length === 0) return
    if (!scrolledOnStartup.current) {
      scrolledOnStartup.current = true
      bar.scrollLeft = bar.scrollWidth
      return
    }
    const active = bar.querySelector<HTMLElement>('.tab.active')
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, tabs.length])

  const menuItems = (id: string): MenuEntry[] => {
    const tab = tabs.find((t) => t.id === id)
    return [
      { label: 'Save', onSelect: () => void cmd.save(id) },
      { label: 'Save as…', onSelect: () => void cmd.saveAs(id) },
      { label: 'Show in folder', disabled: !tab?.path, onSelect: () => tab?.path && void window.api.showItem(tab.path) },
      'separator',
      { label: 'Close', onSelect: () => cmd.closeTab(id) },
      { label: 'Close others', disabled: tabs.length < 2, onSelect: () => cmd.closeOtherTabs(id) },
      { label: 'Close tabs to the right', disabled: tabs[tabs.length - 1]?.id === id, onSelect: () => cmd.closeTabsToRight(id) },
      { label: 'Close all', onSelect: cmd.closeAllTabs }
    ]
  }

  return (
    <div ref={barRef} className="tabbar" role="tablist" data-testid="tabbar">
      {tabs.map((t) => (
        <div
          key={t.id}
          role="tab"
          tabIndex={0}
          aria-selected={t.id === activeId}
          className={`tab${t.id === activeId ? ' active' : ''}`}
          title={t.path ?? t.title}
          data-testid="tab"
          data-tab-id={t.id}
          onMouseDown={(e) => {
            if (e.button === 1) {
              e.preventDefault()
              cmd.closeTab(t.id)
            } else if (e.button === 0) activate(t.id)
          }}
          onKeyDown={(e) => e.key === 'Enter' && activate(t.id)}
          onContextMenu={(e) => {
            e.preventDefault()
            setMenu({ x: e.clientX, y: e.clientY, id: t.id })
          }}
        >
          <span className="tab-title">{t.title}</span>
          {isDirty(t) && <span className="tab-dirty" title="Unsaved changes" data-testid="tab-dirty" />}
          <button
            className="tab-close"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              cmd.closeTab(t.id)
            }}
            title="Close (Ctrl+W)"
            aria-label={`Close ${t.title}`}
          >
            ×
          </button>
        </div>
      ))}
      <button className="tab-new" onClick={() => openDialog({ kind: 'new' })} title="New image (Ctrl+N)" aria-label="New image" data-testid="tab-new">
        +
      </button>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.id)} onClose={() => setMenu(null)} />}
    </div>
  )
}
