// Deterministic SVG mask images (as CSS mask-image data URIs, in the element's canvas coordinates)
// and value noise used by erase / dissolve / burn / glitch effects.
import { random } from 'remotion';
import type { Box } from '../../shared/types';

const f1 = (n: number) => (Math.round(n * 10) / 10).toString();

/** CSS url() of an SVG mask covering the whole canvas (viewBox = canvas). */
export function svgMaskUrl(cw: number, ch: number, body: string, defs = ''): string {
  // CSS image masks use alpha: convert the luminance drawing (white = visible) to alpha via an SVG <mask>
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${cw}' height='${ch}' viewBox='0 0 ${cw} ${ch}' preserveAspectRatio='none'>` +
    `<defs>${defs}<mask id='lum' maskUnits='userSpaceOnUse' x='0' y='0' width='${cw}' height='${ch}'>${body}</mask></defs>` +
    `<rect width='${cw}' height='${ch}' fill='white' mask='url(#lum)'/></svg>`;
  return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
}

/** Smooth 1-D value noise in [-1,1] (deterministic). */
export function noise1(seed: string, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const a = random(`${seed}:${i}`) * 2 - 1;
  const b = random(`${seed}:${i + 1}`) * 2 - 1;
  const u = f * f * (3 - 2 * f);
  return a + (b - a) * u;
}

/** Fractal noise (2 octaves) in about [-1,1]. */
export const fbm1 = (seed: string, x: number) => noise1(seed, x) * 0.65 + noise1(seed + 'b', x * 2.7) * 0.35;

export const padded = (b: Box, p: number): Box => ({ x: b.x - p, y: b.y - p, width: b.width + 2 * p, height: b.height + 2 * p });

/** Mask hiding the part of `box` swept so far by a vertical front with a ragged edge (left→right). */
export function sweepMask(
  cw: number,
  ch: number,
  box: Box,
  p: number,
  opts: { dir?: 'left' | 'right' | 'up' | 'down'; ragged?: number; seed?: string; feather?: number; dust?: number },
): string {
  const dir = opts.dir ?? 'right';
  const horizontal = dir === 'right' || dir === 'left';
  const amp = opts.ragged ?? 0;
  const seed = opts.seed ?? 'sweep';
  const len = horizontal ? box.width : box.height;
  const across = horizontal ? box.height : box.width;
  // front position along the sweep axis, from before the box to after it
  const travel = len + 2 * amp + 40;
  const front = -amp - 20 + travel * p;
  const steps = Math.max(8, Math.min(80, Math.round(across / 12)));
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (across * i) / steps;
    const off = amp ? fbm1(seed, i * 0.55) * amp : 0;
    const along = front + off;
    let x: number;
    let y: number;
    if (dir === 'right') {
      x = box.x + along;
      y = box.y + a;
    } else if (dir === 'left') {
      x = box.x + box.width - along;
      y = box.y + a;
    } else if (dir === 'down') {
      x = box.x + a;
      y = box.y + along;
    } else {
      x = box.x + a;
      y = box.y + box.height - along;
    }
    pts.push(`${f1(x)},${f1(y)}`);
  }
  const big = 4000;
  let poly: string;
  if (dir === 'right') poly = `${f1(box.x - big)},${f1(box.y - 10)} ${pts.join(' ')} ${f1(box.x - big)},${f1(box.y + box.height + 10)}`;
  else if (dir === 'left') poly = `${f1(box.x + box.width + big)},${f1(box.y - 10)} ${pts.join(' ')} ${f1(box.x + box.width + big)},${f1(box.y + box.height + 10)}`;
  else if (dir === 'down') poly = `${f1(box.x - 10)},${f1(box.y - big)} ${pts.join(' ')} ${f1(box.x + box.width + 10)},${f1(box.y - big)}`;
  else poly = `${f1(box.x - 10)},${f1(box.y + box.height + big)} ${pts.join(' ')} ${f1(box.x + box.width + 10)},${f1(box.y + box.height + big)}`;
  // extend erased polygon over the box ends (top/bottom margins) so nothing is left
  const margin = 30;
  const ext = padded(box, margin);
  const feather = opts.feather ?? 0;
  const defs = feather > 0 ? `<filter id='f' x='-20%' y='-20%' width='140%' height='140%'><feGaussianBlur stdDeviation='${f1(feather)}'/></filter>` : '';
  let dust = '';
  if (opts.dust && opts.dust > 0) {
    // faint chalk residue: speckles left behind the eraser, fading as it moves on
    const n = Math.round(opts.dust);
    for (let i = 0; i < n; i++) {
      const rx = random(`${seed}dx${i}`);
      const ry = random(`${seed}dy${i}`);
      const along = rx * Math.max(0, front);
      const x = dir === 'right' ? box.x + along : dir === 'left' ? box.x + box.width - along : box.x + ry * box.width;
      const y = horizontal ? box.y + ry * box.height : dir === 'down' ? box.y + along : box.y + box.height - along;
      const r = 1 + random(`${seed}dr${i}`) * 2.5;
      const o = 0.35 * (1 - p) * random(`${seed}do${i}`);
      dust += `<circle cx='${f1(x)}' cy='${f1(y)}' r='${f1(r)}' fill='white' opacity='${o.toFixed(2)}'/>`;
    }
  }
  const body =
    `<rect width='${cw}' height='${ch}' fill='white'/>` +
    `<g${feather > 0 ? " filter='url(#f)'" : ''}><clipPath id='c'><rect x='${f1(ext.x)}' y='${f1(ext.y)}' width='${f1(ext.width)}' height='${f1(ext.height)}'/></clipPath>` +
    `<polygon clip-path='url(#c)' points='${poly}' fill='black'/></g>` +
    dust;
  return svgMaskUrl(cw, ch, body, defs);
}

