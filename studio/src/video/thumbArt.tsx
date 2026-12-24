// Colourful pseudo-3D subject illustrations for thumbnails (pure SVG: gradients, highlights and
// soft shadows, so they render the same everywhere). Each is drawn in a 400x400 box.
import React from 'react';

export type Subject =
  | 'maths' | 'physics' | 'chemistry' | 'biology' | 'economics' | 'english' | 'computing' | 'government';
export type Audience = 'exam' | 'school' | 'university';

const SUBJECT_RULES: [Subject, RegExp][] = [
  ['chemistry', /chem|mole|atom|bond|acid|base|organic|reaction|periodic|electrolys|titrat|gas law|matter|isotope/i],
  ['physics', /physic|mechanic|motion|force|energy|wave|electric|magnet|optic|quantum|radiation|photon|momentum|circuit|thermo/i],
  ['biology', /biolog|cell|gene|dna|ecolog|organism|plant|animal|evolution|enzyme|photosynth|respirat|tissue/i],
  ['economics', /econom|commerce|demand|supply|market|money|bank|trade|account|business|inflation|price/i],
  ['english', /english|grammar|literatur|poem|poetry|novel|comprehension|essay|vocabul|lexis|drama|prose/i],
  ['computing', /comput|program|algorithm|code|python|data struct|binary|software|logic gate/i],
  ['government', /govern|politic|constitution|democra|federal|citizen|civic|law\b|legislat/i],
];

export function inferSubject(text: string): Subject {
  for (const [s, re] of SUBJECT_RULES) if (re.test(text)) return s;
  return 'maths';
}

export function inferAudience(text: string): Audience {
  if (/\b(JAMB|UTME|WAEC|NECO|post-?UTME)\b/i.test(text)) return 'exam';
  if (/universit|college|undergrad|epsilon|first-year|100-200 level/i.test(text)) return 'university';
  return 'school';
}

/** Background, accents and default wording for each audience. */
export const THEMES: Record<Audience, {
  bg: string; burst: string; accent: string; accent2: string; badgeBg: string; badgeInk: string;
  tagline: string; sticker: string | null; grid: boolean;
}> = {
  exam: {
    bg: 'radial-gradient(ellipse at 70% 45%, #0E9F6E 0%, #046C4E 42%, #01382A 100%)',
    burst: 'rgba(255,230,120,0.10)', accent: '#FFD43B', accent2: '#FFFFFF', badgeBg: '#E11D48', badgeInk: '#FFFFFF',
    tagline: 'Solved step by step ✓', sticker: 'PAST QUESTIONS', grid: false,
  },
  school: {
    bg: 'radial-gradient(ellipse at 70% 45%, #8B5CF6 0%, #5B21B6 45%, #1E1B4B 100%)',
    burst: 'rgba(255,255,255,0.08)', accent: '#FFD43B', accent2: '#FFFFFF', badgeBg: '#FFD43B', badgeInk: '#1E1B4B',
    tagline: 'Easy, step by step ✓', sticker: null, grid: false,
  },
  university: {
    bg: 'radial-gradient(ellipse at 70% 45%, #1D4ED8 0%, #172554 50%, #020617 100%)',
    burst: 'rgba(56,189,248,0.07)', accent: '#38BDF8', accent2: '#FFFFFF', badgeBg: '#38BDF8', badgeInk: '#020617',
    tagline: 'Clearly explained ✓', sticker: null, grid: true,
  },
};

// ------------------------------------------------------------------ building blocks
const SYM = "'DejaVu Sans', 'Segoe UI Symbol', 'Cambria Math', sans-serif";

const Defs: React.FC<{ id: string }> = ({ id }) => (
  <defs>
    <filter id={`${id}-sh`} x="-30%" y="-30%" width="160%" height="170%">
      <feDropShadow dx="0" dy="14" stdDeviation="10" floodColor="#000" floodOpacity="0.45" />
    </filter>
    <radialGradient id={`${id}-glow`}><stop offset="0" stopColor="#fff" stopOpacity="0.55" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
    <radialGradient id={`${id}-shine`} cx="0.35" cy="0.3" r="0.7">
      <stop offset="0" stopColor="#fff" stopOpacity="0.9" /><stop offset="0.25" stopColor="#fff" stopOpacity="0.15" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
    </radialGradient>
  </defs>
);

