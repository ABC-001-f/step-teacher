// Easing functions for effects (all map 0..1 → ~0..1, deterministic).
import type { Easing } from '../../shared/effects';

const c01 = (p: number) => (p < 0 ? 0 : p > 1 ? 1 : p);

export const easeInQuad = (p: number) => p * p;
export const easeOutCubic = (p: number) => 1 - Math.pow(1 - p, 3);
export const easeInOutCubic = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);

export function backOut(p: number, s = 1.70158): number {
  const q = p - 1;
  return 1 + (s + 1) * q * q * q + s * q * q;
}

export function bounceOut(p: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (p < 1 / d1) return n1 * p * p;
  if (p < 2 / d1) return n1 * (p -= 1.5 / d1) * p + 0.75;
  if (p < 2.5 / d1) return n1 * (p -= 2.25 / d1) * p + 0.9375;
  return n1 * (p -= 2.625 / d1) * p + 0.984375;
}

export function elasticOut(p: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * p) * Math.sin((p * 10 - 0.75) * c4) + 1;
}

export function springOut(p: number): number {
  if (p >= 1) return 1;
  return 1 - Math.exp(-6.5 * p) * Math.cos(9 * p);
}

export function applyEasing(e: Easing | null | undefined, raw: number): number {
  const p = c01(raw);
  switch (e) {
    case 'linear':
      return p;
    case 'ease':
      return p * p * (3 - 2 * p);
    case 'easeIn':
      return p * p * p;
    case 'easeInOut':
      return easeInOutCubic(p);
    case 'back':
      return backOut(p);
    case 'bounce':
      return bounceOut(p);
    case 'elastic':
      return elasticOut(p);
    case 'spring':
      return springOut(p);
    case 'easeOut':
    default:
      return easeOutCubic(p);
  }
}

/** 0 → 1 → 0 envelope with flat top (fraction `edge` ramps at each side). */
export const trapezoid = (p: number, edge = 0.2) => (p <= 0 || p >= 1 ? 0 : Math.min(1, p / edge, (1 - p) / edge));
/** Smooth hump 0 → 1 → 0. */
export const hump = (p: number) => (p <= 0 || p >= 1 ? 0 : Math.sin(Math.PI * p));
