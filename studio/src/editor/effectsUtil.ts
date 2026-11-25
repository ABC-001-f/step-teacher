// Effect-stack helpers for the editor: descriptions, timing, clipboard, combos.
import type { Effect, EffectPhase, EffectType } from '../shared/effects';
import { EFFECT_LABELS, EFFECT_PRESETS, effectPhase, effectTrigger, newEffect } from '../shared/effects';
import type { LessonEvent, Scene } from '../shared/types';
import { iterEvents } from '../shared/types';
import { refId } from './util';

export const PHASES: EffectPhase[] = ['entrance', 'emphasis', 'motion', 'exit'];
export const PHASE_COLORS: Record<EffectPhase, string> = {
  entrance: '#3fcf8e', emphasis: '#f5b83d', motion: '#4f8cff', exit: '#f26d6d',
};

export const EFFECT_DESCRIPTIONS: Record<EffectType, string> = {
  fadeIn: 'Fades in from transparent', zoomIn: 'Grows in from small', slideIn: 'Slides in from a side', popIn: 'Quick scale-up with overshoot',
  bounceIn: 'Drops in and bounces', rotateIn: 'Spins into place', flipIn: 'Flips in like a card', dropIn: 'Falls in from above',
  elasticIn: 'Springy elastic entrance', blurReveal: 'Comes into focus from a blur', maskReveal: 'Revealed by a moving mask',
  wipeIn: 'Wiped in from one side', stretchIn: 'Stretches in along one axis', splitReveal: 'Two halves slide together',
  glowReveal: 'Appears with a bright glow', glitchIn: 'Digital glitch entrance', typewriter: 'Letters appear one by one',
  handwriting: 'Written stroke by stroke', strokeDraw: 'Outline drawn progressively',
  glowPulse: 'Soft glow that pulses', pulse: 'Gently scales up and down', bounce: 'Hops in place', blink: 'Blinks on and off',
  shake: 'Quick horizontal shake', wiggle: 'Playful rotation wiggle', flash: 'Brief bright flash', spotlight: 'Dims the board around it',
  magnify: 'Zooms in like a magnifier', colorChange: 'Tints to another colour', neonGlow: 'Strong neon glow',
  breathingGlow: 'Slow glow in and out', scaleEmphasis: 'Grows bigger and back', focusBlur: 'Blurs everything else',
  lightSweep: 'Light shine sweeps across', ripple: 'Expanding ripple rings', floating: 'Floats up and down',
  jello: 'Wobbly jelly squash', circleEmphasis: 'Hand-drawn circle around it', underlineEmphasis: 'Hand-drawn underline',
  neonOutline: 'Glowing outline traced around', chromaticAberration: 'RGB split shimmer', energyTrace: 'Energy line runs around it',
  move: 'Moves to a new position', followPath: 'Travels along a drawn path', orbit: 'Circles around a point/element',
  circularMotion: 'Moves in a small circle', pendulum: 'Swings like a pendulum', wave: 'Wavy up-down motion',
  spring: 'Springs toward an offset', randomShake: 'Random jitter motion', followElement: 'Follows another element',
  magnetic: 'Pulled toward another element', rotate3d: '3D rotation in space', perspectiveTilt: 'Tilts in perspective',
  flip3d: 'Full 3D flip', motionTrail: 'Leaves a motion trail',
  fadeOut: 'Fades away', zoomOut: 'Shrinks and fades out', slideOut: 'Slides out to a side', shrink: 'Shrinks to nothing',
  rotateOut: 'Spins out', flipOut: 'Flips away', blurOut: 'Blurs away', dissolve: 'Dissolves into noise', wipeOut: 'Wiped off',
  glitchOut: 'Digital glitch exit', scatter: 'Pieces scatter away', explode: 'Bursts apart', chalkErase: 'Erased like chalk',
  swipeErase: 'Swiped off with an eraser', burnAway: 'Burns away from an edge', disintegrate: 'Crumbles into particles',
};

export const effectLabel = (t: EffectType): string =>
  EFFECT_LABELS[t] ?? t.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).replace(/ 3d/i, ' 3D');

export const ALL_EFFECTS = Object.keys(EFFECT_PRESETS) as EffectType[];

export const usesDirection = (t: EffectType) => /slide|wipe|drop|rotate|orbit|swipe|flip|circular|move|split|stretch|pendulum|spring|scatter|tilt/i.test(t);
export const usesColor = (t: EffectType) => /glow|color|spotlight|neon|circle|underline|flash|energy|sweep|trail|ripple/i.test(t);
export const usesTarget = (t: EffectType) => t === 'followElement' || t === 'magnetic' || t === 'orbit';

let fxCounter = 0;
export function makeEffect(type: EffectType, patch: Partial<Effect> = {}): Effect {
  fxCounter++;
  return { ...newEffect(type), id: `fx_${Date.now().toString(36)}${fxCounter}`, ...patch };
}

/** When an event is removed from the board (scene time), for exit-triggered effects. */
export function exitTime(ev: LessonEvent, scene: Scene): number {
  if (ev.exitAt != null) return ev.exitAt;
  for (const o of iterEvents(scene.events)) {
    if (o.type === 'erase' && o.targets.some((r) => refId(r) === ev.id) && o.start >= ev.start) return o.start;
    if (o.type === 'transition' && o.start > ev.start) return o.start;
  }
  return scene.duration;
}

/** Scene time at which an effect starts (trigger + delay). */
export function effectStart(fx: Effect, ev: LessonEvent, scene: Scene): number {
  const trig = effectTrigger(fx);
  let base = ev.start;
  if (trig === 'afterDraw') base = ev.start + ev.duration;
  else if (trig === 'narration') base = ev.start + (ev.narration?.offset ?? 0);
  else if (trig === 'time') base = fx.at ?? 0;
  else if (trig === 'exit') base = exitTime(ev, scene) - fx.duration;
  return Math.max(0, base + (fx.delay ?? 0));
}

export { effectPhase, effectTrigger };

/* clipboard for copy/paste of effect stacks */
let fxClipboard: Effect[] = [];
export const copyEffects = (fx: Effect[]) => {
  fxClipboard = structuredClone(fx);
};
export const getEffectsClipboard = () => fxClipboard;

export interface Combo { key: string; label: string; make: (ev: LessonEvent, scene: Scene) => { effects: Effect[]; exitAt?: number } }

export const COMBOS: Combo[] = [
  { key: 'writeGlow', label: 'Write + glow', make: () => ({ effects: [makeEffect('handwriting'), makeEffect('glowPulse', { color: 'yellow' })] }) },
  { key: 'popPulse', label: 'Pop & pulse', make: () => ({ effects: [makeEffect('popIn'), makeEffect('pulse')] }) },
  {
    key: 'chalkOut', label: 'Chalk erase out', make: (ev, scene) => {
      const exitAt = ev.exitAt ?? Math.round(Math.max(ev.start + ev.duration + 1, scene.duration - scene.tail) * 100) / 100;
      return { effects: [makeEffect('chalkErase', { trigger: 'exit' })], exitAt };
    },
  },
  { key: 'spotAnswer', label: 'Spotlight answer', make: () => ({ effects: [makeEffect('spotlight', { color: 'green' }), makeEffect('circleEmphasis', { color: 'green' })] }) },
];