/** Glossy sphere. */
const Ball: React.FC<{ id: string; cx: number; cy: number; r: number; c1: string; c2: string }> = ({ id, cx, cy, r, c1, c2 }) => {
  const g = `${id}-b${cx}-${cy}`;
  return (
    <g>
      <defs>
        <radialGradient id={g} cx="0.35" cy="0.3" r="0.75"><stop offset="0" stopColor={c1} /><stop offset="1" stopColor={c2} /></radialGradient>
      </defs>
      <circle cx={cx} cy={cy} r={r} fill={`url(#${g})`} />
      <ellipse cx={cx - r * 0.3} cy={cy - r * 0.38} rx={r * 0.38} ry={r * 0.24} fill="#fff" opacity="0.55" />
    </g>
  );
};

/** Isometric cube; `top`/`left`/`right` face colours. */
const Cube: React.FC<{ x: number; y: number; s: number; top: string; left: string; right: string }> = ({ x, y, s, top, left, right }) => {
  const h = s * 0.5;
  return (
    <g>
      <path d={`M${x} ${y} l${s} ${-h} l${s} ${h} l${-s} ${h} Z`} fill={top} />
      <path d={`M${x} ${y} l${s} ${h} v${s * 1.15} l${-s} ${-h} Z`} fill={left} />
      <path d={`M${x + s} ${y + h} l${s} ${-h} v${s * 1.15} l${-s} ${h} Z`} fill={right} />
      <path d={`M${x + 8} ${y - 2} l${s * 0.55} ${-h * 0.55}`} stroke="#fff" strokeWidth="6" strokeLinecap="round" opacity="0.45" />
    </g>
  );
};

/** A raised 3D key/tile with a symbol on it. */
const Tile: React.FC<{ x: number; y: number; s: number; c: string; d: string; label: string; rot?: number; ink?: string }> = ({ x, y, s, c, d, label, rot = 0, ink = '#fff' }) => (
  <g transform={`rotate(${rot} ${x + s / 2} ${y + s / 2})`}>
    <rect x={x} y={y + s * 0.12} width={s} height={s} rx={s * 0.2} fill={d} />
    <rect x={x} y={y} width={s} height={s} rx={s * 0.2} fill={c} />
    <rect x={x + s * 0.1} y={y + s * 0.07} width={s * 0.8} height={s * 0.28} rx={s * 0.14} fill="#fff" opacity="0.28" />
    <text x={x + s / 2} y={y + s * 0.7} textAnchor="middle" fontFamily={SYM} fontWeight="bold" fontSize={s * 0.55} fill={ink}>{label}</text>
  </g>
);

// ------------------------------------------------------------------ subjects
const Maths: React.FC<{ id: string }> = ({ id }) => (
  <g>
    <Cube x={60} y={210} s={110} top="#FDE68A" left="#F59E0B" right="#B45309" />
    <Ball id={id} cx={300} cy={270} r={78} c1="#F9A8D4" c2="#BE185D" />
    <Tile x={215} y={40} s={110} c="#3B82F6" d="#1E3A8A" label="π" rot={10} />
    <Tile x={40} y={50} s={96} c="#22C55E" d="#14532D" label="√" rot={-12} />
    <Tile x={150} y={150} s={84} c="#A855F7" d="#581C87" label="x²" rot={4} />
  </g>
);

