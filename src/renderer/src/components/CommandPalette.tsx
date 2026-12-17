// The command palette (Ctrl+Shift+P): fuzzy search over every command.

import { useEffect, useMemo, useRef, useState } from 'react'
import { formatKeys } from '../lib/platform'
import { COMMANDS } from '../shortcuts'
import { useEditor } from '../store/editor'
import { Kbd } from './Dialog'

function score(query: string, text: string): number {
  const q = query.toLowerCase()
  const t = text.toLowerCase()
  if (!q) return 1
  if (t.includes(q)) return 100 - t.indexOf(q)
  // Subsequence match.
  let ti = 0
  let s = 0
  for (const ch of q) {
    const i = t.indexOf(ch, ti)
    if (i < 0) return 0
    s += i === ti ? 3 : 1
    ti = i + 1
  }
  return s
}

export function CommandPalette() {
  const open = useEditor((s) => s.ui.palette)
  const setUi = useEditor((s) => s.setUi)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setQuery('')
      setIndex(0)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open])

  const items = useMemo(() => {
    const q = query.replace(/^>/, '').trim()
    return COMMANDS.filter((c) => !c.hidden)
      .map((c) => ({ c, s: score(q, `${c.group} ${c.label}`) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 40)
      .map((x) => x.c)
  }, [query])

  if (!open) return null
  const close = () => setUi({ palette: false })
  const run = (i: number) => {
    const c = items[i]
    close()
    if (c) c.run()
  }
  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-label="Command palette" data-testid="palette">
        <input
          ref={inputRef}
          className="palette-input"
          placeholder="Type a command…"
          value={query}
          data-testid="palette-input"
          onChange={(e) => {
            setQuery(e.target.value)
            setIndex(0)
          }}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Escape') close()
            else if (e.key === 'ArrowDown') setIndex((i) => Math.min(items.length - 1, i + 1))
            else if (e.key === 'ArrowUp') setIndex((i) => Math.max(0, i - 1))
            else if (e.key === 'Enter') run(index)
            else return
            e.preventDefault()
          }}
        />
        <div className="palette-list">
          {items.map((c, i) => (
            <button key={c.id} className={`palette-item${i === index ? ' active' : ''}`} data-testid="palette-item" data-id={c.id} onMouseEnter={() => setIndex(i)} onClick={() => run(i)}>
              <span className="palette-group">{c.group}</span>
              <span className="palette-label">{c.label}</span>
              {c.keys && <Kbd keys={formatKeys(c.keys)} />}
            </button>
          ))}
          {!items.length && <div className="palette-empty muted">No matching command</div>}
        </div>
      </div>
    </div>
  )
}
