// Visibility / timing model of objects on the board.
//
// An object appears at its start, draws over `duration`, then stays until the scene ends,
// `exitAt`, an `erase` event targeting it, or a `transition` event (clears everything that
// started before it in the scene). `move` / `scale` / `fade` events animate transforms and
// persist afterwards. Group children are timed relative to the group start and positioned
// relative to the group position.
import type { LessonEvent, Point, Scene, Script } from '../shared/types';
import { type ScheduledEffect, scheduleEffects } from './effects/schedule';

export const VISUAL_TYPES = new Set<LessonEvent['type']>([
  'write', 'text', 'equation', 'highlight', 'underline', 'circle', 'arrow', 'line', 'rectangle',
  'freehand', 'image', 'graph', 'diagram',
]);

export interface ExitSpec {
  /** Scene time at which the exit animation starts. */
  at: number;
  duration: number;
  style: 'wipe' | 'fade' | 'cut';
  /** 'board' = a transition sweeping the whole board, 'object' = the object's own box. */
  scope: 'object' | 'board';
  by: string | null;
}

export interface TransformAnim {
  kind: 'move' | 'scale' | 'fade';
  start: number;
  duration: number;
  easing: 'linear' | 'ease' | 'spring';
  dx: number;
  dy: number;
  /** scale/opacity target value (absolute) */
  to: number;
  /** value before this animation (filled in by buildSceneTimeline) */
  from: number;
  /** moves: offset accumulated before this animation */
  baseX: number;
  baseY: number;
}

export interface TimedItem {
  ev: LessonEvent;
  sceneId: string;
  /** Scene-relative start (s), including group start. */
  start: number;
  /** Scene-relative end of the draw animation. */
  drawEnd: number;
  /** Accumulated group offset (canvas px). */
  offset: Point;
  /** Ids of enclosing groups (outermost first). */
  ancestors: string[];
  order: number;
  layer: number;
  exit: ExitSpec | null;
  anims: TransformAnim[];
  /** Effect stack, scheduled in scene time. */
  effects: ScheduledEffect[];
  /** Scene time after which exit effects have hidden the element (null = no exit effect). */
  hideAt: number | null;
  /** Erases of a single segment / part ("id#N") of this element. */
  partErases: PartErase[];
}

export interface PartErase {
  part: number;
  at: number;
  duration: number;
  style: 'wipe' | 'fade';
}

export interface SceneTimeline {
  scene: Scene;
  items: TimedItem[];
  /** All events (flattened) with absolute scene-relative start. */
  starts: Record<string, number>;
  duration: number;
}

export interface ItemState {
  visible: boolean;
  /** 0..1 draw progress */
  progress: number;
  dx: number;
  dy: number;
  scale: number;
  opacity: number;
  /** 0..1 progress of the exit animation (0 = not exiting) */
  exitProgress: number;
  exit: ExitSpec | null;
}

export const baseId = (ref: string) => {
  const i = ref.indexOf('#');
  return i >= 0 ? ref.slice(0, i) : ref;
};

export const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

/** Easing used for move/scale/fade. */
export function ease(kind: 'linear' | 'ease' | 'spring', p: number): number {
  p = clamp01(p);
  if (kind === 'linear') return p;
  if (kind === 'spring') {
    if (p >= 1) return 1;
    return 1 - Math.exp(-6.5 * p) * Math.cos(7.5 * p);
  }
  // ease-in-out (cubic)
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
}

const cache = new WeakMap<Scene, SceneTimeline>();

