// Inline SVG icons (16×16 grid, stroked with currentColor) for the tools and toolbar.

import type { ReactNode } from 'react'

const base = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }

const wrap = (children: ReactNode, size = 16) => (
  <svg {...base} width={size} height={size}>
    {children}
  </svg>
)

export const Icons = {
  select: (s?: number) => wrap(<path d="M3 2l10 6.5-4.3 1L7 14 3 2z" fill="currentColor" fillOpacity="0.15" />, s),
  rectSelect: (s?: number) => wrap(<rect x="2.5" y="2.5" width="11" height="11" strokeDasharray="2.5 2" />, s),
  lasso: (s?: number) => wrap(<path d="M8 2.5c3.6 0 6 1.6 6 3.5s-2.4 3.5-6 3.5-6-1.6-6-3.5S4.4 2.5 8 2.5zM5 9.2c-.6 1.6.4 3 1.4 4.3" strokeDasharray="2.5 1.8" />, s),
  pen: (s?: number) => wrap(<path d="M3 13l1-3.5L11.5 2 14 4.5 6.5 12 3 13zM9.5 4l2.5 2.5" />, s),
  highlight: (s?: number) => wrap(<><path d="M5 10.5l6.5-8 3 2.5-6.5 8-3-2.5zM5 10.5L3.5 13l2 .5 2.5-.5" /><path d="M1.5 14.5h6" strokeWidth="2.5" stroke="#f5c400" /></>, s),
  eraser: (s?: number) => wrap(<path d="M2.5 11l7-7 4 4-5 5H5.5l-3-2zM6.5 7l4 4" />, s),
  fill: (s?: number) => wrap(<path d="M7 2.5l5 5-4.5 4.5L2.5 7 7 2.5zM2.5 7h8.5M13 10.5s1.5 1.6 1.5 2.5a1.5 1.5 0 01-3 0c0-.9 1.5-2.5 1.5-2.5z" />, s),
  picker: (s?: number) => wrap(<path d="M9.5 6.5l-6 6-1 .5.5-1 6-6M9.5 6.5l1.2 1.2M8.5 4.5l3 3 2-2a1.4 1.4 0 00-2-2l-.5.5-.5-.5-2 1z" />, s),
  text: (s?: number) => wrap(<path d="M3 3.5h10M8 3.5v10M6 13.5h4" />, s),
  line: (s?: number) => wrap(<path d="M3 13L13 3" />, s),
  arrow: (s?: number) => wrap(<path d="M3 13L13 3M8 3h5v5" />, s),
  shape: (s?: number) => wrap(<><rect x="2.5" y="2.5" width="7" height="7" /><circle cx="10.5" cy="10.5" r="3.5" fill="var(--panel)" /></>, s),
  polygon: (s?: number) => wrap(<path d="M8 2.5l5.5 4-2 6.5h-7l-2-6.5z" />, s),
  zoom: (s?: number) => wrap(<path d="M7 11.5a4.5 4.5 0 100-9 4.5 4.5 0 000 9zM10.5 10.5l3 3M5 7h4M7 5v4" />, s),
  hand: (s?: number) => wrap(<path d="M5.5 8V3.5a1 1 0 012 0V7m0-4.5a1 1 0 012 0V7m0-3a1 1 0 012 0v6c0 2.5-2 4-4.5 4S4 12.5 3.5 10.5L2.5 8a1 1 0 011.8-.8l1.2 1.5" />, s),
  undo: (s?: number) => wrap(<path d="M5.5 4L2.5 7l3 3M3 7h6.5a3.5 3.5 0 010 7H7" />, s),
  redo: (s?: number) => wrap(<path d="M10.5 4l3 3-3 3M13 7H6.5a3.5 3.5 0 000 7H9" />, s),
  camera: (s?: number) => wrap(<><path d="M2.5 5.5h2.2l1.2-2h4.2l1.2 2h2.2v8h-11z" /><circle cx="8" cy="9" r="2.3" /></>, s),
  image: (s?: number) => wrap(<><rect x="2.5" y="3.5" width="11" height="9" rx="1" /><circle cx="6" cy="6.8" r="1" fill="currentColor" stroke="none" /><path d="M2.5 11l3-3 2.5 2.5 2-2 3.5 3.5" /></>, s),
  rotate: (s?: number) => wrap(<path d="M13 8A5 5 0 113.6 5.5M3 2.5v3h3" />, s),
  flipH: (s?: number) => wrap(<path d="M8 2v12M6 4L2.5 8 6 12V4zM10 4l3.5 4L10 12V4z" fill="currentColor" fillOpacity="0.2" />, s),
  flipV: (s?: number) => wrap(<path d="M2 8h12M4 6L8 2.5 12 6H4zM4 10l4 3.5 4-3.5H4z" fill="currentColor" fillOpacity="0.2" />, s),
  crop: (s?: number) => wrap(<path d="M4 1.5V12h10.5M1.5 4H12v10.5" />, s),
  textScan: (s?: number) => wrap(<path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3M5 6h6M8 6v5" />, s),
  resize: (s?: number) => wrap(<path d="M2.5 13.5v-4M2.5 13.5h4M13.5 2.5v4M13.5 2.5h-4M13.5 2.5L9 7M2.5 13.5L7 9" />, s),
  sidebar: (s?: number) => wrap(<><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><path d="M10 2.5v11" /></>, s),
  layers: (s?: number) => wrap(<path d="M8 2.5l6 3-6 3-6-3 6-3zM2 8.5l6 3 6-3M2 11l6 3 6-3" />, s),
  eye: (s?: number) => wrap(<><path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="2" /></>, s),
  eyeOff: (s?: number) => wrap(<path d="M2 2l12 12M6.3 6.4A2 2 0 009.6 9.7M4.2 4.4C2.5 5.6 1.5 8 1.5 8s2.5 4.5 6.5 4.5c1.3 0 2.4-.4 3.3-.9M7 3.6c.3 0 .7-.1 1-.1 4 0 6.5 4.5 6.5 4.5s-.7 1.3-2 2.5" />, s),
  lock: (s?: number) => wrap(<><rect x="3.5" y="7" width="9" height="7" rx="1" /><path d="M5.5 7V5a2.5 2.5 0 015 0v2" /></>, s),
  unlock: (s?: number) => wrap(<><rect x="3.5" y="7" width="9" height="7" rx="1" /><path d="M5.5 7V5a2.5 2.5 0 014.8-1" /></>, s),
  trash: (s?: number) => wrap(<path d="M3 4.5h10M6.5 4.5v-2h3v2M4.5 4.5l.7 9h5.6l.7-9M7 7v4M9 7v4" />, s),
  up: (s?: number) => wrap(<path d="M4 10l4-4 4 4" />, s),
  down: (s?: number) => wrap(<path d="M4 6l4 4 4-4" />, s),
  swap: (s?: number) => wrap(<path d="M3 5.5h8l-2-2M13 10.5H5l2 2" />, s),
  check: (s?: number) => wrap(<path d="M3 8.5l3 3 7-7" />, s),
  plus: (s?: number) => wrap(<path d="M8 3v10M3 8h10" />, s),
  more: (s?: number) => wrap(<><circle cx="3.5" cy="8" r="1.2" fill="currentColor" stroke="none" /><circle cx="8" cy="8" r="1.2" fill="currentColor" stroke="none" /><circle cx="12.5" cy="8" r="1.2" fill="currentColor" stroke="none" /></>, s),
  brand: (s = 18) => (
    <svg viewBox="0 0 24 24" width={s} height={s} aria-hidden="true">
      <path d="M12 3C7 3 3 6.6 3 11c0 2.6 1.8 4 3.6 4 1.2 0 1.7-.7 1.7-1.5 0-.9-.6-1.2-.6-2 0-1 .9-1.8 2-1.8H13c3.3 0 6-2.2 6-5.1C19 4.5 16 3 12 3z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="8" cy="8" r="1.3" fill="currentColor" />
      <circle cx="12" cy="6.5" r="1.3" fill="currentColor" />
      <circle cx="15.5" cy="8.5" r="1.3" fill="currentColor" />
      <path d="M14 14l6 6" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  )
}

export type IconName = keyof typeof Icons
