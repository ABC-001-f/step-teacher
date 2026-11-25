// Effect timing: trigger → start time, cycles/repeat, and per-frame cycle progress.
import { EFFECT_PRESETS, type Effect, type EffectPhase, effectPhase, effectTrigger } from '../../shared/effects';
import type { LessonEvent } from '../../shared/types';

export interface ScheduledEffect {
  eff: Effect;
  index: number;
  phase: EffectPhase;
  /** scene time the first cycle starts */
  start: number;
  /** one cycle length */
  dur: number;
  gap: number;
  /** number of cycles (Infinity = until the element is removed) */
  cycles: number;
  /** scene time the last cycle ends (Infinity for endless) */
  end: number;
}

export interface EffectTimingInfo {
  start: number;
  drawEnd: number;
  /** scene time the element is removed (exitAt / erase / transition), null = stays until scene end */
  removal: number | null;
  sceneDuration: number;
}

export const isKnownEffect = (e: Effect | null | undefined): e is Effect =>
  !!e && typeof e.type === 'string' && e.type in EFFECT_PRESETS && e.enabled !== false;

export function activeEffects(ev: LessonEvent): Effect[] {
  return (ev.effects ?? []).filter(isKnownEffect);
}

const totalLength = (dur: number, gap: number, cycles: number) => (Number.isFinite(cycles) ? cycles * dur + (cycles - 1) * gap : Infinity);

function cyclesOf(e: Effect, phase: EffectPhase): number {
  const r = e.repeat ?? 0;
  if (r < 0) return phase === 'exit' || phase === 'entrance' ? 1 : Infinity;
  return 1 + Math.max(0, Math.floor(r));
}

/**
 * Schedules all effects of an element. Returns the scheduled effects plus `hideAt` (scene time
 * after which the element is hidden because of exit effects; null when no exit effect applies).
 * When exit effects exist they replace the default erase/transition animation.
 */
export function scheduleEffects(ev: LessonEvent, info: EffectTimingInfo): { effects: ScheduledEffect[]; hideAt: number | null; exitReplaced: boolean } {
  const list = activeEffects(ev);
  if (!list.length) return { effects: [], hideAt: null, exitReplaced: false };
  const narrStart = info.start + (ev.narration?.offset ?? 0);
  const base = list.map((eff, index) => {
    const phase = effectPhase(eff);
    const dur = Math.max(0.001, eff.duration ?? 0.6);
    const gap = Math.max(0, eff.repeatDelay ?? 0);
    const cycles = cyclesOf(eff, phase);
    return { eff, index, phase, dur, gap, cycles, trigger: effectTrigger(eff) };
  });

  // removal time: default exit, or the earliest start of an exit effect with an explicit trigger
  const exitFx = base.filter((b) => b.phase === 'exit');
  const triggerStart = (trigger: string, eff: Effect, removal: number) => {
    switch (trigger) {
      case 'start':
        return info.start;
      case 'afterDraw':
        return info.drawEnd;
      case 'narration':
        return narrStart;
      case 'time':
        return eff.at ?? info.start;
      case 'exit':
      default:
        return removal;
    }
  };
  let removal = info.removal ?? Infinity;
  for (const b of exitFx) {
    if (b.trigger !== 'exit') removal = Math.min(removal, triggerStart(b.trigger, b.eff, Infinity) + (b.eff.delay ?? 0));
  }
  if (!Number.isFinite(removal) && exitFx.some((b) => b.trigger === 'exit')) {
    // no removal at all: let exit effects finish exactly at the scene end
    const longest = Math.max(...exitFx.filter((b) => b.trigger === 'exit').map((b) => (b.eff.delay ?? 0) + totalLength(b.dur, b.gap, b.cycles)));
    removal = Math.max(info.drawEnd, info.sceneDuration - longest - 0.02);
  }
  const removalFinite = Number.isFinite(removal) ? removal : info.sceneDuration;

  const effects: ScheduledEffect[] = base.map((b) => {
    const start = triggerStart(b.trigger, b.eff, removalFinite) + (b.eff.delay ?? 0);
    return {
      eff: b.eff,
      index: b.index,
      phase: b.phase,
      start,
      dur: b.dur,
      gap: b.gap,
      cycles: b.cycles,
      end: start + totalLength(b.dur, b.gap, b.cycles),
    };
  });
  let hideAt: number | null = null;
  const exits = effects.filter((e) => e.phase === 'exit');
  if (exits.length) hideAt = Math.max(...exits.map((e) => (Number.isFinite(e.end) ? e.end : e.start + e.dur)));
  return { effects, hideAt, exitReplaced: exits.length > 0 };
}

export interface CycleState {
  state: 'before' | 'active' | 'after';
  /** linear progress of the current cycle 0..1 */
  raw: number;
  cycle: number;
  /** seconds since the effect started */
  elapsed: number;
}

export function cycleState(se: ScheduledEffect, t: number): CycleState {
  if (t < se.start) return { state: 'before', raw: 0, cycle: 0, elapsed: 0 };
  const elapsed = t - se.start;
  const period = se.dur + se.gap;
  const cycle = Math.floor(elapsed / period);
  if (cycle >= se.cycles) return { state: 'after', raw: 1, cycle: se.cycles - 1, elapsed };
  const local = elapsed - cycle * period;
  return { state: 'active', raw: Math.min(1, local / se.dur), cycle, elapsed };
}
