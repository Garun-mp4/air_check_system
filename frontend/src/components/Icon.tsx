'use client'

export type IconName =
  | 'air'
  | 'exhaust'
  | 'intake'
  | 'temperature'
  | 'humidity'
  | 'pm25'
  | 'room'
  | 'window'
  | 'database'
  | 'model'
  | 'wifi'
  | 'refresh'
  | 'settings'
  | 'expand'
  | 'menu'
  | 'close'
  | 'clock'
  | 'arrow'

export function Icon({ name }: { name: IconName }) {
  const svgProps = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  }

  if (name === 'temperature') {
    return (
      <svg {...svgProps}>
        <path d="M14 14.5V5a2 2 0 0 0-4 0v9.5a4 4 0 1 0 4 0Z" />
        <path d="M12 11v6" />
      </svg>
    )
  }
  if (name === 'humidity') {
    return (
      <svg {...svgProps}>
        <path d="M12 3s6 6.3 6 11a6 6 0 0 1-12 0c0-4.7 6-11 6-11Z" />
        <path d="M9.5 15.5a2.8 2.8 0 0 0 2.5 1.5" />
      </svg>
    )
  }
  if (name === 'pm25') {
    return (
      <svg {...svgProps}>
        <circle cx="7" cy="8" r="2" />
        <circle cx="16.5" cy="6" r="1.5" />
        <circle cx="15" cy="16" r="2.5" />
        <path d="m8.5 9.5 4.5 4M15 8l.2 4.5M9 8h5.5" />
      </svg>
    )
  }
  if (name === 'window') {
    return (
      <svg {...svgProps}>
        <path d="M4 4h16v16H4zM12 4v16M4 12h16" />
        <path d="m8 8 2 2M16 16l-2-2" />
      </svg>
    )
  }
  if (name === 'room') {
    return (
      <svg {...svgProps}>
        <path d="m3.5 10.5 8.5-7 8.5 7v9h-17z" />
        <path d="M9 19.5v-5h6v5" />
      </svg>
    )
  }
  if (name === 'database') {
    return (
      <svg {...svgProps}>
        <ellipse cx="12" cy="5.5" rx="7" ry="2.5" />
        <path d="M5 5.5v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-6M5 11.5v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-6" />
      </svg>
    )
  }
  if (name === 'model') {
    return (
      <svg {...svgProps}>
        <path d="m12 3 1.8 5.4L19 10l-5.2 1.7L12 17l-1.8-5.3L5 10l5.2-1.6L12 3Z" />
        <path d="m19 15 .7 2.1L22 18l-2.3.8L19 21l-.7-2.2L16 18l2.3-.9L19 15Z" />
      </svg>
    )
  }
  if (name === 'wifi') {
    return (
      <svg {...svgProps}>
        <path d="M4 9.5a12.2 12.2 0 0 1 16 0M7 13a7.8 7.8 0 0 1 10 0M10 16.5a3.5 3.5 0 0 1 4 0" />
        <circle cx="12" cy="20" r=".7" fill="currentColor" stroke="none" />
      </svg>
    )
  }
  if (name === 'refresh') {
    return (
      <svg {...svgProps}>
        <path d="M20 11a8 8 0 0 0-14.7-3L4 10" />
        <path d="M4 5v5h5M4 13a8 8 0 0 0 14.7 3L20 14" />
        <path d="M20 19v-5h-5" />
      </svg>
    )
  }
  if (name === 'settings') {
    return (
      <svg {...svgProps}>
        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.1a2 2 0 0 1-1-1.72v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    )
  }
  if (name === 'expand') {
    return (
      <svg {...svgProps}>
        <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M21 16v5h-5" />
      </svg>
    )
  }
  if (name === 'menu') {
    return (
      <svg {...svgProps}>
        <path d="M4 7h16M4 12h16M4 17h16" />
      </svg>
    )
  }
  if (name === 'close') {
    return (
      <svg {...svgProps}>
        <path d="m6 6 12 12M18 6 6 18" />
      </svg>
    )
  }
  if (name === 'clock') {
    return (
      <svg {...svgProps}>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 7v5l3.5 2" />
      </svg>
    )
  }
  if (name === 'arrow') {
    return (
      <svg {...svgProps}>
        <path d="M4 12h15M13 6l6 6-6 6" />
      </svg>
    )
  }
  if (name === 'air') {
    return (
      <svg {...svgProps}>
        <path d="M4 9h10.5a2.5 2.5 0 1 0-2.1-3.8M4 13h14a2.5 2.5 0 1 1-2.1 3.8M4 17h7" />
      </svg>
    )
  }
  if (name === 'exhaust') {
    return (
      <svg {...svgProps}>
        <path d="M4 8h14M15 5l3 3-3 3M4 16h10" />
        <path d="M12 13l3 3-3 3" />
      </svg>
    )
  }
  if (name === 'intake') {
    return (
      <svg {...svgProps}>
        <path d="M20 8H6M9 5 6 8l3 3M20 16H10" />
        <path d="m12 13-3 3 3 3" />
      </svg>
    )
  }
  return (
    <svg {...svgProps}>
      <path d="M4 12h16M7 8h10M7 16h10" />
      <path d="M5 6h14M5 18h14" />
    </svg>
  )
}
