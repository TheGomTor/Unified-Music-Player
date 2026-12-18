import type { SVGProps } from 'react';

/** Small stroke icon set (24×24, currentColor). Filled shapes use fill="currentColor". */
const paths = {
  home: <path d="M3.5 10.5 12 3.5l8.5 7V20a1 1 0 0 1-1 1H15v-6.5H9V21H4.5a1 1 0 0 1-1-1z" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20.5 20.5-4.2-4.2" /></>,
  folder: <path d="M3.5 6.5a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z" />,
  library: <><path d="M4.5 4v16M9.5 4v16" /><path d="m14 4.6 4.8 15" /></>,
  tidal: <path d="M4 9.5 7 6.5l3 3-3 3zM10 9.5l3-3 3 3-3 3zM16 9.5l3-3 3 3-3 3zM10 15.5l3-3 3 3-3 3z" />,
  spotify: <><circle cx="12" cy="12" r="9.5" /><path d="M7.5 9.5c3-1 6.5-.7 9 .8M8 12.5c2.5-.7 5.2-.4 7.3.8M8.6 15.4c1.9-.5 3.8-.3 5.5.6" /></>,
  audius: <><path d="M12 3 3 19h18z" /><path d="M9 15.5h6" /></>,
  mixcloud: <><path d="M7 17a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 8.5a4.25 4.25 0 0 1 0 8.5z" /><path d="M9 14.5v-3l2 2 2-2v3" /></>,
  shared: <><circle cx="9" cy="8" r="3.2" /><path d="M3 19c.6-3.3 3-5.2 6-5.2s5.4 1.9 6 5.2" /><circle cx="17" cy="9" r="2.5" /><path d="M16 13.9c2.6.1 4.4 1.8 5 4.6" /></>,
  soundcloud: <><path d="M10 17.5V8.6a5.5 5.5 0 0 1 8.4 3.2 3 3 0 1 1 .6 5.7z" /><path d="M7.5 17.5v-7M5 17.5v-5M2.5 17.5v-3" /></>,
  youtube: <><rect x="2.5" y="5" width="19" height="14" rx="4" /><path d="m10 9 5 3-5 3z" fill="currentColor" /></>,
  streaming: <><circle cx="12" cy="12" r="2" /><path d="M8.2 8.2a5.4 5.4 0 0 0 0 7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6M5.2 5.2a9.6 9.6 0 0 0 0 13.6M18.8 5.2a9.6 9.6 0 0 1 0 13.6" /></>,
  help: <><circle cx="12" cy="12" r="9.5" /><path d="M9.4 9.3a2.7 2.7 0 0 1 5.2 1c0 1.8-2.6 2.3-2.6 4" /><circle cx="12" cy="17.6" r="1" fill="currentColor" stroke="none" /></>,
  settings: <><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" /><circle cx="15" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="18" r="2" /></>,
  play: <path d="M7.5 4.8v14.4a1 1 0 0 0 1.5.86l11.6-7.2a1 1 0 0 0 0-1.72L9 3.94a1 1 0 0 0-1.5.86z" fill="currentColor" stroke="none" />,
  pause: <><rect x="6" y="4" width="4.2" height="16" rx="1.2" fill="currentColor" stroke="none" /><rect x="13.8" y="4" width="4.2" height="16" rx="1.2" fill="currentColor" stroke="none" /></>,
  next: <><path d="M5 5.6v12.8a.8.8 0 0 0 1.2.68l9.6-6.4a.8.8 0 0 0 0-1.36L6.2 4.92A.8.8 0 0 0 5 5.6z" fill="currentColor" stroke="none" /><rect x="17" y="4.5" width="2.6" height="15" rx="1" fill="currentColor" stroke="none" /></>,
  prev: <><path d="M19 5.6v12.8a.8.8 0 0 1-1.2.68L8.2 12.68a.8.8 0 0 1 0-1.36l9.6-6.4A.8.8 0 0 1 19 5.6z" fill="currentColor" stroke="none" /><rect x="4.4" y="4.5" width="2.6" height="15" rx="1" fill="currentColor" stroke="none" /></>,
  shuffle: <><path d="M16 3.5h4.5V8M4 20 20.5 3.5M20.5 16v4.5H16M14.5 14.5l6 6M4 4l5 5" /></>,
  repeat: <><path d="m17 2.5 3.5 3.5L17 9.5" /><path d="M3.5 11.5V10a4 4 0 0 1 4-4h13" /><path d="M7 21.5 3.5 18 7 14.5" /><path d="M20.5 12.5V14a4 4 0 0 1-4 4h-13" /></>,
  infinity: <path d="M12 12c-1.8-2.4-3.4-3.8-5.4-3.8a3.8 3.8 0 0 0 0 7.6c2 0 3.6-1.4 5.4-3.8zm0 0c1.8 2.4 3.4 3.8 5.4 3.8a3.8 3.8 0 0 0 0-7.6c-2 0-3.6 1.4-5.4 3.8z" />,
  repeatOne: <><path d="m17 2.5 3.5 3.5L17 9.5" /><path d="M3.5 11.5V10a4 4 0 0 1 4-4h13" /><path d="M7 21.5 3.5 18 7 14.5" /><path d="M20.5 12.5V14a4 4 0 0 1-4 4h-13" /><path d="M11 10.5h1.2v4" strokeWidth="1.8" /></>,
  more: <><circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronLeft: <path d="m15 18-6-6 6-6" />,
  chevronRight: <path d="m9 18 6-6-6-6" />,
  queue: <><path d="M3.5 6h12M3.5 11h12M3.5 16h7" /><circle cx="17" cy="17.5" r="2.5" /><path d="M19.5 17.5V8.5l2 .8" /></>,
  playNext: <><path d="M3.5 6h12M3.5 11h8M3.5 16h8" /><path d="m15.5 12.5 5.5 3.5-5.5 3.5z" fill="currentColor" stroke="none" /></>,
  listPlus: <><path d="M3.5 6h12M3.5 11h12M3.5 16h7" /><path d="M18 13v7M14.5 16.5h7" /></>,
  trash: <><path d="M3.5 6.5h17M9 6.5V4.5h6v2M6 6.5l1 13.5a1 1 0 0 0 1 .9h8a1 1 0 0 0 1-.9l1-13.5" /></>,
  restore: <><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5" /><path d="M3.5 3.5v5h5" /></>,
  grip: <>{[7, 12, 17].flatMap((y) => [9, 15].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.4" fill="currentColor" stroke="none" />))}</>,
  volume: <><path d="M11 5 6.5 9H3.5v6h3L11 19z" /><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18.5 6a8.5 8.5 0 0 1 0 12" /></>,
  volumeLow: <><path d="M11 5 6.5 9H3.5v6h3L11 19z" /><path d="M15.5 9a4.5 4.5 0 0 1 0 6" /></>,
  mute: <><path d="M11 5 6.5 9H3.5v6h3L11 19z" /><path d="m16 9.5 5 5M21 9.5l-5 5" /></>,
  disc: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.5" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  note: <><path d="M9 18V5.5l11-2V16" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" /></>,
  phone: <><rect x="6" y="2.5" width="12" height="19" rx="3" /><path d="M11 18h2" /></>,
  cloud: <path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 9.5a4.5 4.5 0 0 1 0 9z" />,
  refresh: <><path d="M20.5 12a8.5 8.5 0 1 1-2.6-6.1L20.5 8.5" /><path d="M20.5 3.5v5h-5" /></>,
  copy: <><rect x="8.5" y="8.5" width="12" height="12" rx="2.5" /><path d="M15.5 8.5v-3a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" /></>,
  edit: <><path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17z" /></>,
  arrowUp: <path d="M12 19V5M6 11l6-6 6 6" />,
  arrowDown: <path d="M12 5v14M6 13l6 6 6-6" />,
  eq: <><path d="M6 4v16M12 4v16M18 4v16" /><circle cx="6" cy="14" r="2.2" fill="currentColor" /><circle cx="12" cy="8" r="2.2" fill="currentColor" /><circle cx="18" cy="15" r="2.2" fill="currentColor" /></>,
  chart: <><path d="M4 20V10" /><path d="M10 20V4" /><path d="M16 20v-7" /><path d="M22 20H2" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  heart: <path d="M12 20.5s-7.5-4.6-8.9-9.3C2 7.4 4.4 4 7.8 4c1.9 0 3.3 1 4.2 2.4C12.9 5 14.3 4 16.2 4c3.4 0 5.8 3.4 4.7 7.2-1.4 4.7-8.9 9.3-8.9 9.3z" />,
  heartFill: <path d="M12 20.5s-7.5-4.6-8.9-9.3C2 7.4 4.4 4 7.8 4c1.9 0 3.3 1 4.2 2.4C12.9 5 14.3 4 16.2 4c3.4 0 5.8 3.4 4.7 7.2-1.4 4.7-8.9 9.3-8.9 9.3z" fill="currentColor" />,
  wave: <path d="M3 12h2M7 8v8M11 4v16M15 7v10M19 10v4M21 12h0" />,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" /></>,
  star: <path d="M12 3.6l2.6 5.3 5.8.85-4.2 4.1 1 5.8L12 16.9l-5.2 2.75 1-5.8-4.2-4.1 5.8-.85z" />,
  starFill: <path d="M12 3.6l2.6 5.3 5.8.85-4.2 4.1 1 5.8L12 16.9l-5.2 2.75 1-5.8-4.2-4.1 5.8-.85z" fill="currentColor" />,
  radio: <><rect x="3" y="8" width="18" height="12" rx="2.5" /><path d="M7 8l10-4.5" /><circle cx="15.5" cy="14" r="2.5" /><path d="M6.5 12.5h4M6.5 15.5h4" /></>,
  sparkle: <><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></>,
  cast: <><path d="M3 8.5V6.5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-6" /><path d="M3 12.5a8 8 0 0 1 7 7M3 16a4.5 4.5 0 0 1 3.5 3.5" /><circle cx="3.5" cy="19.5" r="1" fill="currentColor" stroke="none" /></>,
  expand: <path d="M15 3.5h5.5V9M9 20.5H3.5V15M20.5 3.5 14 10M3.5 20.5 10 14" />,
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 22, strokeWidth = 2, ...rest }: { name: IconName; size?: number; strokeWidth?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}>
      {paths[name]}
    </svg>
  );
}
