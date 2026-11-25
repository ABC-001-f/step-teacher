// Composer: evaluates every active effect of an element at scene time t and merges the
// contributions (opacities & scales multiply, translations & rotations add, filters / masks /
// copies / overlays concatenate).
import type React from 'react';
import { interpolateColors } from 'remotion';
import type { Box, LessonEvent, Point } from '../../shared/types';
import { resolveColor } from '../../shared/types';
import { itemState, type ItemState, type TimedItem } from '../timeline';
import { applyEasing } from './easing';
import { type Contribution, effectPreset, type FxCopy, type FxCtx } from './registry';
import { cycleState } from './schedule';

export interface ComposedFx {
  opacity: number;
  tx: number;
  ty: number;
  scale: number;
  scaleX: number;
  scaleY: number;
  rotate: number;
  rotateX: number;
  rotateY: number;
  skewX: number;
  skewY: number;
  filters: string[];
  masks: string[];
  copies: FxCopy[];
  hideMain: boolean;
  overlays: React.ReactNode[];
  boardOverlays: React.ReactNode[];
  recolor: { color: string; amount: number }[];
  reveal: Contribution['reveal'] | null;
  /** masks of exit presets: applied to the whole element incl. overlays */
  exitMasks: string[];
  focus: number;
  any: boolean;
}

export const emptyFx = (): ComposedFx => ({
  opacity: 1,
  tx: 0,
  ty: 0,
  scale: 1,
  scaleX: 1,
  scaleY: 1,
  rotate: 0,
  rotateX: 0,
  rotateY: 0,
  skewX: 0,
  skewY: 0,
  filters: [],
  masks: [],
  copies: [],
  hideMain: false,
  overlays: [],
  boardOverlays: [],
  recolor: [],
  reveal: null,
  exitMasks: [],
  focus: 0,
  any: false,
});

function merge(acc: ComposedFx, c: Contribution, exit = false) {
  acc.any = true;
  if (c.focus) acc.focus = Math.max(acc.focus, c.focus);
  if (exit && c.masks) {
    acc.exitMasks.push(...c.masks);
    c = { ...c, masks: undefined };
  }
  if (c.opacity !== undefined) acc.opacity *= Math.max(0, c.opacity);
  if (c.tx) acc.tx += c.tx;
  if (c.ty) acc.ty += c.ty;
  if (c.scale !== undefined) acc.scale *= c.scale;
  if (c.scaleX !== undefined) acc.scaleX *= c.scaleX;
  if (c.scaleY !== undefined) acc.scaleY *= c.scaleY;
  if (c.rotate) acc.rotate += c.rotate;
  if (c.rotateX) acc.rotateX += c.rotateX;
  if (c.rotateY) acc.rotateY += c.rotateY;
  if (c.skewX) acc.skewX += c.skewX;
  if (c.skewY) acc.skewY += c.skewY;
  if (c.filters) acc.filters.push(...c.filters.filter(Boolean));
  if (c.masks) acc.masks.push(...c.masks);
  if (c.copies) acc.copies.push(...c.copies);
  if (c.hideMain) acc.hideMain = true;
  if (c.overlays) acc.overlays.push(...c.overlays);
  if (c.boardOverlays) acc.boardOverlays.push(...c.boardOverlays);
  if (c.recolor && c.recolor.amount > 0) acc.recolor.push(c.recolor);
  if (c.reveal) acc.reveal = c.reveal;
}

export interface FxEnv {
  cw: number;
  ch: number;
  fps: number;
  palette: Record<string, string>;
  idPrefix: string;
  /** un-effected local box of the element */
  box: Box;
  /** box of another element (by id) in this element's local coords at time t */
  targetBox: (id: string, t: number) => Box | null;
}

/** Whether an element draws itself progressively (reveal entrances are then no-ops). */
export function drawsProgressively(ev: LessonEvent): boolean {
  switch (ev.type) {
    case 'text':
      return ev.animation === 'handwriting' || ev.animation === 'typewriter';
    case 'equation':
      return ev.animation === 'write';
    case 'image':
      return false;
    default:
      return true;
  }
}

