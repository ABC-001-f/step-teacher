// Pure helpers used across the editor: ids, lookup, reference rewriting, formatting, visibility.
import type { LessonEvent, Scene, Script, Point } from '../shared/types';
import { iterEvents } from '../shared/types';
import { sceneOffsets } from '../shared/timing';

export const r3 = (n: number) => Math.round(n * 1000) / 1000;
export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/* ------------------------------------------------------------------ ids */

export function allEventIds(script: Script): Set<string> {
  const ids = new Set<string>();
  for (const s of script.scenes) for (const ev of iterEvents(s.events)) ids.add(ev.id);
  return ids;
}

export function uniqueId(prefix: string, taken: Set<string>): string {
  const base = prefix.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_\d+$/, '') || 'item';
  let n = 1;
  while (taken.has(`${base}_${n}`)) n++;
  const id = `${base}_${n}`;
  taken.add(id);
  return id;
}

export function uniqueSceneId(script: Script): string {
  const taken = new Set(script.scenes.map((s) => s.id));
  return uniqueId('scene', taken);
}

/* ------------------------------------------------------------------ lookup */

export interface EventLoc {
  scene: Scene;
  sceneIndex: number;
  list: LessonEvent[];
  index: number;
  ev: LessonEvent;
  parent: LessonEvent | null;
}

export function locateEvent(script: Script, id: string): EventLoc | null {
  for (let si = 0; si < script.scenes.length; si++) {
    const scene = script.scenes[si];
    const found = locateIn(scene.events, id, null);
    if (found) return { scene, sceneIndex: si, ...found };
  }
  return null;
}

function locateIn(list: LessonEvent[], id: string, parent: LessonEvent | null): Omit<EventLoc, 'scene' | 'sceneIndex'> | null {
  for (let i = 0; i < list.length; i++) {
    const ev = list[i];
    if (ev.id === id) return { list, index: i, ev, parent };
    if (ev.type === 'group') {
      const f = locateIn(ev.children, id, ev);
      if (f) return f;
    }
  }
  return null;
}

export function findEvent(script: Script, id: string): LessonEvent | null {
  return locateEvent(script, id)?.ev ?? null;
}

export function sceneOfEvent(script: Script, id: string): Scene | null {
  return locateEvent(script, id)?.scene ?? null;
}

/** Absolute (video) start time of an event in seconds. */
export function absStart(script: Script, id: string, offsets = sceneOffsets(script)): number {
  const loc = locateEvent(script, id);
  if (!loc) return 0;
  return (offsets[loc.scene.id] ?? 0) + (loc.parent ? loc.parent.start : 0) + loc.ev.start;
}

export function sceneAtTime(script: Script, t: number): { scene: Scene; index: number; offset: number } | null {
  let acc = 0;
  for (let i = 0; i < script.scenes.length; i++) {
    const s = script.scenes[i];
    if (t < acc + s.duration || i === script.scenes.length - 1) return { scene: s, index: i, offset: acc };
    acc += s.duration;
  }
  return null;
}

export function refId(ref: string): string {
  const i = ref.indexOf('#');
  return i >= 0 ? ref.slice(0, i) : ref;
}

/** Events that are on the board at absolute time t (scene at t, started, not erased/cleared/exited). */
export function visibleEventsAt(script: Script, t: number): LessonEvent[] {
  const at = sceneAtTime(script, t);
  if (!at) return [];
  const rel = t - at.offset;
  const evs = at.scene.events;
  const out: LessonEvent[] = [];
  const NON_VISUAL = new Set(['narration', 'pause', 'erase', 'transition', 'move', 'scale', 'fade']);
  for (const ev of evs) {
    if (NON_VISUAL.has(ev.type)) continue;
    if (ev.start > rel + 1e-6) continue;
    if (ev.exitAt != null && rel >= ev.exitAt) continue;
    let hidden = false;
    for (const other of evs) {
      if (other.start > rel) continue;
      if (other.type === 'transition' && other.start + other.duration <= rel && ev.start < other.start) hidden = true;
      if (
        other.type === 'erase' &&
        other.start + other.duration <= rel &&
        other.targets.some((r) => refId(r) === ev.id && !r.includes('#'))
      )
        hidden = true;
    }
    if (!hidden) out.push(ev);
  }
  return out;
}

