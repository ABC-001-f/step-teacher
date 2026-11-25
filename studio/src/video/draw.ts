// Small geometry helpers for progressive (pen-like) drawing.
import { random } from 'remotion';
import type { Point } from '../shared/types';

export const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

/** Maps overall progress p into a sub-range [a,b] → 0..1. */
export const sub = (p: number, a: number, b: number) => (b <= a ? (p >= b ? 1 : 0) : clamp01((p - a) / (b - a)));

/** Smooth pen motion: slow start, slow finish. */
export const penEase = (p: number) => {
  p = clamp01(p);
  return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
};

export const easeOutBack = (p: number) => {
  p = clamp01(p);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
};

/** SVG stroke props that reveal the first `p` (0..1) of a path. Use with pathLength={1}. */
export function dashReveal(p: number): { pathLength: number; strokeDasharray: string; strokeDashoffset: number } {
  const q = clamp01(p);
  return { pathLength: 1, strokeDasharray: `${q >= 1 ? 2 : q} 2`, strokeDashoffset: 0 };
}

export const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

/** Smooth path through points (Catmull-Rom → cubic Bézier). */
export function catmullRomPath(points: Point[], closed = false, tension = 0.5): string {
  if (points.length < 2) return '';
  if (points.length === 2) return `M${fmt(points[0].x)},${fmt(points[0].y)} L${fmt(points[1].x)},${fmt(points[1].y)}`;
  const pts = points;
  const n = pts.length;
  const get = (i: number) => {
    if (closed) return pts[(i + n) % n];
    return pts[Math.max(0, Math.min(n - 1, i))];
  };
  let d = `M${fmt(pts[0].x)},${fmt(pts[0].y)}`;
  const segs = closed ? n : n - 1;
  const k = tension / 3 * 2; // 0.5 tension → 1/3 (standard)
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    const c1 = { x: p1.x + (p2.x - p0.x) * k / 2, y: p1.y + (p2.y - p0.y) * k / 2 };
    const c2 = { x: p2.x - (p3.x - p1.x) * k / 2, y: p2.y - (p3.y - p1.y) * k / 2 };
    d += ` C${fmt(c1.x)},${fmt(c1.y)} ${fmt(c2.x)},${fmt(c2.y)} ${fmt(p2.x)},${fmt(p2.y)}`;
  }
  if (closed) d += ' Z';
  return d;
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const lerpPt = (a: Point, b: Point, t: number): Point => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });

/** Point on a quadratic Bézier. */
export function quadAt(a: Point, c: Point, b: Point, t: number): Point {
  const mt = 1 - t;
  return { x: mt * mt * a.x + 2 * mt * t * c.x + t * t * b.x, y: mt * mt * a.y + 2 * mt * t * c.y + t * t * b.y };
}

/** First part [0,t] of a quadratic Bézier (de Casteljau): returns [start, control, end]. */
export function quadSplit(a: Point, c: Point, b: Point, t: number): [Point, Point, Point] {
  const p01 = lerpPt(a, c, t);
  const p12 = lerpPt(c, b, t);
  const end = lerpPt(p01, p12, t);
  return [a, p01, end];
}

/** Approximate arc length of a quadratic Bézier. */
export function quadLength(a: Point, c: Point, b: Point): number {
  let len = 0;
  let prev = a;
  for (let i = 1; i <= 24; i++) {
    const q = quadAt(a, c, b, i / 24);
    len += Math.hypot(q.x - prev.x, q.y - prev.y);
    prev = q;
  }
  return len;
}

/** Parameter t where the arc length fraction `f` is reached (for uniform-speed drawing). */
export function quadTAtFraction(a: Point, c: Point, b: Point, f: number): number {
  if (f <= 0) return 0;
  if (f >= 1) return 1;
  const N = 48;
  const lens = [0];
  let prev = a;
  for (let i = 1; i <= N; i++) {
    const q = quadAt(a, c, b, i / N);
    lens.push(lens[i - 1] + Math.hypot(q.x - prev.x, q.y - prev.y));
    prev = q;
  }
  const target = f * lens[N];
  for (let i = 1; i <= N; i++) {
    if (lens[i] >= target) {
      const seg = lens[i] - lens[i - 1] || 1;
      return (i - 1 + (target - lens[i - 1]) / seg) / N;
    }
  }
  return 1;
}

/** Deterministic jitter in [-1,1]. */
export const jitter = (seed: string) => random(seed) * 2 - 1;

