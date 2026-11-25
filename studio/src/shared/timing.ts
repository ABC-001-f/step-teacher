// Narration-aware auto-timing - exact mirror of backend/app/timing.py. Keep identical.
import type { GroupEvent, LessonEvent, Scene, Script } from './types';

export const WORDS_PER_SECOND = 2.6;
export const NARRATION_PAD = 0.3;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function estimateSpeechSeconds(text: string, rate = 0): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words === 0) return 0;
  const speed = Math.max(0.25, 1 + rate / 100);
  return r3(words / (WORDS_PER_SECOND * speed) + NARRATION_PAD);
}

export function narrationLength(ev: LessonEvent, defaultRate = 0): number {
  const n = ev.narration;
  if (!n || !n.text.trim()) return 0;
  if (n.audio && n.audioDuration) return n.audioDuration;
  return estimateSpeechSeconds(n.text, n.rate ?? defaultRate);
}

function groupDuration(ev: GroupEvent, defaultRate: number): number {
  let end = 0;
  for (const child of ev.children) {
    if (child.type === 'group') child.duration = groupDuration(child, defaultRate);
    const nl = narrationLength(child, defaultRate);
    const off = child.narration?.offset ?? 0;
    if (child.fitToNarration || child.type === 'narration' || child.type === 'pause') {
      child.duration = Math.max(child.duration, nl + off);
    }
    end = Math.max(end, child.start + child.duration, child.start + off + nl);
  }
  return r3(end);
}

/** Mutates and returns the scene. */
export function retimeScene(scene: Scene, defaultRate = 0): Scene {
  const starts: Record<string, number> = {};
  const stepEnd: Record<string, number> = {};
  let cursor = 0;
  let prevId: string | null = null;

  for (const ev of scene.events) {
    if (ev.type === 'group') ev.duration = groupDuration(ev, defaultRate);
    const nl = narrationLength(ev, defaultRate);
    const offset = ev.narration?.offset ?? 0;
    if (ev.fitToNarration || ev.type === 'narration' || ev.type === 'pause') {
      ev.duration = r3(Math.max(ev.duration, nl + Math.max(offset, 0)));
    }
    let start: number;
    if (ev.sync === 'manual') {
      start = ev.start;
    } else if (ev.sync === 'with') {
      const ref = ev.dependsOn[0] ?? prevId;
      start = (ref ? starts[ref] ?? 0 : 0) + ev.gap;
    } else {
      const deps = ev.dependsOn.filter((d) => d in stepEnd);
      const base = deps.length ? Math.max(...deps.map((d) => stepEnd[d])) : cursor;
      start = base + ev.gap;
    }
    start = r3(Math.max(0, start));
    ev.start = start;
    starts[ev.id] = start;
    const end = Math.max(start + ev.duration, start + offset + nl);
    stepEnd[ev.id] = end;
    cursor = Math.max(cursor, end);
    prevId = ev.id;
  }
  let duration = cursor + scene.tail;
  if (scene.minDuration) duration = Math.max(duration, scene.minDuration);
  scene.duration = r3(Math.max(duration, 0.5));
  return scene;
}

/** Returns a retimed deep copy (does not mutate the input). */
export function retimeScript(input: Script): Script {
  const script: Script = structuredClone(input);
  let total = 0;
  for (const scene of script.scenes) {
    retimeScene(scene, script.defaults.rate);
    total += scene.duration;
  }
  script.duration = r3(total);
  return script;
}

/** Absolute start time of every scene, in seconds. */
export function sceneOffsets(script: Script): Record<string, number> {
  const out: Record<string, number> = {};
  let t = 0;
  for (const s of script.scenes) {
    out[s.id] = r3(t);
    t += s.duration;
  }
  return out;
}

export function totalFrames(script: Script, fps: number): number {
  return Math.max(1, Math.ceil(script.scenes.reduce((a, s) => a + s.duration, 0) * fps));
}