/** Mask revealing `box` progressively (inverse of sweepMask): visible part grows in `dir`. */
export function revealMask(cw: number, ch: number, box: Box, p: number, dir: 'left' | 'right' | 'up' | 'down' = 'right', feather = 24): string {
  const pad = feather + 4;
  const b = padded(box, 6);
  const horizontal = dir === 'right' || dir === 'left';
  const len = (horizontal ? b.width : b.height) + 2 * pad;
  const edge = -pad + len * p;
  const id = 'g';
  let x1 = 0;
  let y1 = 0;
  let x2 = 0;
  let y2 = 0;
  if (dir === 'right') {
    x1 = b.x + edge - feather;
    x2 = b.x + edge;
  } else if (dir === 'left') {
    x1 = b.x + b.width - edge + feather;
    x2 = b.x + b.width - edge;
  } else if (dir === 'down') {
    y1 = b.y + edge - feather;
    y2 = b.y + edge;
  } else {
    y1 = b.y + b.height - edge + feather;
    y2 = b.y + b.height - edge;
  }
  const grad = horizontal
    ? `<linearGradient id='${id}' gradientUnits='userSpaceOnUse' x1='${f1(x1)}' y1='0' x2='${f1(x2)}' y2='0'><stop offset='0' stop-color='white'/><stop offset='1' stop-color='black'/></linearGradient>`
    : `<linearGradient id='${id}' gradientUnits='userSpaceOnUse' x1='0' y1='${f1(y1)}' x2='0' y2='${f1(y2)}'><stop offset='0' stop-color='white'/><stop offset='1' stop-color='black'/></linearGradient>`;
  return svgMaskUrl(cw, ch, `<rect width='${cw}' height='${ch}' fill='url(#${id})'/>`, grad);
}