/** Hand-drawn closed loop around a centre: irregular ellipse that overshoots its start. */
export function handLoopPoints(cx: number, cy: number, rx: number, ry: number, seed: string): Point[] {
  const pts: Point[] = [];
  const start = -2.3 + jitter(seed + 'a') * 0.25; // start at top-left
  const overshoot = 0.28 + random(seed + 'o') * 0.12;
  const total = Math.PI * 2 + overshoot;
  const N = 72;
  const ph1 = random(seed + 'p1') * Math.PI * 2;
  const ph2 = random(seed + 'p2') * Math.PI * 2;
  const tilt = jitter(seed + 't') * 0.06;
  for (let i = 0; i <= N; i++) {
    const f = i / N;
    const th = start + total * f;
    const wobble = 1 + 0.035 * Math.sin(2 * th + ph1) + 0.02 * Math.sin(3 * th + ph2);
    const spiral = 0.975 + 0.05 * f; // starts slightly inside, ends slightly outside
    const r = wobble * spiral;
    const x = Math.cos(th) * rx * r;
    const y = Math.sin(th) * ry * r;
    pts.push({ x: cx + x * Math.cos(tilt) - y * Math.sin(tilt), y: cy + x * Math.sin(tilt) + y * Math.cos(tilt) });
  }
  return pts;
}

/** Rounded rectangle path starting at the top-left corner, clockwise. */
export function roundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (rr === 0) return `M${fmt(x)},${fmt(y)} H${fmt(x + w)} V${fmt(y + h)} H${fmt(x)} Z`;
  return [
    `M${fmt(x + rr)},${fmt(y)}`,
    `H${fmt(x + w - rr)}`,
    `A${fmt(rr)},${fmt(rr)} 0 0 1 ${fmt(x + w)},${fmt(y + rr)}`,
    `V${fmt(y + h - rr)}`,
    `A${fmt(rr)},${fmt(rr)} 0 0 1 ${fmt(x + w - rr)},${fmt(y + h)}`,
    `H${fmt(x + rr)}`,
    `A${fmt(rr)},${fmt(rr)} 0 0 1 ${fmt(x)},${fmt(y + h - rr)}`,
    `V${fmt(y + rr)}`,
    `A${fmt(rr)},${fmt(rr)} 0 0 1 ${fmt(x + rr)},${fmt(y)}`,
    'Z',
  ].join(' ');
}

/** Ellipse path starting at the top, clockwise. */
export function ellipsePath(cx: number, cy: number, rx: number, ry: number): string {
  return `M${fmt(cx)},${fmt(cy - ry)} A${fmt(rx)},${fmt(ry)} 0 1 1 ${fmt(cx)},${fmt(cy + ry)} A${fmt(rx)},${fmt(ry)} 0 1 1 ${fmt(cx)},${fmt(cy - ry)}`;
}

/** Open arrow head (two strokes) at `tip` pointing along `dir`. */
export function arrowHeadPath(tip: Point, dir: Point, size: number): string {
  const len = Math.hypot(dir.x, dir.y) || 1;
  const ux = dir.x / len;
  const uy = dir.y / len;
  const ang = 0.45;
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const b1 = { x: tip.x - size * (ux * cos - uy * sin), y: tip.y - size * (uy * cos + ux * sin) };
  const b2 = { x: tip.x - size * (ux * cos + uy * sin), y: tip.y - size * (uy * cos - ux * sin) };
  return `M${fmt(b1.x)},${fmt(b1.y)} L${fmt(tip.x)},${fmt(tip.y)} L${fmt(b2.x)},${fmt(b2.y)}`;
}

/** Filled arrow head triangle. */
export function arrowHeadTriangle(tip: Point, dir: Point, size: number): string {
  const len = Math.hypot(dir.x, dir.y) || 1;
  const ux = dir.x / len;
  const uy = dir.y / len;
  const w = size * 0.5;
  const bx = tip.x - ux * size;
  const by = tip.y - uy * size;
  return `M${fmt(tip.x)},${fmt(tip.y)} L${fmt(bx - uy * w)},${fmt(by + ux * w)} L${fmt(bx + uy * w)},${fmt(by - ux * w)} Z`;
}

/** Lighten a hex colour towards white (for glows). */
export function lighten(hex: string, amount: number): string {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})/i.exec(hex);
  if (!m) return hex;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const f = (v: number) => Math.round(v + (255 - v) * amount);
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

/** Hex colour with alpha → rgba(). Non-hex colours are returned as-is. */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}
