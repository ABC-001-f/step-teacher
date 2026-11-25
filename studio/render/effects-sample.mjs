// Sample lesson exercising the Effects Library (used by test-render.mjs --effects).
// Scene A: stacked effect combos, exits via exitAt / erase / transition, motion paths, orbit, repeat -1,
//          partial erase of an equation part.
// Scene B: a grid of words exercising every preset (entrance → emphasis → motion → exit).

const fx = (type, extra = {}) => ({ type, ...extra });
const M = (ev) => ({ sync: 'manual', ...ev });

export const EFFECT_TIMES = {
  // handy frame times (seconds, absolute) for visual checks
  sceneA: 0,
};

const ENTRANCE = ['popIn', 'bounceIn', 'rotateIn', 'flipIn', 'dropIn', 'elasticIn', 'blurReveal', 'maskReveal', 'wipeIn', 'stretchIn', 'splitReveal', 'glowReveal', 'glitchIn', 'fadeIn', 'zoomIn', 'slideIn'];
const EMPHASIS = ['pulse', 'bounce', 'blink', 'wiggle', 'flash', 'neonGlow', 'breathingGlow', 'jello', 'lightSweep', 'ripple', 'floating', 'underlineEmphasis', 'neonOutline', 'chromaticAberration', 'energyTrace', 'colorChange'];
const MOTION = ['pendulum', 'wave', 'spring', 'randomShake', 'rotate3d', 'perspectiveTilt', 'flip3d', 'circularMotion', 'move', 'magnetic', 'followElement', 'shake', 'magnify', 'scaleEmphasis', 'glowPulse', 'focusBlur'];
const EXIT = ['zoomOut', 'slideOut', 'shrink', 'rotateOut', 'flipOut', 'blurOut', 'wipeOut', 'glitchOut', 'scatter', 'explode', 'swipeErase', 'burnAway', 'disintegrate', 'dissolve', 'fadeOut', 'chalkErase'];
const COLORS = ['white', 'yellow', 'green', 'blue', 'orange', 'pink', 'cyan', 'purple'];

function gridScene() {
  const events = [];
  const cols = 4;
  for (let i = 0; i < 16; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = 150 + col * 440;
    const y = 150 + row * 220;
    const effects = [
      fx(ENTRANCE[i], { duration: 0.9, delay: 0 }),
      fx(EMPHASIS[i], { trigger: 'time', at: 3.2 + (i % 4) * 0.15, duration: EMPHASIS[i] === 'colorChange' ? 0.8 : 1.4, color: EMPHASIS[i] === 'colorChange' ? 'red' : null }),
      fx(MOTION[i], {
        trigger: 'time',
        at: 5.4 + (i % 4) * 0.15,
        duration: 1.6,
        ...(MOTION[i] === 'move' ? { direction: 'right', distance: 120 } : {}),
        ...(MOTION[i] === 'spring' ? { direction: 'down', distance: 60 } : {}),
        ...(MOTION[i] === 'magnetic' || MOTION[i] === 'followElement' ? { target: 'g0' } : {}),
        ...(MOTION[i] === 'focusBlur' ? { duration: 1.2 } : {}),
      }),
      fx(EXIT[i], { trigger: 'time', at: 8.0 + i * 0.12, duration: 1.1 }),
    ];
    events.push(M({
      id: `g${i}`,
      type: 'write',
      start: 0.2 + i * 0.12,
      duration: 0.9,
      position: { x, y },
      fontSize: 64,
      color: COLORS[i % COLORS.length],
      content: ENTRANCE[i],
      effects,
    }));
    // small caption showing the emphasis / motion / exit preset names
    events.push(M({
      id: `gl${i}`,
      type: 'text',
      start: 0.2 + i * 0.12,
      duration: 0.4,
      position: { x, y: y + 92 },
      fontSize: 22,
      color: 'gray',
      content: `${EMPHASIS[i]} · ${MOTION[i]} · ${EXIT[i]}`,
      animation: 'fade',
    }));
  }
  return { id: 'fxB', title: 'Every preset', tail: 0.3, minDuration: 10.6, transition: { type: 'none', duration: 0 }, events };
}