const Chemistry: React.FC<{ id: string }> = ({ id }) => (
  <g>
    <defs>
      <linearGradient id={`${id}-liq`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#4ADE80" /><stop offset="1" stopColor="#047857" /></linearGradient>
      <linearGradient id={`${id}-glass`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#fff" stopOpacity="0.35" /><stop offset="0.5" stopColor="#fff" stopOpacity="0.08" /><stop offset="1" stopColor="#fff" stopOpacity="0.3" /></linearGradient>
    </defs>
    {/* conical flask */}
    <path d="M150 60 h70 v80 l80 170 q10 30 -22 30 h-186 q-32 0 -22 -30 l80 -170 Z" fill={`url(#${id}-glass)`} stroke="#E0F2FE" strokeWidth="6" />
    <path d="M110 230 h150 l38 80 q10 30 -22 30 h-182 q-32 0 -22 -30 Z" fill={`url(#${id}-liq)`} opacity="0.95" />
    <rect x="140" y="48" width="90" height="22" rx="8" fill="#E0F2FE" />
    {[[150, 280, 12], [200, 300, 9], [235, 262, 14], [180, 250, 7]].map(([x, y, r], i) => (
      <circle key={i} cx={x} cy={y} r={r} fill="#fff" opacity="0.55" />
    ))}
    <path d="M168 120 v40 l-40 86" stroke="#fff" strokeWidth="8" strokeLinecap="round" opacity="0.35" fill="none" />
    {/* molecule */}
    <line x1="300" y1="90" x2="350" y2="160" stroke="#E5E7EB" strokeWidth="10" />
    <line x1="300" y1="90" x2="250" y2="40" stroke="#E5E7EB" strokeWidth="10" />
    <Ball id={id} cx={300} cy={90} r={38} c1="#FCA5A5" c2="#B91C1C" />
    <Ball id={id} cx={350} cy={162} r={24} c1="#fff" c2="#9CA3AF" />
    <Ball id={id} cx={250} cy={40} r={24} c1="#fff" c2="#9CA3AF" />
  </g>
);

const Physics: React.FC<{ id: string }> = ({ id }) => (
  <g>
    {[0, 60, 120].map((a) => (
      <ellipse key={a} cx="200" cy="200" rx="175" ry="62" fill="none" stroke="#7DD3FC" strokeWidth="9" transform={`rotate(${a} 200 200)`} opacity="0.95" />
    ))}
    <Ball id={id} cx={186} cy={190} r={34} c1="#FCA5A5" c2="#B91C1C" />
    <Ball id={id} cx={216} cy={196} r={34} c1="#93C5FD" c2="#1D4ED8" />
    <Ball id={id} cx={200} cy={220} r={34} c1="#FCA5A5" c2="#B91C1C" />
    <Ball id={id} cx={375} cy={200} r={20} c1="#FEF08A" c2="#CA8A04" />
    <Ball id={id} cx={112} cy={48} r={20} c1="#FEF08A" c2="#CA8A04" />
    <Ball id={id} cx={112} cy={352} r={20} c1="#FEF08A" c2="#CA8A04" />
    <path d="M330 10 l-40 80 h34 l-28 70 l70 -96 h-36 l30 -54 Z" fill="#FACC15" stroke="#A16207" strokeWidth="4" strokeLinejoin="round" />
  </g>
);

const Biology: React.FC<{ id: string }> = ({ id }) => {
  const cols = ['#F472B6', '#60A5FA', '#4ADE80', '#FACC15'];
  const rungs = Array.from({ length: 13 }, (_, i) => i);
  return (
    <g>
      <Ball id={id} cx={300} cy={300} r={80} c1="#BBF7D0" c2="#15803D" />
      <Ball id={id} cx={290} cy={295} r={28} c1="#E9D5FF" c2="#7E22CE" />
      {rungs.map((i) => {
        const y = 20 + i * 27;
        const p = Math.sin(i * 0.65) * 70;
        return <line key={i} x1={150 - p} y1={y} x2={150 + p} y2={y} stroke={cols[i % 4]} strokeWidth="11" strokeLinecap="round" />;
      })}
      {[1, -1].map((s) => (
        <path key={s} fill="none" stroke={s > 0 ? '#38BDF8' : '#F472B6'} strokeWidth="14" strokeLinecap="round"
          d={rungs.map((i) => `${i ? 'L' : 'M'}${150 + s * Math.sin(i * 0.65) * 70} ${20 + i * 27}`).join(' ')} />
      ))}
    </g>
  );
};

const Economics: React.FC<{ id: string }> = ({ id }) => (
  <g>
    {[[30, 230, 120, '#60A5FA', '#1D4ED8'], [110, 170, 180, '#4ADE80', '#15803D'], [190, 110, 240, '#FACC15', '#A16207'], [270, 40, 310, '#F472B6', '#BE185D']].map(([x, y, h, c, d], i) => (
      <g key={i}>
        <rect x={x as number} y={y as number} width="62" height={h as number} fill={c as string} />
        <path d={`M${(x as number) + 62} ${y} l18 -12 v${h} l-18 12 Z`} fill={d as string} />
        <path d={`M${x} ${y} l18 -12 h62 l-18 12 Z`} fill="#fff" opacity="0.6" />
      </g>
    ))}
    <path d="M20 300 L120 210 L190 240 L330 70" fill="none" stroke="#fff" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M300 60 L350 50 L338 100 Z" fill="#fff" />
    {[0, 1, 2].map((i) => (
      <g key={i}>
        <ellipse cx="340" cy={330 - i * 20} rx="52" ry="18" fill="#A16207" />
        <ellipse cx="340" cy={322 - i * 20} rx="52" ry="18" fill="#FACC15" />
      </g>
    ))}
    <text x="340" y="292" textAnchor="middle" fontFamily={SYM} fontWeight="bold" fontSize="28" fill="#A16207">$</text>
  </g>
);

const English: React.FC<{ id: string }> = () => (
  <g>
    <path d="M200 110 Q120 70 30 95 V330 Q120 305 200 345 Z" fill="#F8FAFC" />
    <path d="M200 110 Q280 70 370 95 V330 Q280 305 200 345 Z" fill="#E2E8F0" />
    <path d="M30 330 Q120 305 200 345 Q280 305 370 330 v16 Q280 322 200 362 Q120 322 30 346 Z" fill="#B91C1C" />
    {[0, 1, 2, 3, 4].map((i) => (
      <g key={i}>
        <path d={`M60 ${140 + i * 36} Q120 ${125 + i * 36} 180 ${145 + i * 36}`} stroke="#94A3B8" strokeWidth="7" fill="none" strokeLinecap="round" />
        <path d={`M220 ${145 + i * 36} Q280 ${125 + i * 36} 340 ${140 + i * 36}`} stroke="#94A3B8" strokeWidth="7" fill="none" strokeLinecap="round" />
      </g>
    ))}
    <g transform="rotate(35 300 80)">
      <rect x="275" y="-20" width="44" height="200" rx="6" fill="#FACC15" />
      <rect x="275" y="-20" width="44" height="30" rx="6" fill="#F472B6" />
      <path d="M275 180 h44 l-22 46 Z" fill="#FDE68A" />
      <path d="M290 212 h14 l-7 14 Z" fill="#1F2937" />
    </g>
  </g>
);

const Computing: React.FC<{ id: string }> = () => (
  <g>
    <rect x="50" y="60" width="300" height="200" rx="16" fill="#1F2937" />
    <rect x="66" y="76" width="268" height="168" rx="6" fill="#0F172A" />
    {[['#F472B6', 120], ['#60A5FA', 180], ['#4ADE80', 90], ['#FACC15', 150], ['#C084FC', 110]].map(([c, w], i) => (
      <rect key={i} x={84 + (i % 2) * 24} y={96 + i * 28} width={w as number} height="12" rx="6" fill={c as string} />
    ))}
    <path d="M20 270 h360 l-30 40 h-300 Z" fill="#9CA3AF" />
    <path d="M20 270 h360 v8 h-360 Z" fill="#E5E7EB" />
    <Tile x={270} y={190} s={110} c="#22C55E" d="#14532D" label="</>" rot={12} />
  </g>
);

const Government: React.FC<{ id: string }> = () => (
  <g>
    <path d="M40 130 L200 40 L360 130 Z" fill="#F8FAFC" />
    <rect x="40" y="130" width="320" height="22" fill="#CBD5E1" />
    {[0, 1, 2, 3, 4].map((i) => (
      <g key={i}>
        <rect x={62 + i * 60} y="160" width="36" height="150" fill="#E2E8F0" />
        <rect x={62 + i * 60} y="160" width="12" height="150" fill="#fff" />
      </g>
    ))}
    <rect x="30" y="310" width="340" height="26" fill="#94A3B8" />
    <rect x="20" y="336" width="360" height="22" fill="#64748B" />
    <rect x="196" y="-30" width="6" height="80" fill="#E5E7EB" />
    <path d="M202 -28 h46 v28 h-46 Z" fill="#16A34A" />
    <path d="M217 -28 h16 v28 h-16 Z" fill="#fff" />
  </g>
);

const ART: Record<Subject, React.FC<{ id: string }>> = {
  maths: Maths, physics: Physics, chemistry: Chemistry, biology: Biology, economics: Economics,
  english: English, computing: Computing, government: Government,
};

/** A topic illustration (SVG markup, sanitised by backend/app/thumbart.py): viewBox + inner markup. */
function parseSvg(svg: string | null | undefined): { viewBox: string; inner: string } | null {
  if (!svg) return null;
  const m = svg.match(/<svg\b([^>]*)>([\s\S]*)<\/svg>/i);
  if (!m || /<script|<foreignObject|\son\w+=/i.test(m[2])) return null;
  const vb = m[1].match(/viewBox\s*=\s*"([^"]+)"/i);
  return { viewBox: vb ? vb[1] : '0 0 400 400', inner: m[2] };
}

/** The topic illustration (or, without one, the subject art) with a soft glow behind it and a drop shadow. */
export const SubjectArt: React.FC<{ subject: Subject; x: number; y: number; size: number; id: string; svg?: string | null }> = ({ subject, x, y, size, id, svg }) => {
  const Art = ART[subject] ?? Maths;
  const custom = parseSvg(svg);
  return (
    <svg x={x} y={y} width={size} height={size} viewBox="0 0 400 400" overflow="visible">
      <Defs id={id} />
      <circle cx="200" cy="200" r="230" fill={`url(#${id}-glow)`} />
      <g filter={`url(#${id}-sh)`}>
        {custom ? (
          <svg x={0} y={0} width={400} height={400} viewBox={custom.viewBox} overflow="visible" dangerouslySetInnerHTML={{ __html: custom.inner }} />
        ) : (
          <Art id={id} />
        )}
      </g>
    </svg>
  );
};

/** Light rays behind the art (the classic "burst"). */
export const Burst: React.FC<{ cx: number; cy: number; r: number; color: string }> = ({ cx, cy, r, color }) => (
  <g>
    {Array.from({ length: 18 }, (_, i) => {
      const a0 = (i / 18) * Math.PI * 2;
      const a1 = a0 + Math.PI / 30;
      return (
        <path key={i} fill={color}
          d={`M${cx} ${cy} L${cx + Math.cos(a0) * r} ${cy + Math.sin(a0) * r} L${cx + Math.cos(a1) * r} ${cy + Math.sin(a1) * r} Z`} />
      );
    })}
  </g>
);

/** Staircase + graduation cap: the channel mark. */
export const Mark: React.FC<{ x: number; y: number; size: number }> = ({ x, y, size }) => (
  <svg x={x} y={y} width={size} height={size} viewBox="0 0 100 100">
    <rect x="8" y="70" width="21" height="20" fill="#60A5FA" />
    <rect x="29" y="56" width="21" height="34" fill="#4ADE80" />
    <rect x="50" y="42" width="21" height="48" fill="#FFD43B" />
    <rect x="71" y="28" width="21" height="62" fill="#F472B6" />
    <path d="M8 90 V70 H29 V56 H50 V42 H71 V28 H92 V90 Z" fill="none" stroke="#F5F5F0" strokeWidth="3" strokeLinejoin="round" />
    <path d="M70 15 L81.5 9 L93 15 L81.5 21 Z" fill="#F5F5F0" />
    <path d="M74.5 17.5 V22.5 Q81.5 26.5 88.5 22.5 V17.5 L81.5 21 Z" fill="#F5F5F0" />
    <path d="M81.5 15 L92 17 V23.5" fill="none" stroke="#FFD43B" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);