/** Mask showing only the cells of a noise grid over `box` whose threshold exceeds p (dissolve). */
export function dissolveMask(cw: number, ch: number, box: Box, p: number, seed: string, opts: { sweep?: number; cell?: number } = {}): string {
  const b = padded(box, 8);
  const area = b.width * b.height;
  const cell = opts.cell ?? Math.max(7, Math.sqrt(area / 1400));
  const nx = Math.max(1, Math.ceil(b.width / cell));
  const ny = Math.max(1, Math.ceil(b.height / cell));
  const sweep = opts.sweep ?? 0; // 0 = uniform, 1 = strongly left→right ordered
  let rects = '';
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const r = random(`${seed}:${i}:${j}`);
      const pos = nx > 1 ? i / (nx - 1) : 0;
      const threshold = r * (1 - sweep) + pos * sweep;
      // visible while p < threshold; soft fade near the threshold
      const v = Math.max(0, Math.min(1, (threshold - p) / 0.08 + 0.5));
      if (v <= 0) continue;
      rects += `<rect x='${f1(b.x + i * cell)}' y='${f1(b.y + j * cell)}' width='${f1(cell + 0.6)}' height='${f1(cell + 0.6)}' fill='white'${v < 1 ? ` opacity='${v.toFixed(2)}'` : ''}/>`;
    }
  }
  // everything outside the box stays visible
  const outside = `<path fill-rule='evenodd' fill='white' d='M0,0 H${cw} V${ch} H0 Z M${f1(b.x)},${f1(b.y)} h${f1(nx * cell)} v${f1(ny * cell)} h${f1(-nx * cell)} Z'/>`;
  return svgMaskUrl(cw, ch, outside + rects);
}

/** Mask hiding a box (optionally only its first fraction p, left→right; or fading it). */
export function holeMask(cw: number, ch: number, box: Box, p: number, style: 'wipe' | 'fade'): string {
  // generous horizontal padding: italic glyphs (KaTeX, handwriting) overhang their boxes
  const ph = Math.max(8, box.height * 0.18);
  const b = { x: box.x - ph, y: box.y - 6, width: box.width + 2 * ph, height: box.height + 12 };
  if (style === 'fade') {
    return svgMaskUrl(cw, ch, `<rect width='${cw}' height='${ch}' fill='white'/><rect x='${f1(b.x)}' y='${f1(b.y)}' width='${f1(b.width)}' height='${f1(b.height)}' fill='black' opacity='${p.toFixed(3)}'/>`);
  }
  const feather = 18;
  const edge = b.x - feather + (b.width + feather) * p;
  const defs = `<linearGradient id='g' gradientUnits='userSpaceOnUse' x1='${f1(edge)}' y1='0' x2='${f1(edge + feather)}' y2='0'><stop offset='0' stop-color='black'/><stop offset='1' stop-color='white'/></linearGradient>`;
  return svgMaskUrl(
    cw,
    ch,
    `<rect width='${cw}' height='${ch}' fill='white'/><rect x='${f1(b.x)}' y='${f1(b.y)}' width='${f1(b.width)}' height='${f1(b.height)}' fill='url(#g)'/>`,
    defs,
  );
}

/** Mask showing only a band (e.g. light sweep / burn edge copy): region between two polylines. */
export function bandMask(cw: number, ch: number, polygon: string, blur = 0): string {
  const defs = blur > 0 ? `<filter id='f' x='-50%' y='-50%' width='200%' height='200%'><feGaussianBlur stdDeviation='${f1(blur)}'/></filter>` : '';
  return svgMaskUrl(cw, ch, `<polygon points='${polygon}' fill='white'${blur > 0 ? " filter='url(#f)'" : ''}/>`, defs);
}

/** Mask showing only a rectangle (inclusive) — slices for glitch / tiles. */
export function rectMask(cw: number, ch: number, r: Box): string {
  return svgMaskUrl(cw, ch, `<rect x='${f1(r.x)}' y='${f1(r.y)}' width='${f1(r.width)}' height='${f1(r.height)}' fill='white'/>`);
}

/** Mask showing a centred circle (iris reveal). */
export function circleMask(cw: number, ch: number, cx: number, cy: number, r: number, feather = 20): string {
  const defs = `<radialGradient id='g' gradientUnits='userSpaceOnUse' cx='${f1(cx)}' cy='${f1(cy)}' r='${f1(Math.max(1, r + feather))}'><stop offset='${(Math.max(0, r) / Math.max(1, r + feather)).toFixed(3)}' stop-color='white'/><stop offset='1' stop-color='black'/></radialGradient>`;
  return svgMaskUrl(cw, ch, `<rect width='${cw}' height='${ch}' fill='url(#g)'/>`, defs);
}
