// Inline SVG icon set (stroke icons, 24x24 viewBox).
import type { CSSProperties } from 'react';

const P: Record<string, string> = {
  logo: 'M3 5h18v12H3z M7 21h10 M12 17v4 M6 13l3-4 3 3 3-5 3 6',
  play: 'M7 4l13 8-13 8z',
  pause: 'M7 4h3v16H7z M14 4h3v16h-3z',
  undo: 'M9 14L4 9l5-5 M4 9h10a6 6 0 010 12h-3',
  redo: 'M15 14l5-5-5-5 M20 9H10a6 6 0 000 12h3',
  save: 'M5 3h11l3 3v15H5z M8 3v6h8V3 M8 21v-7h8v7',
  render: 'M4 5h16v14H4z M10 9l5 3-5 3z',
  settings: 'M12 9a3 3 0 100 6 3 3 0 000-6z M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  back: 'M15 18l-6-6 6-6',
  plus: 'M12 5v14 M5 12h14',
  trash: 'M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  dup: 'M8 8h12v12H8z M4 16V4h12',
  edit: 'M4 20h4L19 9l-4-4L4 16z M14 6l4 4',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  x: 'M6 6l12 12 M18 6L6 18',
  check: 'M5 12l5 5 9-10',
  ai: 'M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2z M19 15l1 2 2 1-2 1-1 2-1-2-2-1 2-1z',
  scenes: 'M3 5h8v6H3z M13 5h8v6h-8z M3 13h8v6H3z M13 13h8v6h-8z',
  text: 'M5 6V4h14v2 M12 4v16 M9 20h6',
  equation: 'M4 7h6 M7 4v6 M4 17h6 M14 6l6 6 M20 6l-6 6 M14 17h6 M14 20h6',
  draw: 'M3 21c3-1 4-4 7-7l7-7 3 3-7 7c-3 3-6 4-7 7z M14 6l3 3',
  shapes: 'M3 14h7v7H3z M17.5 3.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7z M14 21l3.5-7 3.5 7z',
  graph: 'M3 3v18h18 M7 15l4-5 3 3 5-7',
  image: 'M3 5h18v14H3z M8 10a1.5 1.5 0 100-3 1.5 1.5 0 000 3z M21 15l-5-5L5 19',
  audio: 'M4 10v4 M8 7v10 M12 4v16 M16 8v8 M20 11v2',
  assets: 'M3 7l3-3h5l2 2h8v14H3z',
  templates: 'M4 4h7v7H4z M13 4h7v4h-7z M13 10h7v10h-7z M4 13h7v7H4z',
  youtube: 'M3 7c0-2 1-3 3-3h12c2 0 3 1 3 3v10c0 2-1 3-3 3H6c-2 0-3-1-3-3z M10 9l5 3-5 3z',
  select: 'M5 3l14 8-6 2-3 6z',
  pen: 'M3 21c4-1 5-6 9-10s7-6 9-8 M3 21l2-5',
  arrow: 'M5 19L19 5 M10 5h9v9',
  line: 'M5 19L19 5',
  rect: 'M4 6h16v12H4z',
  circle: 'M12 4a8 8 0 100 16 8 8 0 000-16z',
  write: 'M4 20l4-12 4 12 M5.5 16h5 M15 20v-8 M15 14c1-2 5-2 5 1v5',
  fit: 'M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5',
  zoomin: 'M11 4a7 7 0 100 14 7 7 0 000-14z M21 21l-5-5 M8 11h6 M11 8v6',
  zoomout: 'M11 4a7 7 0 100 14 7 7 0 000-14z M21 21l-5-5 M8 11h6',
  help: 'M12 3a9 9 0 100 18 9 9 0 000-18z M9.5 9a2.5 2.5 0 015 .5c0 2-2.5 2-2.5 4 M12 17h.01',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 20h16',
  download: 'M12 4v12 M7 11l5 5 5-5 M4 20h16',
  link: 'M10 14a4 4 0 006 0l3-3a4 4 0 00-6-6l-1 1 M14 10a4 4 0 00-6 0l-3 3a4 4 0 006 6l1-1',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14z M21 21l-5-5',
  speaker: 'M4 9h4l5-5v16l-5-5H4z M16 9a4 4 0 010 6 M19 6a8 8 0 010 12',
  mic: 'M12 3a3 3 0 00-3 3v6a3 3 0 006 0V6a3 3 0 00-3-3z M5 11a7 7 0 0014 0 M12 18v3',
  refresh: 'M20 11a8 8 0 00-14-5l-2 2 M4 4v4h4 M4 13a8 8 0 0014 5l2-2 M20 20v-4h-4',
  folder: 'M3 6h6l2 2h10v11H3z',
  export: 'M14 3h7v7 M21 3l-9 9 M19 14v6H4V5h6',
  lock: 'M6 11h12v10H6z M8 11V7a4 4 0 018 0v4',
  unlock: 'M6 11h12v10H6z M8 11V7a4 4 0 017.5-2',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 100 6 3 3 0 000-6z',
  keyboard: 'M3 6h18v12H3z M7 10h.01 M11 10h.01 M15 10h.01 M7 14h10',
  wand: 'M4 20L16 8 M14 4l1 2 2 1-2 1-1 2-1-2-2-1 2-1z M19 11l.5 1 1 .5-1 .5-.5 1-.5-1-1-.5 1-.5z',
  history: 'M3 12a9 9 0 109-9 9 9 0 00-7 3 M3 3v4h4 M12 7v5l3 3',
  clip: 'M8 4h8v3H8z M6 6H5v15h14V6h-1',
};

export type IconName = keyof typeof P;

export function Icon({ name, size = 16, style, className }: { name: IconName | string; size?: number; style?: CSSProperties; className?: string }) {
  const d = P[name] ?? P.help;
  const fill = name === 'play' || name === 'pause';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={fill ? 0 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
      className={className}
      aria-hidden="true"
    >
      {d.split(' M').map((seg, i) => (
        <path key={i} d={i === 0 ? seg : 'M' + seg} />
      ))}
    </svg>
  );
}