/** Builds (and caches per scene object) the timeline of a retimed scene. */
export function buildSceneTimeline(scene: Scene): SceneTimeline {
  const hit = cache.get(scene);
  if (hit) return hit;
  const items: TimedItem[] = [];
  const starts: Record<string, number> = {};
  const byId: Record<string, LessonEvent> = {};
  const all: { ev: LessonEvent; start: number; offset: Point; ancestors: string[]; layer: number }[] = [];

  const walk = (events: LessonEvent[], base: number, offset: Point, ancestors: string[], layerBase: number) => {
    for (const ev of events) {
      const start = base + (ev.start ?? 0);
      starts[ev.id] = start;
      byId[ev.id] = ev;
      const layer = layerBase + (ev.layer ?? 0);
      all.push({ ev, start, offset, ancestors, layer });
      if (ev.type === 'group') {
        walk(
          ev.children ?? [],
          start,
          { x: offset.x + (ev.position?.x ?? 0), y: offset.y + (ev.position?.y ?? 0) },
          [...ancestors, ev.id],
          layer,
        );
      }
    }
  };
  walk(scene.events ?? [], 0, { x: 0, y: 0 }, [], 0);

  let order = 0;
  for (const a of all) {
    if (!VISUAL_TYPES.has(a.ev.type)) continue;
    items.push({
      ev: a.ev,
      sceneId: scene.id,
      start: a.start,
      drawEnd: a.start + Math.max(0, a.ev.duration ?? 0),
      offset: a.offset,
      ancestors: a.ancestors,
      order: order++,
      layer: a.layer,
      exit: null,
      anims: [],
      effects: [],
      hideAt: null,
      partErases: [],
    });
  }

  const erases = all.filter((a) => a.ev.type === 'erase');
  const transitions = all.filter((a) => a.ev.type === 'transition');
  const transforms = all
    .filter((a) => a.ev.type === 'move' || a.ev.type === 'scale' || a.ev.type === 'fade')
    .sort((p, q) => p.start - q.start);

  for (const item of items) {
    const ids = new Set([item.ev.id, ...item.ancestors]);
    const exits: ExitSpec[] = [];
    if (item.ev.exitAt != null && item.ev.exitAt > item.start) {
      exits.push({ at: item.ev.exitAt, duration: 0, style: 'cut', scope: 'object', by: null });
    }
    for (const e of erases) {
      if (e.ev.type !== 'erase') continue;
      const refs = e.ev.targets ?? [];
      const partial = (item.ev.type === 'write' || item.ev.type === 'equation') && refs.length > 0 &&
        refs.every((t) => baseId(t) !== item.ev.id || t.includes('#'));
      if (partial && e.start >= item.start) {
        for (const t of refs) {
          if (baseId(t) !== item.ev.id) continue;
          const n = parseInt(t.slice(t.indexOf('#') + 1), 10);
          if (Number.isFinite(n)) item.partErases.push({ part: n, at: e.start, duration: Math.max(0, e.ev.duration), style: e.ev.style ?? 'wipe' });
        }
        if (!refs.some((t) => item.ancestors.includes(baseId(t)))) continue;
      }
      const hitTarget = refs.some((t) => (t.includes('#') && baseId(t) === item.ev.id ? false : ids.has(baseId(t))));
      if (hitTarget && e.start >= item.start) {
        exits.push({ at: e.start, duration: Math.max(0, e.ev.duration), style: e.ev.style ?? 'wipe', scope: 'object', by: e.ev.id });
      }
    }
    for (const tr of transitions) {
      if (tr.ev.type !== 'transition') continue;
      if (item.start < tr.start || (item.start === tr.start && all.indexOf(tr) > all.findIndex((x) => x.ev === item.ev))) {
        exits.push({
          at: tr.start,
          duration: Math.max(0, tr.ev.duration),
          style: tr.ev.style === 'fade' ? 'fade' : 'wipe',
          scope: 'board',
          by: tr.ev.id,
        });
      }
    }
    exits.sort((p, q) => p.at - q.at);
    item.exit = exits[0] ?? null;
    const fx = scheduleEffects(item.ev, {
      start: item.start,
      drawEnd: item.drawEnd,
      removal: item.exit ? item.exit.at : null,
      sceneDuration: scene.duration,
    });
    item.effects = fx.effects;
    if (fx.exitReplaced) {
      item.hideAt = fx.hideAt;
      item.exit = null;
    }

    // transform animations
    let curScale = 1;
    let curOpacity = 1;
    let curX = 0;
    let curY = 0;
    for (const t of transforms) {
      const ev = t.ev;
      if (ev.type !== 'move' && ev.type !== 'scale' && ev.type !== 'fade') continue;
      const refs = ev.targets ?? [];
      if (!refs.some((r) => ids.has(baseId(r)))) continue;
      const duration = Math.max(0, ev.duration);
      if (ev.type === 'move') {
        let dx = 0;
        let dy = 0;
        if (ev.to) {
          // `to` is the new position of the FIRST target; every target moves by the same delta
          const first = byId[baseId(refs[0])];
          const fp = first?.position ?? { x: 0, y: 0 };
          dx = ev.to.x - (fp.x + curX);
          dy = ev.to.y - (fp.y + curY);
        } else if (ev.by) {
          dx = ev.by.x;
          dy = ev.by.y;
        }
        item.anims.push({ kind: 'move', start: t.start, duration, easing: ev.easing ?? 'ease', dx, dy, to: 0, from: 0, baseX: curX, baseY: curY });
        curX += dx;
        curY += dy;
      } else if (ev.type === 'scale') {
        item.anims.push({ kind: 'scale', start: t.start, duration, easing: 'ease', dx: 0, dy: 0, to: ev.to, from: curScale, baseX: 0, baseY: 0 });
        curScale = ev.to;
      } else {
        item.anims.push({ kind: 'fade', start: t.start, duration, easing: 'ease', dx: 0, dy: 0, to: ev.to, from: curOpacity, baseX: 0, baseY: 0 });
        curOpacity = ev.to;
      }
    }
  }

  // Highlights that target an object are drawn just beneath it (marker under the ink).
  const orderOf: Record<string, number> = {};
  for (const it of items) orderOf[it.ev.id] = it.order;
  for (const it of items) {
    if (it.ev.type === 'highlight' && it.ev.target) {
      const o = orderOf[baseId(it.ev.target)];
      if (o !== undefined) it.order = o - 0.5;
    }
  }
  items.sort((p, q) => p.layer - q.layer || p.order - q.order);

  const tl: SceneTimeline = { scene, items, starts, duration: scene.duration };
  cache.set(scene, tl);
  return tl;
}

