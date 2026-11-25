// Single bridge to the video engine (studio/src/video, owned by the video engine).
import type React from 'react';
import { Lesson } from '../video/Lesson';
import { lessonMetadata } from '../video/Root';
import { getEventBox, getTargetBox, resolveAsset } from '../video/layout';
import { visibleIdsAt } from '../video/timeline';
import { loadFont } from '../video/fonts';
import type { Box, LessonEvent, LessonProps, Script } from '../shared/types';
import { iterEvents } from '../shared/types';
import { sceneAtTime, visibleEventsAt } from './util';

export { resolveAsset, lessonMetadata };

/** Lesson component typed loosely for <Player> (its Props generic requires an index signature). */
export const LessonComponent = Lesson as unknown as React.ComponentType<Record<string, unknown>>;

/** Player metadata (output size, fps, duration) exactly as the renderer computes it. */
export function playerMetadata(props: LessonProps) {
  try {
    return lessonMetadata(props);
  } catch {
    return null;
  }
}

/** Event bounding box in canvas coordinates, never throwing. */
export function eventBox(ev: LessonEvent, script: Script): Box | null {
  try {
    const b = getEventBox(ev, script) as Box | null;
    if (!b || !isFinite(b.x) || !isFinite(b.y) || !isFinite(b.width) || !isFinite(b.height)) return null;
    return b;
  } catch {
    return null;
  }
}

export function targetBox(ref: string, script: Script): Box | null {
  try {
    return (getTargetBox(ref, script) as Box | null) ?? null;
  } catch {
    return null;
  }
}

/** Visual events on the board at absolute time t (uses the engine's own visibility rules). */
export function visibleAt(script: Script, t: number): LessonEvent[] {
  const at = sceneAtTime(script, t);
  if (!at) return [];
  try {
    const ids = new Set(visibleIdsAt(at.scene, t - at.offset));
    return iterEvents(at.scene.events).filter((e) => ids.has(e.id));
  } catch {
    return visibleEventsAt(script, t);
  }
}

/** Load every handwriting font the script uses so that write-event boxes are exact. */
export async function preloadScriptFonts(script: Script, apiBase: string): Promise<void> {
  const names = new Set<string>([script.defaults.font]);
  for (const sc of script.scenes) for (const ev of iterEvents(sc.events)) if (ev.type === 'write' && ev.font) names.add(ev.font);
  await Promise.all([...names].map((n) => loadFont(n, apiBase).catch(() => null)));
}