export function effectsSampleScript() {
  const sceneA = {
    id: 'fxA',
    title: 'Effect stacks',
    tail: 0.5,
    minDuration: 11.5,
    transition: { type: 'fade', duration: 0.3 },
    events: [
      M({
        id: 'w1', type: 'write', start: 0, duration: 1.6, position: { x: 140, y: 60 }, fontSize: 84, color: 'yellow', content: 'Effects library',
        effects: [fx('slideIn', { direction: 'left', distance: 320, duration: 1.0 }), fx('glowPulse', { duration: 1.2, repeat: -1, repeatDelay: 0.3, intensity: 0.8 })],
      }),
      M({
        id: 'eq1', type: 'equation', start: 1.0, duration: 2.0, position: { x: 160, y: 230 }, fontSize: 96,
        parts: [{ latex: 'E' }, { latex: '=' }, { latex: 'mc^2', color: 'orange' }],
        effects: [
          fx('glowPulse', { trigger: 'start', duration: 1.0, repeat: 1, color: 'yellow' }),
          fx('scaleEmphasis', { trigger: 'start', duration: 2.0, toValue: 1.15, easing: 'easeInOut' }),
          fx('circleEmphasis', { trigger: 'time', at: 4.0, duration: 0.9, color: 'red' }),
        ],
      }),
      M({
        id: 'w2', type: 'write', start: 0.5, duration: 1.2, position: { x: 1100, y: 90 }, fontSize: 80, color: 'green', content: 'zoom in!', exitAt: 6.0,
        effects: [fx('zoomIn', { duration: 0.8, easing: 'back' }), fx('chalkErase', { duration: 1.4, easing: 'linear' })],
      }),
      M({
        id: 't1', type: 'text', start: 2.0, duration: 0.5, position: { x: 160, y: 420 }, fontSize: 60, color: 'white', content: 'Text revealed by handwriting', animation: 'fade',
        effects: [fx('handwriting', { duration: 1.6, easing: 'linear' }), fx('spotlight', { trigger: 'time', at: 6.6, duration: 1.4 })],
      }),
      M({
        id: 't2', type: 'text', start: 3.0, duration: 0.5, position: { x: 160, y: 520 }, fontSize: 56, color: 'cyan', content: 'typewriter effect...', animation: 'fade',
        effects: [fx('typewriter', { duration: 1.4, easing: 'linear' }), fx('fadeOut', { duration: 0.8 })],
      }),
      M({
        id: 'ar1', type: 'arrow', start: 3.5, duration: 1.0, from: { x: 1000, y: 420 }, to: { x: 1480, y: 580 }, curve: 80, color: 'pink', label: 'shake',
        effects: [fx('strokeDraw', { duration: 1.0 }), fx('shake', { duration: 0.8 })],
      }),
      M({
        id: 'r1', type: 'rectangle', start: 4.0, duration: 0.8, position: { x: 1200, y: 700 }, size: { width: 220, height: 140 }, color: 'purple', fill: 'purple', cornerRadius: 16,
        effects: [fx('orbit', { duration: 3.0, repeat: -1, distance: 90, easing: 'linear' }), fx('motionTrail', { duration: 3.0, repeat: -1 })],
      }),
      M({
        id: 'w3', type: 'write', start: 4.5, duration: 1.0, position: { x: 240, y: 700 }, fontSize: 64, color: 'blue', content: 'follow path',
        effects: [fx('followPath', { duration: 2.5, easing: 'easeInOut', path: [{ x: 240, y: 700 }, { x: 420, y: 620 }, { x: 640, y: 760 }, { x: 860, y: 660 }] })],
      }),
      M({
        id: 'w4', type: 'write', start: 5.0, duration: 1.0, position: { x: 1150, y: 930 }, fontSize: 64, color: 'orange', content: 'dissolve me',
        effects: [fx('dissolve', { duration: 1.2, easing: 'linear' })],
      }),
      M({ id: 'h1', type: 'highlight', start: 5.5, duration: 0.6, target: 'eq1#2', color: 'yellow', alpha: 0.3, padding: 8 }),
      M({ id: 'er1', type: 'erase', start: 7.5, duration: 1.0, targets: ['w4'] }),
      M({ id: 'er2', type: 'erase', start: 8.6, duration: 0.8, targets: ['eq1#2'] }),
      M({ id: 'tr1', type: 'transition', start: 10.0, duration: 0.8, style: 'clear' }),
    ],
  };
  return {
    version: 1,
    title: 'Effects test',
    canvas: { width: 1920, height: 1080, background: '#000000', fps: 30 },
    scenes: [sceneA, gridScene()],
  };
}
