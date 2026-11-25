// JSON-driven effect preset registry. Each preset maps (eased progress, context) to a partial
// style contribution; contributions of simultaneous effects are composed in compose.ts.
import React from 'react';
import { random } from 'remotion';
import type { Direction, Effect, EffectPhase, EffectType } from '../../shared/effects';
import type { Box, LessonEvent, Point } from '../../shared/types';
import { catmullRomPath, dashReveal, fmt, handLoopPoints, lighten, penEase, roundedRectPath, sub, withAlpha } from '../draw';
import { backOut, bounceOut, elasticOut, hump, trapezoid } from './easing';
import { bandMask, circleMask, dissolveMask, fbm1, padded, rectMask, revealMask, svgMaskUrl, sweepMask } from './masks';

/** A ghost copy of the element (chromatic aberration, trails, tiles, light sweep...). */
export interface FxCopy {
  dx?: number;
  dy?: number;
  scale?: number;
  rotate?: number;
  /** transform origin (local px), default element centre */
  origin?: Point;
  opacity?: number;
  filter?: string;
  masks?: string[];
  blend?: React.CSSProperties['mixBlendMode'];
  /** when true the copy is rendered above the main element (default) */
  above?: boolean;
  /** do not inherit the main element's preset masks */
  noInherit?: boolean;
}

export interface Contribution {
  opacity?: number;
  tx?: number;
  ty?: number;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  rotate?: number;
  rotateX?: number;
  rotateY?: number;
  skewX?: number;
  skewY?: number;
  filters?: string[];
  masks?: string[];
  copies?: FxCopy[];
  hideMain?: boolean;
  /** SVG elements in local canvas coords, drawn above the element (follow its transform). */
  overlays?: React.ReactNode[];
  /** Nodes drawn above the whole board (spotlight / focus blur). */
  boardOverlays?: React.ReactNode[];
  recolor?: { color: string; amount: number };
  reveal?: { kind: 'typewriter' | 'handwriting' | 'strokeDraw'; p: number };
  /** focusBlur strength 0..1: the scene blurs/dims all other elements */
  focus?: number;
}

export interface FxCtx {
  e: Effect;
  k: number;
  phase: EffectPhase;
  ev: LessonEvent;
  /** un-effected element box (local coords) */
  box: Box;
  center: Point;
  cw: number;
  ch: number;
  seed: string;
  /** resolved element colour */
  baseColor: string;
  /** resolved effect colour (falls back per preset) */
  effColor: string | null;
  /** seconds since the effect started */
  elapsed: number;
  cycle: number;
  fps: number;
  idPrefix: string;
  /** box of another element in this element's local coordinates (null if unknown) */
  targetBox: (id: string) => Box | null;
  /** whether the element draws itself progressively (write, shapes, graphs...) */
  progressive: boolean;
}

export type Preset = (p: number, raw: number, c: FxCtx) => Contribution;

export interface PresetDef {
  fn: Preset;
  /** emphasis presets whose final state persists after the effect ended */
  persist?: boolean;
}

// ------------------------------------------------------------------------------------------ helpers

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function dirVec(d: Direction | null | undefined, fallback: Direction): Point {
  switch (d ?? fallback) {
    case 'left':
      return { x: -1, y: 0 };
    case 'right':
      return { x: 1, y: 0 };
    case 'up':
      return { x: 0, y: -1 };
    case 'down':
      return { x: 0, y: 1 };
    default:
      return dirVec(fallback, 'left');
  }
}

const sweepDir = (d: Direction | null | undefined, fallback: 'left' | 'right' | 'up' | 'down'): 'left' | 'right' | 'up' | 'down' =>
  d === 'left' || d === 'right' || d === 'up' || d === 'down' ? d : fallback;

const glow = (color: string, r: number) => (r > 0.2 ? `drop-shadow(0 0 ${fmt(r)}px ${color})` : '');
const dist = (c: FxCtx, def: number) => (c.e.distance ?? def) * (c.e.distance != null ? 1 : c.k);

/** red / cyan offset copies */
function chroma(amount: number, c: FxCtx, angle = 0): FxCopy[] {
  if (amount < 0.3) return [];
  const dx = Math.cos(angle) * amount;
  const dy = Math.sin(angle) * amount;
  return [
    { dx: -dx, dy: -dy, filter: 'brightness(0.9) sepia(1) saturate(9) hue-rotate(-50deg)', opacity: 0.75, blend: 'screen', above: false },
    { dx, dy, filter: 'brightness(0.9) sepia(1) saturate(9) hue-rotate(140deg)', opacity: 0.75, blend: 'screen', above: false },
  ];
}

/** horizontal slice jitter copies (glitch); main element hidden in the sliced band */
function slices(strength: number, c: FxCtx, frameSeed: string): { copies: FxCopy[]; masks: string[] } {
  if (strength < 0.05) return { copies: [], masks: [] };
  const b = padded(c.box, 10);
  const n = 3 + Math.floor(random(frameSeed + 'n') * 3);
  const copies: FxCopy[] = [];
  let holes = '';
  for (let i = 0; i < n; i++) {
    const y = b.y + random(`${frameSeed}y${i}`) * b.height;
    const h = Math.max(4, random(`${frameSeed}h${i}`) * b.height * 0.22);
    const off = (random(`${frameSeed}o${i}`) * 2 - 1) * 40 * strength * c.k;
    const r: Box = { x: b.x - 200, y, width: b.width + 400, height: h };
    copies.push({ dx: off, masks: [rectMask(c.cw, c.ch, r)], noInherit: true });
    holes += `<rect x='${r.x}' y='${y.toFixed(1)}' width='${r.width}' height='${h.toFixed(1)}' fill='black'/>`;
  }
  const masks = [svgMaskUrl(c.cw, c.ch, `<rect width='${c.cw}' height='${c.ch}' fill='white'/>${holes}`)];
  return { copies, masks };
}

