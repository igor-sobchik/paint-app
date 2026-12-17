// The vertical tool palette on the left.

import * as cmd from '../commands'
import { formatKeys } from '../lib/platform'
import { TOOL_INFO, useEditor, type ToolId } from '../store/editor'
import { Icons } from './Icons'

const GROUPS: ToolId[][] = [
  ['select', 'rectSelect', 'lasso'],
  ['pen', 'highlight', 'eraser', 'fill', 'picker'],
  ['text', 'line', 'arrow', 'shape', 'polygon'],
  ['zoom', 'hand']
]

export function ToolStrip() {
  const tool = useEditor((s) => s.tool)
  return (
    <nav className="tool-strip" aria-label="Tools" data-testid="tool-strip">
      {GROUPS.map((g, i) => (
        <div className="tool-group" key={i}>
          {g.map((t) => (
            <button
              key={t}
              className={`tool-btn${tool === t ? ' active' : ''}`}
              onClick={() => cmd.setTool(t)}
              title={`${TOOL_INFO[t].label} (${formatKeys(TOOL_INFO[t].key)})\n${TOOL_INFO[t].hint}`}
              aria-label={TOOL_INFO[t].label}
              aria-pressed={tool === t}
              data-testid={`tool-${t}`}
            >
              {Icons[t](18)}
            </button>
          ))}
        </div>
      ))}
    </nav>
  )
}
