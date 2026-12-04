// Line icons, 16 px grid, one stroke weight. Drawn here so the set stays consistent.
import type { SVGProps } from 'react'

type P = SVGProps<SVGSVGElement> & { size?: number }

function Svg({ size = 16, children, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

export const Icon = {
  incidents: (p: P) => (
    <Svg {...p}>
      <path d="M8 2.5 14 13H2L8 2.5Z" />
      <path d="M8 6.5v3M8 11.2v.3" />
    </Svg>
  ),
  logs: (p: P) => (
    <Svg {...p}>
      <rect x="2" y="2.5" width="12" height="11" rx="1" />
      <path d="M4.5 6 6.5 8l-2 2M8 10h3.5" />
    </Svg>
  ),
  entity: (p: P) => (
    <Svg {...p}>
      <circle cx="8" cy="5.5" r="2.5" />
      <path d="M3 13.5c.6-2.6 2.4-4 5-4s4.4 1.4 5 4" />
    </Svg>
  ),
  watchlist: (p: P) => (
    <Svg {...p}>
      <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h7" />
      <circle cx="12.5" cy="11.5" r="1.5" />
    </Svg>
  ),
  mail: (p: P) => (
    <Svg {...p}>
      <rect x="2" y="3.5" width="12" height="9" rx="1" />
      <path d="m2.5 4.5 5.5 4.3 5.5-4.3" />
    </Svg>
  ),
  chat: (p: P) => (
    <Svg {...p}>
      <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2v-7Z" />
    </Svg>
  ),
  customer: (p: P) => (
    <Svg {...p}>
      <rect x="2.5" y="2.5" width="11" height="11" rx="1" />
      <circle cx="8" cy="6.5" r="1.8" />
      <path d="M5 11.5c.5-1.3 1.5-2 3-2s2.5.7 3 2" />
    </Svg>
  ),
  knowledge: (p: P) => (
    <Svg {...p}>
      <path d="M3 3h4.5c.8 0 1.5.7 1.5 1.5V13c0-.8-.7-1.5-1.5-1.5H3V3ZM13 3H8.5" />
      <path d="M13 3v8.5H9c-.6 0-1 .2-1 .5" />
    </Svg>
  ),
  ticket: (p: P) => (
    <Svg {...p}>
      <path d="M2.5 5a1.5 1.5 0 0 0 0 3v3h11V8a1.5 1.5 0 0 1 0-3V3h-11v2Z" />
      <path d="M9.5 3v10" strokeDasharray="1.5 1.5" />
    </Svg>
  ),
  notify: (p: P) => (
    <Svg {...p}>
      <path d="M3 12.5h10l-1.2-1.8V7.5a3.8 3.8 0 0 0-7.6 0v3.2L3 12.5Z" />
      <path d="M6.8 14h2.4" />
    </Svg>
  ),
  handover: (p: P) => (
    <Svg {...p}>
      <path d="M2.5 6h8l-2-2M13.5 10h-8l2 2" />
    </Svg>
  ),
  clock: (p: P) => (
    <Svg {...p}>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 4.8V8l2.2 1.5" />
    </Svg>
  ),
  close: (p: P) => (
    <Svg {...p}>
      <path d="m4 4 8 8M12 4l-8 8" />
    </Svg>
  ),
  chevron: (p: P) => (
    <Svg {...p}>
      <path d="m6 4 4 4-4 4" />
    </Svg>
  ),
  bookmark: (p: P) => (
    <Svg {...p}>
      <path d="M4 2.5h8v11l-4-3-4 3v-11Z" />
    </Svg>
  ),
  run: (p: P) => (
    <Svg {...p}>
      <path d="M5 3.5v9l7-4.5-7-4.5Z" />
    </Svg>
  ),
  search: (p: P) => (
    <Svg {...p}>
      <circle cx="7" cy="7" r="4" />
      <path d="m10 10 3.5 3.5" />
    </Svg>
  ),
  pause: (p: P) => (
    <Svg {...p}>
      <path d="M5.5 3.5v9M10.5 3.5v9" />
    </Svg>
  ),
  play: (p: P) => (
    <Svg {...p}>
      <path d="M5 3.5v9l7-4.5-7-4.5Z" />
    </Svg>
  ),
  sound: (p: P) => (
    <Svg {...p}>
      <path d="M3 6h2.5L9 3.5v9L5.5 10H3V6Z" />
      <path d="M11 6a3 3 0 0 1 0 4" />
    </Svg>
  ),
  mute: (p: P) => (
    <Svg {...p}>
      <path d="M3 6h2.5L9 3.5v9L5.5 10H3V6Z" />
      <path d="m11 6.5 3 3M14 6.5l-3 3" />
    </Svg>
  ),
  check: (p: P) => (
    <Svg {...p}>
      <path d="m3.5 8.5 3 3 6-7" />
    </Svg>
  ),
  arrowRight: (p: P) => (
    <Svg {...p}>
      <path d="M3 8h10M9 4l4 4-4 4" />
    </Svg>
  ),
  pin: (p: P) => (
    <Svg {...p}>
      <path d="M6 2.5h4l-.5 4 2 2v1h-7v-1l2-2-.5-4ZM8 9.5v4" />
    </Svg>
  ),
  lock: (p: P) => (
    <Svg {...p}>
      <rect x="3.5" y="7" width="9" height="6.5" rx="1" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </Svg>
  ),
  dot: (p: P) => (
    <Svg {...p}>
      <circle cx="8" cy="8" r="3" fill="currentColor" stroke="none" />
    </Svg>
  ),
}

export type IconName = keyof typeof Icon