/** tile grid over the element box: copies with masks, positions and per-tile randoms */
function tiles(c: FxCtx, cols: number, rows: number) {
  const b = padded(c.box, 6);
  const out: { rect: Box; cx: number; cy: number; r1: number; r2: number; r3: number }[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const rect = { x: b.x + (b.width * i) / cols, y: b.y + (b.height * j) / rows, width: b.width / cols + 0.8, height: b.height / rows + 0.8 };
      out.push({
        rect,
        cx: rect.x + rect.width / 2,
        cy: rect.y + rect.height / 2,
        r1: random(`${c.seed}t${i}:${j}a`),
        r2: random(`${c.seed}t${i}:${j}b`),
        r3: random(`${c.seed}t${i}:${j}c`),
      });
    }
  }
  return out;
}

function tileGrid(c: FxCtx): [number, number] {
  const aspect = c.box.width / Math.max(1, c.box.height);
  const cols = Math.max(2, Math.min(10, Math.round(Math.sqrt(30 * aspect))));
  const rows = Math.max(2, Math.min(8, Math.round(30 / cols)));
  return [cols, rows];
}

/** point at fraction f around a rounded box perimeter (clockwise from top-left) */
function perimeterPoint(b: Box, f: number): Point {
  const per = 2 * (b.width + b.height);
  let d = (((f % 1) + 1) % 1) * per;
  if (d < b.width) return { x: b.x + d, y: b.y };
  d -= b.width;
  if (d < b.height) return { x: b.x + b.width, y: b.y + d };
  d -= b.height;
  if (d < b.width) return { x: b.x + b.width - d, y: b.y + b.height };
  d -= b.width;
  return { x: b.x, y: b.y + b.height - d };
}

/** smooth polyline through points, sampled by arc length */
function pathSampler(points: Point[]): (f: number) => Point {
  const d = catmullRomPath(points);
  void d;
  // sample the Catmull-Rom spline densely
  const dense: Point[] = [];
  const n = points.length;
  if (n === 0) return () => ({ x: 0, y: 0 });
  if (n === 1) return () => points[0];
  const get = (i: number) => points[Math.max(0, Math.min(n - 1, i))];
  for (let i = 0; i < n - 1; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    for (let s = 0; s < 16; s++) {
      const t = s / 16;
      const t2 = t * t;
      const t3 = t2 * t;
      dense.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  dense.push(points[n - 1]);
  const lens = [0];
  for (let i = 1; i < dense.length; i++) lens.push(lens[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].y - dense[i - 1].y));
  const total = lens[lens.length - 1] || 1;
  return (f: number) => {
    const target = Math.max(0, Math.min(1, f)) * total;
    let lo = 0;
    let hi = lens.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (lens[mid] < target) lo = mid;
      else hi = mid;
    }
    const seg = lens[hi] - lens[lo] || 1;
    const u = (target - lens[lo]) / seg;
    return { x: dense[lo].x + (dense[hi].x - dense[lo].x) * u, y: dense[lo].y + (dense[hi].y - dense[lo].y) * u };
  };
}

const samplerCache = new Map<string, (f: number) => Point>();
function cachedSampler(points: Point[]) {
  const key = JSON.stringify(points);
  let s = samplerCache.get(key);
  if (!s) {
    s = pathSampler(points);
    if (samplerCache.size > 200) samplerCache.clear();
    samplerCache.set(key, s);
  }
  return s;
}

const svgDust = (c: FxCtx, front: Point[], p: number, color: string, count = 26): React.ReactNode[] => {
  const out: React.ReactNode[] = [];
  if (p <= 0 || p >= 1 || !front.length) return out;
  for (let i = 0; i < count; i++) {
    const base = front[Math.floor(random(`${c.seed}dust${i}`) * front.length)];
    const life = (p * 7 + random(`${c.seed}dl${i}`)) % 1;
    const x = base.x + (random(`${c.seed}dx${i}`) - 0.3) * 30 + life * 18;
    const y = base.y + life * 50 + (random(`${c.seed}dy${i}`) - 0.5) * 10;
    const r = 1 + random(`${c.seed}dr${i}`) * 2.2;
    out.push(<circle key={`d${i}`} cx={x} cy={y} r={r} fill={color} opacity={0.55 * (1 - life)} />);
  }
  return out;
};

// ------------------------------------------------------------------------------------------ presets

const entranceReveal = (kind: 'typewriter' | 'handwriting' | 'strokeDraw'): Preset => (p, raw, c) => {
  if (c.progressive) return {}; // the element already draws itself progressively
  return { reveal: { kind, p: raw } };
};

