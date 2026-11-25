// Effects library contract - mirror of Effect / EFFECT_PRESETS in backend/app/schema.py. Keep in sync.
import type { Point } from './types';

export type EffectPhase = 'entrance' | 'emphasis' | 'motion' | 'exit';
export type Easing = 'linear' | 'ease' | 'easeIn' | 'easeOut' | 'easeInOut' | 'back' | 'bounce' | 'elastic' | 'spring';
export type Direction = 'left' | 'right' | 'up' | 'down' | 'in' | 'out' | 'clockwise' | 'counterclockwise';
export type Trigger = 'start' | 'afterDraw' | 'narration' | 'time' | 'exit';

/**
 * One entry of an element's effect stack (several can run at once).
 * Starts at trigger time + delay. trigger: start (element start; entrance default),
 * afterDraw (element start + duration; emphasis/motion default), narration (narration start),
 * time (scene time `at`), exit (when the element is removed; exit default).
 * One cycle = `duration`; repeated `repeat` more times (-1 = until exit) with `repeatDelay` gaps.
 */
export interface Effect {
  id?: string | null;
  type: EffectType;
  phase?: EffectPhase | null;
  trigger?: Trigger | null;
  at?: number | null;
  delay: number;
  duration: number;
  easing: Easing;
  intensity: number; // 1 = preset default strength
  direction?: Direction | null;
  distance?: number | null; // px
  repeat: number;
  repeatDelay: number;
  fromValue?: number | null;
  toValue?: number | null;
  color?: string | null;
  to?: Point | null;
  path?: Point[] | null;
  target?: string | null;
  enabled: boolean;
}

export const EFFECT_PRESETS = {
  // entrance
  fadeIn: 'entrance', zoomIn: 'entrance', slideIn: 'entrance', popIn: 'entrance', bounceIn: 'entrance',
  rotateIn: 'entrance', flipIn: 'entrance', dropIn: 'entrance', elasticIn: 'entrance', blurReveal: 'entrance',
  maskReveal: 'entrance', wipeIn: 'entrance', stretchIn: 'entrance', splitReveal: 'entrance',
  glowReveal: 'entrance', glitchIn: 'entrance', typewriter: 'entrance', handwriting: 'entrance', strokeDraw: 'entrance',
  // emphasis
  glowPulse: 'emphasis', pulse: 'emphasis', bounce: 'emphasis', blink: 'emphasis', shake: 'emphasis',
  wiggle: 'emphasis', flash: 'emphasis', spotlight: 'emphasis', magnify: 'emphasis', colorChange: 'emphasis',
  neonGlow: 'emphasis', breathingGlow: 'emphasis', scaleEmphasis: 'emphasis', focusBlur: 'emphasis',
  lightSweep: 'emphasis', ripple: 'emphasis', floating: 'emphasis', jello: 'emphasis',
  circleEmphasis: 'emphasis', underlineEmphasis: 'emphasis', neonOutline: 'emphasis',
  chromaticAberration: 'emphasis', energyTrace: 'emphasis',
  // motion
  move: 'motion', followPath: 'motion', orbit: 'motion', circularMotion: 'motion', pendulum: 'motion',
  wave: 'motion', spring: 'motion', randomShake: 'motion', followElement: 'motion', magnetic: 'motion',
  rotate3d: 'motion', perspectiveTilt: 'motion', flip3d: 'motion', motionTrail: 'motion',
  // exit
  fadeOut: 'exit', zoomOut: 'exit', slideOut: 'exit', shrink: 'exit', rotateOut: 'exit', flipOut: 'exit',
  blurOut: 'exit', dissolve: 'exit', wipeOut: 'exit', glitchOut: 'exit', scatter: 'exit', explode: 'exit',
  chalkErase: 'exit', swipeErase: 'exit', burnAway: 'exit', disintegrate: 'exit',
} as const satisfies Record<string, EffectPhase>;

export type EffectType = keyof typeof EFFECT_PRESETS;

export function effectPhase(e: Pick<Effect, 'type' | 'phase'>): EffectPhase {
  return e.phase ?? EFFECT_PRESETS[e.type];
}

export function effectTrigger(e: Pick<Effect, 'type' | 'phase' | 'trigger'>): Trigger {
  if (e.trigger) return e.trigger;
  const p = effectPhase(e);
  return p === 'entrance' ? 'start' : p === 'exit' ? 'exit' : 'afterDraw';
}

/** Sensible defaults when a user adds an effect from the UI. */
export function newEffect(type: EffectType): Effect {
  const phase = EFFECT_PRESETS[type];
  return {
    type,
    delay: 0,
    duration: phase === 'emphasis' ? 0.8 : phase === 'motion' ? 1.2 : 0.6,
    easing: 'easeOut',
    intensity: 1,
    repeat: phase === 'emphasis' && ['glowPulse', 'breathingGlow', 'floating', 'pulse'].includes(type) ? 2 : 0,
    repeatDelay: 0,
    enabled: true,
  };
}

/** The first-version priorities (shown first in the UI). */
export const PRIORITY_EFFECTS: EffectType[] = [
  'handwriting', 'fadeIn', 'fadeOut', 'slideIn', 'slideOut', 'chalkErase', 'strokeDraw', 'circleEmphasis',
  'zoomIn', 'glowPulse',
];

export const EFFECT_LABELS: Partial<Record<EffectType, string>> = {
  handwriting: 'Handwriting reveal', strokeDraw: 'Stroke draw', chalkErase: 'Chalk erase', glowPulse: 'Glow pulse',
  circleEmphasis: 'Circle emphasis', underlineEmphasis: 'Underline emphasis', colorChange: 'Colour change',
  rotate3d: '3D rotation', flip3d: '3D flip', followPath: 'Follow path', followElement: 'Follow element',
};