/** State of an item at scene time t (seconds). */
export function itemState(item: TimedItem, t: number): ItemState {
  const hidden: ItemState = { visible: false, progress: 0, dx: 0, dy: 0, scale: 1, opacity: 1, exitProgress: 0, exit: null };
  if (t < item.start) return hidden;
  if (item.hideAt !== null && t >= item.hideAt) return hidden;
  const dur = item.drawEnd - item.start;
  const progress = dur <= 0 ? 1 : clamp01((t - item.start) / dur);
  let exitProgress = 0;
  if (item.exit) {
    if (t >= item.exit.at + item.exit.duration) return hidden;
    if (t >= item.exit.at) {
      if (item.exit.style === 'cut') return hidden;
      exitProgress = item.exit.duration <= 0 ? 1 : clamp01((t - item.exit.at) / item.exit.duration);
    }
  }
  let dx = 0;
  let dy = 0;
  let scale = 1;
  let opacity = 1;
  for (const a of item.anims) {
    if (t < a.start) break;
    const p = a.duration <= 0 ? 1 : ease(a.easing, (t - a.start) / a.duration);
    if (a.kind === 'move') {
      dx = a.baseX + a.dx * p;
      dy = a.baseY + a.dy * p;
    } else if (a.kind === 'scale') {
      scale = a.from + (a.to - a.from) * p;
    } else {
      opacity = a.from + (a.to - a.from) * p;
    }
  }
  return { visible: true, progress, dx, dy, scale, opacity, exitProgress, exit: exitProgress > 0 ? item.exit : null };
}

/** Scene playing at absolute time t (seconds) of a retimed script. */
export function sceneAt(
  script: Script,
  t: number,
): { scene: Scene; index: number; offset: number; localTime: number } | null {
  let acc = 0;
  const scenes = script.scenes ?? [];
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    if (t < acc + s.duration || i === scenes.length - 1) {
      return { scene: s, index: i, offset: acc, localTime: Math.max(0, t - acc) };
    }
    acc += s.duration;
  }
  return null;
}

/** Ids of visual objects visible on the board at scene time t. */
export function visibleIdsAt(scene: Scene, t: number): string[] {
  return buildSceneTimeline(scene)
    .items.filter((it) => itemState(it, t).visible)
    .map((it) => it.ev.id);
}

/** Whether the event (by id) is visible at scene time t. */
export function isVisibleAt(scene: Scene, id: string, t: number): boolean {
  const it = buildSceneTimeline(scene).items.find((x) => x.ev.id === id);
  return it ? itemState(it, t).visible : false;
}