export const PRESETS: Record<EffectType, PresetDef> = {
  // ------------------------------------------------------------------ entrance
  fadeIn: { fn: (p, _r, c) => ({ opacity: lerp(c.e.fromValue ?? 0, c.e.toValue ?? 1, p) }) },
  zoomIn: {
    fn: (p, _r, c) => ({ scale: lerp(c.e.fromValue ?? Math.max(0, 1 - 0.7 * c.k), c.e.toValue ?? 1, p), opacity: Math.min(1, p * 2.5) }),
  },
  slideIn: {
    fn: (p, _r, c) => {
      const v = dirVec(c.e.direction, 'left');
      const d = dist(c, 260) * (1 - p);
      return { tx: v.x * d, ty: v.y * d, opacity: Math.min(1, p * 1.8) };
    },
  },
  popIn: { fn: (_p, r, c) => ({ scale: Math.max(0, backOut(r, 1.70158 * 1.6 * c.k)), opacity: Math.min(1, r * 4) }) },
  bounceIn: {
    fn: (_p, r, c) => {
      const v = dirVec(c.e.direction, 'up');
      const d = dist(c, 220) * (1 - bounceOut(r));
      return { tx: v.x * d, ty: v.y * d, opacity: Math.min(1, r * 4) };
    },
  },
  rotateIn: {
    fn: (p, _r, c) => ({
      rotate: (c.e.fromValue ?? -180 * c.k) * (1 - p) * (c.e.direction === 'clockwise' ? -1 : 1),
      scale: lerp(0.4, 1, p),
      opacity: Math.min(1, p * 1.6),
    }),
  },
  flipIn: { fn: (p, _r, c) => ({ rotateY: (c.e.fromValue ?? 90) * (1 - p), opacity: p > 0.02 ? Math.min(1, p * 3) : 0 }) },
  dropIn: {
    fn: (_p, r, c) => {
      // gravity fall + squash on landing
      const fallEnd = 0.6;
      const d = dist(c, 320);
      if (r < fallEnd) {
        const q = r / fallEnd;
        return { ty: -d * (1 - q * q), opacity: Math.min(1, r * 5) };
      }
      const q = (r - fallEnd) / (1 - fallEnd);
      const squash = Math.sin(q * Math.PI) * 0.12 * c.k * (1 - q);
      return { ty: -Math.abs(Math.sin(q * Math.PI * 2)) * d * 0.08 * (1 - q), scaleX: 1 + squash, scaleY: 1 - squash };
    },
  },
  elasticIn: { fn: (_p, r, c) => ({ scale: Math.max(0, elasticOut(r)) * (c.e.toValue ?? 1), opacity: Math.min(1, r * 4) }) },
  blurReveal: { fn: (p, _r, c) => ({ filters: [`blur(${fmt((c.e.fromValue ?? 18 * c.k) * (1 - p))}px)`], opacity: Math.min(1, p * 1.5) }) },
  maskReveal: {
    fn: (p, _r, c) => {
      const diag = Math.hypot(c.box.width, c.box.height) / 2 + 30;
      return { masks: [circleMask(c.cw, c.ch, c.center.x, c.center.y, diag * p, 30)] };
    },
  },
  wipeIn: { fn: (p, _r, c) => ({ masks: [revealMask(c.cw, c.ch, c.box, p, sweepDir(c.e.direction, 'right'), 40)] }) },
  stretchIn: { fn: (_p, r, c) => ({ scaleX: Math.max(0, backOut(r, 2 * c.k)), scaleY: lerp(1.25, 1, Math.min(1, r * 1.4)), opacity: Math.min(1, r * 3) }) },
  splitReveal: {
    fn: (p, _r, c) => {
      const b = padded(c.box, 8);
      const h = b.height * p;
      const r: Box = { x: b.x - 50, y: c.center.y - h / 2, width: b.width + 100, height: h };
      return { masks: [rectMask(c.cw, c.ch, r)], scaleY: lerp(1.1, 1, p) };
    },
  },
  glowReveal: {
    fn: (p, _r, c) => {
      const col = c.effColor ?? lighten(c.baseColor, 0.4);
      return { opacity: Math.min(1, p * 1.6), filters: [`brightness(${fmt(1 + 1.4 * (1 - p) * c.k)})`, glow(col, 26 * (1 - p) * c.k + 4 * p), glow(col, 10 * (1 - p) * c.k)] };
    },
  },
  glitchIn: {
    fn: (p, raw, c) => {
      const frame = Math.floor(c.elapsed * c.fps);
      const s = (1 - p) * c.k;
      const flick = raw < 1 && random(`${c.seed}f${frame}`) < 0.25 * (1 - raw) ? 0.15 : 1;
      const sl = slices(s, c, `${c.seed}g${frame}`);
      return {
        opacity: Math.min(1, raw * 3) * flick,
        tx: (random(`${c.seed}x${frame}`) * 2 - 1) * 14 * s,
        copies: [...chroma(10 * s, c), ...sl.copies],
        masks: sl.masks,
      };
    },
  },
  typewriter: { fn: entranceReveal('typewriter') },
  handwriting: { fn: entranceReveal('handwriting') },
  strokeDraw: { fn: entranceReveal('strokeDraw') },

  // ------------------------------------------------------------------ emphasis
  glowPulse: {
    fn: (p, _r, c) => {
      const s = hump(p) * c.k;
      const col = c.effColor ?? '#FFD43B';
      return { filters: [glow(col, 6 + 16 * s), glow(col, 3 + 6 * s), `brightness(${fmt(1 + 0.25 * s)})`] };
    },
  },
  pulse: { fn: (p, _r, c) => ({ scale: 1 + (c.e.toValue != null ? c.e.toValue - 1 : 0.1 * c.k) * hump(p) }) },
  bounce: { fn: (_p, r, c) => ({ ty: -dist(c, 34) * Math.abs(Math.sin(Math.PI * 2 * r)) * (1 - r * 0.5), scaleY: 1 + 0.04 * c.k * Math.sin(Math.PI * 4 * r) }) },
  blink: { fn: (_p, r, c) => ({ opacity: Math.sin(r * Math.PI * 4) < 0 ? Math.max(0, 1 - 0.85 * c.k) : 1 }) },
  shake: { fn: (_p, r, c) => ({ tx: dist(c, 14) * Math.sin(r * Math.PI * 2 * 5) * (1 - r) }) },
  wiggle: { fn: (_p, r, c) => ({ rotate: 7 * c.k * Math.sin(r * Math.PI * 2 * 4) * (1 - r) }) },
  flash: {
    fn: (p, _r, c) => {
      const s = hump(p) * c.k;
      return { filters: [`brightness(${fmt(1 + 1.6 * s)})`, glow(c.effColor ?? '#FFFFFF', 22 * s)] };
    },
  },
  spotlight: {
    fn: (_p, r, c) => {
      const a = Math.min(0.85, 0.7 * c.k) * trapezoid(r, 0.15);
      if (a <= 0) return {};
      const b = padded(c.box, 26);
      const rx = b.width / 2 + 20;
      const ry = b.height / 2 + 20;
      const id = `${c.idPrefix}-spot`;
      return {
        boardOverlays: [
          <svg key={id} width={c.cw} height={c.ch} style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }}>
            <defs>
              <radialGradient id={id} gradientUnits="userSpaceOnUse" cx={c.center.x} cy={c.center.y} r={Math.max(rx, ry) * 1.25}>
                <stop offset={0.72} stopColor="black" stopOpacity={0} />
                <stop offset={1} stopColor="black" stopOpacity={a} />
              </radialGradient>
              <mask id={`${id}-m`}>
                <rect width={c.cw} height={c.ch} fill="white" />
                <ellipse cx={c.center.x} cy={c.center.y} rx={rx} ry={ry} fill="black" />
              </mask>
            </defs>
            <rect width={c.cw} height={c.ch} fill="black" opacity={a} mask={`url(#${id}-m)`} />
            <ellipse cx={c.center.x} cy={c.center.y} rx={rx * 1.25} ry={ry * 1.25} fill={`url(#${id})`} />
          </svg>,
        ],
      };
    },
  },
  magnify: { fn: (p, _r, c) => ({ scale: 1 + (c.e.toValue != null ? c.e.toValue - 1 : 0.4 * c.k) * trapezoid(p, 0.25), filters: [glow('rgba(255,255,255,0.35)', 10 * trapezoid(p, 0.25))] }) },
  colorChange: { fn: (p, _r, c) => ({ recolor: { color: c.effColor ?? '#FFD43B', amount: p } }), persist: true },
  neonGlow: {
    fn: (p, _r, c) => {
      const env = trapezoid(p, 0.15) * c.k;
      const frame = Math.floor(c.elapsed * c.fps);
      const flicker = random(`${c.seed}nf${frame}`) < 0.06 ? 0.55 : 1;
      const col = c.effColor ?? '#22D3EE';
      return { filters: [glow(col, 4 * env * flicker), glow(col, 14 * env * flicker), glow(col, 30 * env * flicker)], recolor: { color: lighten(col, 0.55), amount: 0.6 * env } };
    },
  },
  breathingGlow: {
    fn: (_p, r, c) => {
      const s = (0.5 - 0.5 * Math.cos(2 * Math.PI * r)) * c.k;
      const col = c.effColor ?? lighten(c.baseColor, 0.2);
      return { filters: [glow(col, 4 + 16 * s), glow(col, 2 + 4 * s)] };
    },
  },
  scaleEmphasis: { fn: (p, _r, c) => ({ scale: 1 + (c.e.toValue != null ? c.e.toValue - 1 : 0.15 * c.k) * trapezoid(p, 0.3) }) },
  focusBlur: {
    // blurs and dims every OTHER element on the board (applied by the scene)
    fn: (_p, r, c) => ({ focus: trapezoid(r, 0.2) * c.k }),
  },
  lightSweep: {
    fn: (p, _r, c) => {
      if (p <= 0 || p >= 1) return {};
      const b = padded(c.box, 10);
      const w = Math.max(40, b.height * 0.6) * c.k;
      const slant = b.height * 0.6;
      const x = b.x - w - slant + (b.width + 2 * w + 2 * slant) * p;
      const poly = `${fmt(x)},${fmt(b.y)} ${fmt(x + w)},${fmt(b.y)} ${fmt(x + w - slant)},${fmt(b.y + b.height)} ${fmt(x - slant)},${fmt(b.y + b.height)}`;
      return { copies: [{ masks: [bandMask(c.cw, c.ch, poly, w * 0.25)], filter: `brightness(2.6) saturate(0.4) ${glow('rgba(255,255,255,0.8)', 6)}`, opacity: 0.95 }] };
    },
  },
  ripple: {
    fn: (_p, r, c) => {
      const col = c.effColor ?? c.baseColor;
      const base = Math.max(c.box.width, c.box.height) / 2;
      const rings: React.ReactNode[] = [];
      for (let i = 0; i < 3; i++) {
        const q = r * 1.4 - i * 0.2;
        if (q <= 0 || q >= 1) continue;
        const rad = base * (0.6 + 0.9 * q * c.k);
        rings.push(
          <ellipse
            key={`rip${i}`}
            cx={c.center.x}
            cy={c.center.y}
            rx={rad * (c.box.width >= c.box.height ? 1 : 0.85)}
            ry={rad * (c.box.width >= c.box.height ? Math.max(0.45, c.box.height / Math.max(1, c.box.width)) + 0.25 : 1)}
            fill="none"
            stroke={col}
            strokeWidth={4 * (1 - q) + 1}
            opacity={0.8 * (1 - q)}
          />,
        );
      }
      return { overlays: rings };
    },
  },
  floating: { fn: (_p, r, c) => ({ ty: -dist(c, 14) * Math.sin(2 * Math.PI * r), rotate: 1.2 * c.k * Math.sin(2 * Math.PI * r + 1) }) },
  jello: {
    fn: (_p, r, c) => {
      const d = (1 - r) * c.k;
      return { skewX: 12 * d * Math.sin(r * Math.PI * 6), skewY: 4 * d * Math.sin(r * Math.PI * 6 + 0.8), scaleX: 1 + 0.06 * d * Math.sin(r * Math.PI * 6) };
    },
  },
  circleEmphasis: {
    persist: true,
    fn: (p, raw, c) => {
      const pad = 16 * c.k;
      const rx = c.box.width / 2 + pad + c.box.height * 0.18;
      const ry = c.box.height / 2 + pad * 0.8;
      const d = catmullRomPath(handLoopPoints(c.center.x, c.center.y, rx, ry, c.seed));
      const q = penEase(raw);
      if (q <= 0) return {};
      return {
        overlays: [
          <path key="ce" d={d} fill="none" stroke={c.effColor ?? '#FFD43B'} strokeWidth={5 * Math.max(0.6, c.k)} strokeLinecap="round" strokeLinejoin="round" {...dashReveal(q)} />,
        ],
      };
    },
  },
  underlineEmphasis: {
    persist: true,
    fn: (_p, raw, c) => {
      const q = penEase(raw);
      if (q <= 0) return {};
      const sw = 5 * Math.max(0.6, c.k);
      const x1 = c.box.x - sw;
      const x2 = c.box.x + c.box.width + sw;
      const y = c.box.y + c.box.height + sw * 1.6;
      const w = x2 - x1;
      const sag = (random(c.seed + 's') - 0.3) * Math.min(10, w * 0.02);
      const rise = (random(c.seed + 'r') - 0.5) * Math.min(8, w * 0.015);
      const d = `M${fmt(x1)},${fmt(y)} Q${fmt(x1 + w / 2)},${fmt(y + sag)} ${fmt(x2)},${fmt(y + rise)}`;
      return { overlays: [<path key="ue" d={d} fill="none" stroke={c.effColor ?? '#FFD43B'} strokeWidth={sw} strokeLinecap="round" {...dashReveal(q)} />] };
    },
  },
  neonOutline: {
    fn: (p, raw, c) => {
      const col = c.effColor ?? '#22D3EE';
      const env = trapezoid(p, 0.12);
      const b = padded(c.box, 14);
      const d = roundedRectPath(b.x, b.y, b.width, b.height, Math.min(18, b.height / 3));
      const frame = Math.floor(c.elapsed * c.fps);
      const flicker = random(`${c.seed}no${frame}`) < 0.05 ? 0.4 : 1;
      const draw = penEase(sub(raw, 0, 0.35));
      if (env <= 0 || draw <= 0) return {};
      const id = `${c.idPrefix}-neon`;
      return {
        filters: [glow(col, 6 * env * c.k)],
        overlays: [
          <g key="neon" opacity={env * flicker}>
            <defs>
              <filter id={id} x="-20%" y="-50%" width="140%" height="200%">
                <feGaussianBlur stdDeviation={8 * c.k} />
              </filter>
            </defs>
            <path d={d} fill="none" stroke={col} strokeWidth={10} filter={`url(#${id})`} {...dashReveal(draw)} />
            <path d={d} fill="none" stroke={lighten(col, 0.6)} strokeWidth={3} {...dashReveal(draw)} />
          </g>,
        ],
      };
    },
  },
  chromaticAberration: {
    fn: (p, _r, c) => {
      const frame = Math.floor(c.elapsed * c.fps);
      const amt = (6 + 3 * random(`${c.seed}ca${frame}`)) * c.k * trapezoid(p, 0.15);
      return { copies: chroma(amt, c, (random(`${c.seed}cb${Math.floor(frame / 3)}`) - 0.5) * 0.6) };
    },
  },
  energyTrace: {
    fn: (_p, r, c) => {
      const col = c.effColor ?? '#22D3EE';
      const b = padded(c.box, 12);
      const out: React.ReactNode[] = [];
      const id = `${c.idPrefix}-et`;
      const head = r;
      for (let i = 10; i >= 0; i--) {
        const pt = perimeterPoint(b, head - i * 0.012);
        out.push(<circle key={`et${i}`} cx={pt.x} cy={pt.y} r={(6 - i * 0.45) * c.k} fill={i === 0 ? '#FFFFFF' : col} opacity={(1 - i / 11) * 0.9} filter={`url(#${id})`} />);
      }
      return {
        overlays: [
          <g key="energy">
            <defs>
              <filter id={id} x="-200%" y="-200%" width="500%" height="500%">
                <feGaussianBlur stdDeviation={2} result="b" />
                <feMerge>
                  <feMergeNode in="b" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>
            <path d={roundedRectPath(b.x, b.y, b.width, b.height, 0)} fill="none" stroke={col} strokeOpacity={0.25 * hump(r)} strokeWidth={2} />
            {out}
          </g>,
        ],
      };
    },
  },

  // ------------------------------------------------------------------ motion (final state persists)
  move: {
    fn: (p, _r, c) => {
      let dx = 0;
      let dy = 0;
      if (c.e.to) {
        dx = c.e.to.x - c.ev.position.x;
        dy = c.e.to.y - c.ev.position.y;
      } else {
        const v = dirVec(c.e.direction, 'right');
        const d = dist(c, 200);
        dx = v.x * d;
        dy = v.y * d;
      }
      return { tx: dx * p, ty: dy * p };
    },
  },
  followPath: {
    fn: (p, _r, c) => {
      const pts = c.e.path && c.e.path.length >= 2 ? c.e.path : null;
      if (!pts) return {};
      const s = cachedSampler(pts);
      const a = s(p);
      const o = s(0);
      return { tx: a.x - o.x, ty: a.y - o.y };
    },
  },
  orbit: {
    fn: (p, _r, c) => {
      const sign = c.e.direction === 'counterclockwise' ? -1 : 1;
      const tb = c.e.target ? c.targetBox(c.e.target) : null;
      const ang = 2 * Math.PI * p * sign;
      if (tb) {
        const tc = { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 };
        let vx = c.center.x - tc.x;
        let vy = c.center.y - tc.y;
        const len = Math.hypot(vx, vy) || 1;
        const R = c.e.distance ?? len;
        vx = (vx / len) * R;
        vy = (vy / len) * R;
        const rx = vx * Math.cos(ang) - vy * Math.sin(ang);
        const ry = vx * Math.sin(ang) + vy * Math.cos(ang);
        return { tx: tc.x + rx - c.center.x, ty: tc.y + ry - c.center.y };
      }
      const R = c.e.distance ?? 150 * c.k;
      return { tx: R * (Math.cos(ang) - 1), ty: R * Math.sin(ang) };
    },
  },
  circularMotion: {
    fn: (p, _r, c) => {
      const sign = c.e.direction === 'counterclockwise' ? -1 : 1;
      const R = c.e.distance ?? 40 * c.k;
      const tb = c.e.target ? c.targetBox(c.e.target) : null;
      const ang = 2 * Math.PI * p * sign;
      if (tb) {
        const tc = { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 };
        const a0 = Math.atan2(c.center.y - tc.y, c.center.x - tc.x);
        return { tx: tc.x + R * Math.cos(a0 + ang) - c.center.x, ty: tc.y + R * Math.sin(a0 + ang) - c.center.y };
      }
      return { tx: R * (Math.cos(ang) - 1), ty: R * Math.sin(ang) };
    },
  },
  pendulum: {
    fn: (_p, r, c) => {
      const amp = (c.e.toValue ?? 22) * c.k;
      const th = (amp * Math.sin(2 * Math.PI * r) * (1 - 0.35 * r) * Math.PI) / 180;
      // rotate about the top-centre pivot = rotate about centre + compensating translation
      const vx = 0;
      const vy = c.box.height / 2 + (c.e.distance ?? 0);
      const rx = vx * Math.cos(th) - vy * Math.sin(th);
      const ry = vx * Math.sin(th) + vy * Math.cos(th);
      return { rotate: (th * 180) / Math.PI, tx: rx - vx, ty: ry - vy };
    },
  },
  wave: { fn: (_p, r, c) => ({ ty: dist(c, 20) * Math.sin(2 * Math.PI * r), rotate: 3 * c.k * Math.cos(2 * Math.PI * r) }) },
  spring: {
    fn: (_p, r, c) => {
      let dx = 0;
      let dy = 0;
      if (c.e.to) {
        dx = c.e.to.x - c.ev.position.x;
        dy = c.e.to.y - c.ev.position.y;
      } else if (c.e.direction) {
        const v = dirVec(c.e.direction, 'right');
        const d = dist(c, 120);
        dx = v.x * d;
        dy = v.y * d;
      }
      if (dx || dy) {
        const s = r >= 1 ? 1 : 1 - Math.exp(-6 * r) * Math.cos(14 * r);
        return { tx: dx * s, ty: dy * s };
      }
      // in place: springy squash & stretch
      const s = Math.exp(-5 * r) * Math.sin(16 * r) * 0.18 * c.k;
      return { scaleX: 1 + s, scaleY: 1 - s };
    },
  },
  randomShake: {
    fn: (_p, r, c) => {
      if (r >= 1) return {};
      const frame = Math.floor(c.elapsed * c.fps);
      const a = dist(c, 9);
      return { tx: (random(`${c.seed}sx${frame}`) * 2 - 1) * a, ty: (random(`${c.seed}sy${frame}`) * 2 - 1) * a, rotate: (random(`${c.seed}sr${frame}`) * 2 - 1) * 1.5 * c.k };
    },
  },
  followElement: {
    fn: (p, _r, c) => {
      const tb = c.e.target ? c.targetBox(c.e.target) : null;
      if (!tb) return {};
      // end up just above the target, centred
      const goal = { x: tb.x + tb.width / 2, y: tb.y - (c.e.distance ?? 20) - c.box.height / 2 };
      return { tx: (goal.x - c.center.x) * p, ty: (goal.y - c.center.y) * p };
    },
  },
  magnetic: {
    fn: (_p, r, c) => {
      const tb = c.e.target ? c.targetBox(c.e.target) : null;
      if (!tb) return {};
      const tc = { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 };
      const vx = tc.x - c.center.x;
      const vy = tc.y - c.center.y;
      const len = Math.hypot(vx, vy) || 1;
      const ux = vx / len;
      const uy = vy / len;
      // stop at the target's border (half extents) + small gap
      const reach = Math.abs(ux) * (tb.width / 2 + c.box.width / 2) + Math.abs(uy) * (tb.height / 2 + c.box.height / 2);
      const travel = Math.max(0, len - reach - (c.e.distance ?? 12)) * Math.min(1, c.k);
      const s = elasticOut(Math.min(1, r * 1.15));
      return { tx: ux * travel * s, ty: uy * travel * s };
    },
  },
  rotate3d: { fn: (p, _r, c) => ({ rotateY: 360 * p * (c.e.direction === 'counterclockwise' ? -1 : 1) * Math.round(Math.max(1, c.k)), rotateX: 18 * Math.sin(Math.PI * p) }) },
  perspectiveTilt: { fn: (p, _r, c) => ({ rotateX: (c.e.toValue ?? 24) * c.k * p, rotateY: -12 * c.k * p }) },
  flip3d: {
    fn: (p, _r, c) =>
      c.e.direction === 'up' || c.e.direction === 'down'
        ? { rotateX: 360 * p * (c.e.direction === 'up' ? 1 : -1) }
        : { rotateY: 360 * p * (c.e.direction === 'left' ? -1 : 1) },
  },
  motionTrail: { fn: () => ({}) }, // handled by the composer (needs the element's motion at earlier times)

  // ------------------------------------------------------------------ exit (element hidden afterwards)
  fadeOut: { fn: (p, _r, c) => ({ opacity: lerp(c.e.fromValue ?? 1, c.e.toValue ?? 0, p) }) },
  zoomOut: { fn: (p, _r, c) => ({ scale: lerp(1, c.e.toValue ?? 1 + 0.6 * c.k, p), opacity: 1 - p }) },
  slideOut: {
    fn: (p, _r, c) => {
      const v = dirVec(c.e.direction, 'right');
      const d = dist(c, 260) * p;
      return { tx: v.x * d, ty: v.y * d, opacity: 1 - p * p };
    },
  },
  shrink: { fn: (p, _r, c) => ({ scale: lerp(1, c.e.toValue ?? 0, p), opacity: p > 0.92 ? (1 - p) / 0.08 : 1 }) },
  rotateOut: { fn: (p, _r, c) => ({ rotate: (c.e.toValue ?? 180 * c.k) * p * (c.e.direction === 'counterclockwise' ? -1 : 1), scale: lerp(1, 0.4, p), opacity: 1 - p }) },
  flipOut: { fn: (p, _r, c) => ({ rotateY: (c.e.toValue ?? 90) * p, opacity: p > 0.98 ? 0 : 1 - p * 0.3 }) },
  blurOut: { fn: (p, _r, c) => ({ filters: [`blur(${fmt((c.e.toValue ?? 18 * c.k) * p)}px)`], opacity: 1 - p }) },
  dissolve: { fn: (p, _r, c) => ({ masks: [dissolveMask(c.cw, c.ch, c.box, p * 1.08, c.seed)] }) },
  wipeOut: { fn: (p, _r, c) => ({ masks: [sweepMask(c.cw, c.ch, c.box, p, { dir: sweepDir(c.e.direction, 'right'), feather: 14 })] }) },
  glitchOut: {
    fn: (p, raw, c) => {
      const frame = Math.floor(c.elapsed * c.fps);
      const s = p * c.k;
      const flick = random(`${c.seed}f${frame}`) < 0.3 * raw ? 0.2 : 1;
      const sl = slices(s, c, `${c.seed}g${frame}`);
      return {
        opacity: (1 - raw * raw) * flick,
        tx: (random(`${c.seed}x${frame}`) * 2 - 1) * 16 * s,
        scaleY: 1 - 0.6 * Math.max(0, raw - 0.75) * 4,
        copies: [...chroma(12 * s, c), ...sl.copies],
        masks: sl.masks,
      };
    },
  },
  scatter: {
    fn: (p, _r, c) => {
      if (p <= 0) return {};
      const [cols, rows] = tileGrid(c);
      const d = dist(c, 380);
      const copies: FxCopy[] = tiles(c, cols, rows).map((t) => {
        const ang = t.r1 * Math.PI * 2;
        const q = Math.max(0, Math.min(1, (p - t.r3 * 0.25) / 0.75));
        return {
          masks: [rectMask(c.cw, c.ch, t.rect)],
          dx: Math.cos(ang) * d * q * (0.5 + t.r2),
          dy: Math.sin(ang) * d * q * (0.5 + t.r2) + 120 * q * q,
          rotate: (t.r2 - 0.5) * 360 * q,
          origin: { x: t.cx, y: t.cy },
          scale: 1 - 0.5 * q,
          opacity: 1 - q,
        };
      });
      return { hideMain: true, copies };
    },
  },
  explode: {
    fn: (p, _r, c) => {
      if (p <= 0) return {};
      const [cols, rows] = tileGrid(c);
      const d = dist(c, 520);
      const copies: FxCopy[] = tiles(c, cols, rows).map((t) => {
        const vx = t.cx - c.center.x + (t.r1 - 0.5) * 20;
        const vy = t.cy - c.center.y + (t.r2 - 0.5) * 20;
        const len = Math.hypot(vx, vy) || 1;
        const sp = (0.6 + t.r3) * d;
        return {
          masks: [rectMask(c.cw, c.ch, t.rect)],
          dx: (vx / len) * sp * p,
          dy: (vy / len) * sp * p + 160 * p * p,
          rotate: (t.r1 - 0.5) * 540 * p,
          origin: { x: t.cx, y: t.cy },
          scale: 1 + 0.3 * p,
          opacity: 1 - p,
          filter: `brightness(${fmt(1 + 2 * Math.max(0, 0.3 - p) / 0.3)})`,
        };
      });
      const flash = Math.max(0, 1 - p / 0.25);
      return {
        hideMain: true,
        copies,
        overlays: flash > 0
          ? [<ellipse key="flash" cx={c.center.x} cy={c.center.y} rx={c.box.width * 0.6 * (1 + p * 2)} ry={c.box.height * 0.8 * (1 + p * 2)} fill={withAlpha('#FFF3C4', 0.5 * flash)} />]
          : [],
      };
    },
  },
  chalkErase: {
    fn: (p, raw, c) => {
      const dir = sweepDir(c.e.direction, 'right');
      const amp = Math.max(14, Math.min(48, c.box.height * 0.25));
      const mask = sweepMask(c.cw, c.ch, c.box, p, { dir, ragged: amp, seed: c.seed, feather: 3, dust: 60 });
      // dust falling from the eraser edge
      const b = c.box;
      const front: Point[] = [];
      if (dir === 'right' || dir === 'left') {
        const along = -amp - 20 + (b.width + 2 * amp + 40) * p;
        for (let i = 0; i <= 10; i++) {
          const y = b.y + (b.height * i) / 10;
          const x = dir === 'right' ? b.x + along : b.x + b.width - along;
          if (x >= b.x - 10 && x <= b.x + b.width + 10) front.push({ x, y });
        }
      } else {
        const along = -amp - 20 + (b.height + 2 * amp + 40) * p;
        for (let i = 0; i <= 10; i++) {
          const x = b.x + (b.width * i) / 10;
          const y = dir === 'down' ? b.y + along : b.y + b.height - along;
          if (y >= b.y - 10 && y <= b.y + b.height + 10) front.push({ x, y });
        }
      }
      return { masks: [mask], overlays: svgDust(c, front, raw, 'rgba(225,225,215,0.9)') };
    },
  },
  swipeErase: { fn: (p, _r, c) => ({ masks: [sweepMask(c.cw, c.ch, c.box, p, { dir: sweepDir(c.e.direction, 'right') })] }) },
  burnAway: {
    fn: (p, _r, c) => {
      const b = padded(c.box, 10);
      // burn front rising from the bottom with an organic edge
      const amp = Math.max(10, b.height * 0.22);
      const level = b.y + b.height + amp - (b.height + 2 * amp) * p;
      const steps = 40;
      const pts: Point[] = [];
      for (let i = 0; i <= steps; i++) {
        const x = b.x + (b.width * i) / steps;
        pts.push({ x, y: level + fbm1(c.seed + 'burn', i * 0.45 + p * 3) * amp });
      }
      const line = pts.map((q) => `${fmt(q.x)},${fmt(q.y)}`).join(' ');
      const big = 3000;
      const mask = svgMaskUrl(
        c.cw,
        c.ch,
        `<rect width='${c.cw}' height='${c.ch}' fill='white'/><polygon points='${fmt(b.x - 4)},${big} ${line} ${fmt(b.x + b.width + 4)},${big}' fill='black'/>`,
      );
      const bandUp = 14;
      const band = `${pts.map((q) => `${fmt(q.x)},${fmt(q.y - bandUp)}`).join(' ')} ${pts.slice().reverse().map((q) => `${fmt(q.x)},${fmt(q.y + 2)}`).join(' ')}`;
      const embers = pts
        .filter((_, i) => i % 3 === 0)
        .map((q, i) => {
          const life = (p * 5 + random(`${c.seed}em${i}`)) % 1;
          return <circle key={`em${i}`} cx={q.x + (random(`${c.seed}ex${i}`) - 0.5) * 20} cy={q.y - life * 60} r={1.5 + random(`${c.seed}er${i}`) * 2} fill="#FDBA74" opacity={(1 - life) * 0.8} />;
        });
      return {
        masks: [mask],
        copies: p > 0 && p < 1
          ? [{ masks: [mask, bandMask(c.cw, c.ch, band, 3)], filter: `brightness(0) invert(1) sepia(1) saturate(12) hue-rotate(-12deg) ${glow('#FB923C', 6)} ${glow('#F97316', 14)}`, opacity: 1 }]
          : [],
        overlays: p > 0 && p < 1 ? embers : [],
      };
    },
  },
  disintegrate: {
    fn: (p, raw, c) => {
      const dir = sweepDir(c.e.direction, 'right');
      const mask = dissolveMask(c.cw, c.ch, c.box, p * 1.15, c.seed, { sweep: 0.75 });
      // particles drifting away from the dissolving front
      const parts: React.ReactNode[] = [];
      const n = 60;
      const b = c.box;
      for (let i = 0; i < n; i++) {
        const birth = random(`${c.seed}pb${i}`) * 0.85;
        const life = (raw - birth) / 0.4;
        if (life <= 0 || life >= 1) continue;
        const x0 = b.x + (dir === 'left' ? 1 - birth : birth) * b.width;
        const y0 = b.y + random(`${c.seed}py${i}`) * b.height;
        const vx = (dir === 'left' ? -1 : 1) * (40 + random(`${c.seed}pv${i}`) * 80);
        const s = 2 + random(`${c.seed}ps${i}`) * 3;
        parts.push(<rect key={`p${i}`} x={x0 + vx * life} y={y0 - 50 * life} width={s} height={s} fill={c.baseColor} opacity={0.8 * (1 - life)} />);
      }
      return { masks: [mask], overlays: parts };
    },
  },
};

export const effectPreset = (type: EffectType): PresetDef | null => PRESETS[type] ?? null;