/** Evaluate and compose all effects of `item` at scene time t. */
export function composeEffects(item: TimedItem, t: number, env: FxEnv, withTrail = true): ComposedFx {
  const acc = emptyFx();
  if (!item.effects.length) return acc;
  const ev = item.ev;
  const center: Point = { x: env.box.x + env.box.width / 2, y: env.box.y + env.box.height / 2 };
  const baseColor = resolveColor(ev.color, env.palette, '#FFFFFF');
  let trail: { k: number; active: number } | null = null;
  for (const se of item.effects) {
    const def = effectPreset(se.eff.type);
    if (!def) continue;
    const cs = cycleState(se, t);
    let raw: number;
    if (cs.state === 'before') {
      if (se.phase !== 'entrance') continue;
      raw = 0;
    } else if (cs.state === 'after') {
      // reveal entrances keep their final state (a text revealed by handwriting stays handwritten)
      if (se.phase === 'entrance' && !['handwriting', 'typewriter', 'strokeDraw'].includes(se.eff.type)) continue;
      if (se.phase === 'emphasis' && !def.persist) continue;
      raw = 1;
    } else {
      raw = cs.raw;
    }
    if (se.eff.type === 'motionTrail') {
      if (cs.state === 'active') trail = { k: se.eff.intensity ?? 1, active: raw };
      continue;
    }
    const p = applyEasing(se.eff.easing, raw);
    const ctx: FxCtx = {
      e: se.eff,
      k: se.eff.intensity ?? 1,
      phase: se.phase,
      ev,
      box: env.box,
      center,
      cw: env.cw,
      ch: env.ch,
      seed: `${ev.id}~${se.index}`,
      baseColor,
      effColor: se.eff.color ? resolveColor(se.eff.color, env.palette, '#FFD43B') : null,
      elapsed: cs.elapsed,
      cycle: cs.cycle,
      fps: env.fps,
      idPrefix: `${env.idPrefix}-fx${se.index}`,
      targetBox: (id) => env.targetBox(id, t),
      progressive: drawsProgressively(ev),
    };
    merge(acc, def.fn(p, raw, ctx), se.phase === 'exit');
  }
  if (trail && withTrail) {
    // ghost copies where the element was a moment ago (motion from effects and move events)
    const now = itemState(item, t);
    for (let i = 1; i <= 5; i++) {
      const tp = Math.max(item.start, t - i * 0.05 * Math.max(0.3, trail.k));
      const past = composeEffects(item, tp, env, false);
      const pastState: ItemState = itemState(item, tp);
      const dx = past.tx + pastState.dx - (acc.tx + now.dx);
      const dy = past.ty + pastState.dy - (acc.ty + now.dy);
      if (Math.abs(dx) + Math.abs(dy) + Math.abs(past.rotate - acc.rotate) < 0.5) continue;
      acc.copies.push({ dx, dy, rotate: past.rotate - acc.rotate, opacity: 0.45 * (1 - i / 6), above: false });
    }
    acc.any = true;
  }
  return acc;
}

/** Copy of an event with its colours tweened towards `to` by `amount` (colorChange / neon). */
export function recolorEvent<E extends LessonEvent>(ev: E, recolors: { color: string; amount: number }[], palette: Record<string, string>): E {
  if (!recolors.length) return ev;
  const mix = (c: string | null | undefined, fallback: string) => {
    let col = resolveColor(c, palette, fallback);
    for (const r of recolors) {
      try {
        col = interpolateColors(Math.max(0, Math.min(1, r.amount)), [0, 1], [col, r.color]);
      } catch {
        col = r.amount >= 0.5 ? r.color : col;
      }
    }
    return col;
  };
  const base = resolveColor(ev.color, palette, '#FFFFFF');
  const out = { ...ev, color: mix(ev.color, '#FFFFFF') } as E & Record<string, unknown>;
  if (ev.type === 'write' && ev.segments) out.segments = ev.segments.map((s) => ({ ...s, color: mix(s.color ?? base, base) }));
  if (ev.type === 'equation' && ev.parts) out.parts = ev.parts.map((p) => ({ ...p, color: mix(p.color ?? base, base) }));
  if (ev.type === 'arrow') out.labelColor = mix(ev.labelColor ?? ev.color, base);
  if (ev.type === 'diagram') out.nodes = ev.nodes.map((n) => (n.color ? { ...n, color: mix(n.color, base) } : n));
  if (ev.type === 'graph') {
    out.axisColor = mix(ev.axisColor, base);
    out.functions = ev.functions.map((f) => ({ ...f, color: mix(f.color, base) }));
  }
  return out as E;
}