/* ------------------------------------------------------------------ references */

/** Rewrite event-id references (dependsOn, targets, target) using `map` (old id -> new id). */
export function remapRefs(ev: LessonEvent, map: Map<string, string>, dropUnknown?: Set<string>): void {
  const rm = (ref: string): string | null => {
    const id = refId(ref);
    const rest = ref.slice(id.length);
    if (map.has(id)) return map.get(id)! + rest;
    if (dropUnknown && !dropUnknown.has(id)) return null;
    return ref;
  };
  ev.dependsOn = ev.dependsOn.map(rm).filter((x): x is string => !!x);
  if ('targets' in ev && Array.isArray(ev.targets)) {
    ev.targets = ev.targets.map(rm).filter((x): x is string => !!x);
  }
  if ((ev.type === 'highlight' || ev.type === 'underline' || ev.type === 'circle') && ev.target) {
    ev.target = rm(ev.target);
  }
  if (ev.type === 'group') ev.children.forEach((c) => remapRefs(c, map, dropUnknown));
}

/** Deep-copy events giving every event (and group child) a fresh unique id; internal refs follow. */
export function cloneEventsWithNewIds(events: LessonEvent[], taken: Set<string>): LessonEvent[] {
  const copies = structuredClone(events);
  const map = new Map<string, string>();
  const assign = (list: LessonEvent[]) => {
    for (const ev of list) {
      const nid = uniqueId(ev.id, taken);
      map.set(ev.id, nid);
      ev.id = nid;
      if (ev.type === 'group') assign(ev.children);
    }
  };
  assign(copies);
  for (const ev of copies) remapRefs(ev, map);
  return copies;
}

/** Deep-copy scenes with new scene ids and event ids (for duplicate/insert-template). */
export function cloneScenesWithNewIds(scenes: Scene[], script: Script): Scene[] {
  const taken = allEventIds(script);
  const sceneTaken = new Set(script.scenes.map((s) => s.id));
  const copies = structuredClone(scenes);
  const map = new Map<string, string>();
  for (const sc of copies) {
    sc.id = uniqueId(sc.id, sceneTaken);
    const assign = (list: LessonEvent[]) => {
      for (const ev of list) {
        const nid = uniqueId(ev.id, taken);
        map.set(ev.id, nid);
        ev.id = nid;
        if (ev.type === 'group') assign(ev.children);
      }
    };
    assign(sc.events);
  }
  for (const sc of copies) for (const ev of sc.events) remapRefs(ev, map);
  return copies;
}

/**
 * Remove events by id and clean up every reference to them. Events whose only targets were
 * removed (erase/move/scale/fade need at least one target) are removed too.
 */
export function deleteEventsIn(script: Script, ids: Set<string>): void {
  let changed = true;
  while (changed) {
    changed = false;
    const prune = (list: LessonEvent[]): LessonEvent[] =>
      list.filter((ev) => {
        if (ids.has(ev.id)) return false;
        if (ev.type === 'group') ev.children = prune(ev.children);
        return true;
      });
    for (const sc of script.scenes) sc.events = prune(sc.events);
    for (const sc of script.scenes) {
      for (const ev of iterEvents(sc.events)) {
        ev.dependsOn = ev.dependsOn.filter((d) => !ids.has(refId(d)));
        if ('targets' in ev && Array.isArray(ev.targets)) {
          ev.targets = ev.targets.filter((r) => !ids.has(refId(r)));
          if (ev.targets.length === 0) {
            ids.add(ev.id);
            changed = true;
          }
        }
        if ((ev.type === 'highlight' || ev.type === 'underline' || ev.type === 'circle') && ev.target && ids.has(refId(ev.target)))
          ev.target = null;
      }
    }
  }
}

/* ------------------------------------------------------------------ geometry helpers */

export function translateEvent(ev: LessonEvent, dx: number, dy: number): void {
  const mv = (p: Point) => ({ x: r1(p.x + dx), y: r1(p.y + dy) });
  switch (ev.type) {
    case 'arrow':
    case 'line':
      ev.from = mv(ev.from);
      ev.to = mv(ev.to);
      break;
    case 'freehand':
      ev.points = ev.points.map(mv);
      break;
    case 'highlight':
      if (ev.box) ev.box = { ...ev.box, x: r1(ev.box.x + dx), y: r1(ev.box.y + dy) };
      else ev.position = mv(ev.position);
      break;
    default:
      ev.position = mv(ev.position);
  }
}

export const r1 = (n: number) => Math.round(n * 10) / 10;

/** Can this event be moved on the canvas? (targeted decorations follow their target) */
export function isCanvasMovable(ev: LessonEvent): boolean {
  if (ev.locked) return false;
  if ((ev.type === 'underline' || ev.type === 'circle' || ev.type === 'highlight') && ev.target) return false;
  return !['narration', 'pause', 'erase', 'transition', 'move', 'scale', 'fade'].includes(ev.type);
}

/* ------------------------------------------------------------------ formatting */

export function fmtTime(sec: number, withMs = false): string {
  if (!isFinite(sec)) sec = 0;
  const neg = sec < 0;
  sec = Math.abs(sec);
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  const ss = withMs ? s.toFixed(2).padStart(5, '0') : Math.floor(s).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${m}:${ss}`;
}

export function toMillis(v: string | number | null | undefined): number {
  if (v == null) return 0;
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  const n = Number(v);
  if (!isNaN(n) && v.trim() !== '') return n < 1e12 ? n * 1000 : n;
  const d = Date.parse(v);
  return isNaN(d) ? 0 : d;
}

export function fmtDate(v: string | number | null | undefined): string {
  const ms = toMillis(v);
  if (!ms) return '';
  const d = new Date(ms);
  const diff = Date.now() - ms;
  if (diff < 60_000) return 'just now';
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)} min ago`;
  if (diff < 86400_000) return `${Math.floor(diff / 3600_000)} h ago`;
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function eventTitle(ev: LessonEvent): string {
  if (ev.label) return ev.label;
  switch (ev.type) {
    case 'write':
    case 'text':
      return ev.content.replace(/\s+/g, ' ').slice(0, 60) || ev.type;
    case 'equation':
      return ev.latex.slice(0, 60) || 'equation';
    case 'arrow':
      return ev.label ? `Arrow: ${ev.label}` : 'Arrow';
    case 'graph':
      return ev.title || `${ev.kind} graph`;
    case 'diagram':
      return `${ev.kind}: ${ev.nodes.map((n) => n.label).filter(Boolean).slice(0, 4).join(', ')}`;
    case 'image':
      return ev.src.split('/').pop() || 'image';
    case 'narration':
      return ev.narration?.text.slice(0, 60) || 'narration';
    default:
      return ev.type;
  }
}

/* ------------------------------------------------------------------ misc */

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function downloadText(filename: string, text: string, mime = 'text/plain'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['checkbox', 'radio', 'range', 'button', 'color', 'file'].includes(type);
  }
  return el.isContentEditable;
}

/**
 * JSON script vs plain steps (mirror of backend steps_parser.looks_like_json / looks_like_steps).
 * A steps line such as "[yellow] 3x = 15" or LaTeX "$\frac{1}{2}$" must not count as JSON.
 */
export function looksLikeJson(text: string): boolean {
  const t = text.trim().replace(/^```[a-zA-Z]*\s*/, '');
  if (/^(\{|\[\s*[{["\]\d-])/.test(t)) return true;
  // AI replies sometimes wrap the JSON in prose: treat as JSON unless it has step markers.
  return !/(\|\||^\s*#\s|^\s*---\s*$)/m.test(t) && t.includes('{');
}

export function imageSize(url: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = url;
    setTimeout(() => resolve(null), 6000);
  });
}
