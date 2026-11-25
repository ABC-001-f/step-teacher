// High-level editing commands used by panels, the canvas, the timeline and keyboard shortcuts.
import type { LessonEvent, Point, Scene, Script, SyncMode } from '../shared/types';
import { iterEvents } from '../shared/types';
import { sceneOffsets } from '../shared/timing';
import {
  applyEdit, getEventClipboard, getState, player, select, selectScene, setEventClipboard, toast,
} from './store';
import { allEventIds, cloneEventsWithNewIds, cloneScenesWithNewIds, deleteEventsIn, locateEvent, sceneAtTime, uniqueId, uniqueSceneId, r3 } from './util';
import { eventBox, visibleAt } from './engine';
import type { InsertTemplate } from './factories';

export function currentScript(): Script | null {
  return getState().script;
}

/** Scene at the playhead (falls back to the selected scene / first scene). */
export function sceneAtPlayhead(): { scene: Scene; offset: number } | null {
  const { script, playhead } = getState();
  if (!script || !script.scenes.length) return null;
  const at = sceneAtTime(script, playhead);
  return at ? { scene: at.scene, offset: at.offset } : null;
}

/** A sensible spot for a new object: below the lowest object currently on the board. */
export function insertPosition(): Point {
  const { script, playhead } = getState();
  if (!script) return { x: 160, y: 160 };
  let bottom = 0;
  for (const ev of visibleAt(script, playhead)) {
    const b = eventBox(ev, script);
    if (b) bottom = Math.max(bottom, b.y + b.height);
  }
  let y = bottom ? bottom + 40 : 160;
  if (y > script.canvas.height - 180) y = 160;
  return { x: 160, y: Math.round(y) };
}

/** Insert events into the scene at the playhead. The first starts at the playhead, the rest follow it. */
export function insertEvents(make: (id: (prefix: string) => string, pos: Point) => LessonEvent[], sceneId?: string): string[] {
  const { script, playhead } = getState();
  if (!script) return [];
  const at = sceneAtTime(script, playhead);
  const scene = sceneId ? script.scenes.find((s) => s.id === sceneId) : at?.scene;
  if (!scene) {
    toast('Add a scene first', 'error');
    return [];
  }
  const offset = sceneOffsets(script)[scene.id] ?? 0;
  const rel = r3(Math.max(0, Math.min(playhead - offset, scene.duration)));
  const taken = allEventIds(script);
  const idf = (p: string) => uniqueId(p, taken);
  const evs = make(idf, insertPosition());
  if (!evs.length) return [];
  evs.forEach((ev, i) => {
    ev.origin = 'user';
    ev.edited = true;
    if (i === 0) {
      ev.sync = 'manual';
      ev.start = rel;
    } else if (ev.sync !== 'with') {
      ev.sync = 'after';
      ev.dependsOn = [evs[i - 1].id];
    } else {
      ev.dependsOn = [evs[i - 1].id];
    }
  });
  applyEdit((d) => {
    const sc = d.scenes.find((s) => s.id === scene.id);
    if (sc) sc.events.push(...evs);
  }, { scenes: [scene.id] });
  const ids = evs.map((e) => e.id);
  select(ids);
  // show the result: move the playhead to the end of the inserted animation(s)
  const after = getState().script;
  if (after) {
    const off = sceneOffsets(after)[scene.id] ?? 0;
    let end = 0;
    for (const id of ids) {
      const ev = locateEvent(after, id)?.ev;
      if (ev) end = Math.max(end, ev.start + ev.duration);
    }
    if (end > 0) player.seek(off + end + 0.02);
  }
  return ids;
}

export function insertTemplate(t: InsertTemplate): void {
  const { script, selection } = getState();
  if (!script) return;
  const selEvents = selection.map((id) => locateEvent(script, id)?.ev).filter((e): e is LessonEvent => !!e);
  if (t.needsSelection && !selEvents.length) {
    toast(`Select the object(s) on the board first, then click "${t.label}"`, 'error');
    return;
  }
  const at = getState().playhead;
  const ids = insertEvents((id, pos) => t.make({ script, pos, id, selection: selEvents }));
  if (ids.length) toast(`Added ${t.label.toLowerCase()} at ${fmt(at)}`, 'success', 1800);
}

const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

export function deleteSelection(): void {
  const { selection, script, selectedAudioId } = getState();
  if (!script) return;
  if (selectedAudioId) {
    applyEdit((d) => {
      d.audioTracks = d.audioTracks.filter((a) => a.id !== selectedAudioId);
    });
    toast('Audio track removed');
    return;
  }
  if (!selection.length) return;
  const locked = selection.filter((id) => locateEvent(script, id)?.ev.locked);
  const ids = new Set(selection.filter((id) => !locked.includes(id)));
  if (!ids.size) {
    toast('Selected objects are locked (unlock them in the inspector)', 'error');
    return;
  }
  const n = ids.size;
  applyEdit((d) => deleteEventsIn(d, ids));
  select([]);
  toast(`Deleted ${n} object${n > 1 ? 's' : ''}`);
}

/** Duplicate events right after their originals (same scene), slightly offset on the board. */
export function duplicateEvents(ids: string[], shift: Point = { x: 30, y: 30 }): string[] {
  const { script } = getState();
  if (!script || !ids.length) return [];
  const taken = allEventIds(script);
  const newIds: string[] = [];
  applyEdit((d) => {
    for (const id of ids) {
      const loc = locateEvent(d, id);
      if (!loc) continue;
      const [copy] = cloneEventsWithNewIds([loc.ev], taken);
      copy.origin = 'user';
      copy.edited = true;
      copy.sync = 'manual';
      translateCopy(copy, shift);
      loc.list.splice(loc.index + 1, 0, copy);
      newIds.push(copy.id);
    }
  });
  select(newIds);
  return newIds;
}

function translateCopy(ev: LessonEvent, d: Point) {
  if (!d.x && !d.y) return;
  if (ev.type === 'arrow' || ev.type === 'line') {
    ev.from = { x: ev.from.x + d.x, y: ev.from.y + d.y };
    ev.to = { x: ev.to.x + d.x, y: ev.to.y + d.y };
  } else if (ev.type === 'freehand') {
    ev.points = ev.points.map((p) => ({ x: p.x + d.x, y: p.y + d.y }));
  } else if (ev.type === 'highlight' && ev.box) {
    ev.box = { ...ev.box, x: ev.box.x + d.x, y: ev.box.y + d.y };
  }
  ev.position = { x: ev.position.x + d.x, y: ev.position.y + d.y };
}

export function copySelection(): void {
  const { selection, script } = getState();
  if (!script || !selection.length) return;
  const evs = selection.map((id) => locateEvent(script, id)?.ev).filter((e): e is LessonEvent => !!e);
  setEventClipboard(evs);
  toast(`Copied ${evs.length} object${evs.length > 1 ? 's' : ''}`, 'info', 1500);
}

export function cutSelection(): void {
  copySelection();
  deleteSelection();
}

/** Paste copied events at the playhead in the current scene (new ids; relative timing kept). */
export function pasteEvents(): void {
  const { script, playhead } = getState();
  const clip = getEventClipboard();
  if (!script || !clip.length) {
    if (!clip.length) toast('Nothing to paste - copy objects with Ctrl+C first', 'info');
    return;
  }
  const at = sceneAtTime(script, playhead);
  if (!at) return;
  const rel = Math.max(0, playhead - at.offset);
  const taken = allEventIds(script);
  const copies = cloneEventsWithNewIds(clip, taken);
  const minStart = Math.min(...copies.map((c) => c.start));
  const sceneIds = new Set(iterEvents(at.scene.events).map((e) => e.id));
  const copyIds = new Set(copies.map((c) => c.id));
  for (const c of copies) {
    c.start = r3(rel + (c.start - minStart));
    c.sync = 'manual';
    c.origin = 'user';
    c.edited = true;
    // references to events outside this scene are dropped
    c.dependsOn = c.dependsOn.filter((r) => copyIds.has(r.split('#')[0]) || sceneIds.has(r.split('#')[0]));
    translateCopy(c, { x: 30, y: 30 });
  }
  applyEdit((d) => {
    const sc = d.scenes.find((s) => s.id === at.scene.id);
    if (sc) sc.events.push(...copies);
  }, { scenes: [at.scene.id] });
  select(copies.map((c) => c.id));
  toast(`Pasted ${copies.length} object${copies.length > 1 ? 's' : ''}`, 'info', 1500);
}

export function setSync(ids: string[], sync: SyncMode): void {
  applyEdit((d) => {
    for (const id of ids) {
      const loc = locateEvent(d, id);
      if (!loc) continue;
      loc.ev.sync = sync;
      if (sync === 'after' || sync === 'with') loc.ev.dependsOn = loc.ev.dependsOn.filter((x) => locateEvent(d, x)?.scene.id === loc.scene.id);
    }
  }, { touched: ids });
}

export function moveEventsToScene(ids: string[], sceneId: string): void {
  const { script } = getState();
  if (!script) return;
  applyEdit((d) => {
    const target = d.scenes.find((s) => s.id === sceneId);
    if (!target) return;
    const moved: LessonEvent[] = [];
    for (const id of ids) {
      const loc = locateEvent(d, id);
      if (!loc || loc.scene.id === sceneId) continue;
      const [ev] = loc.list.splice(loc.index, 1);
      ev.dependsOn = [];
      ev.edited = true;
      moved.push(ev);
    }
    target.events.push(...moved);
    // references from the old scene to moved events no longer resolve: drop them
    const movedIds = new Set(moved.map((m) => m.id));
    for (const sc of d.scenes) {
      if (sc.id === sceneId) continue;
      for (const ev of iterEvents(sc.events)) ev.dependsOn = ev.dependsOn.filter((x) => !movedIds.has(x.split('#')[0]));
    }
  }, { touched: ids, scenes: [sceneId] });
  const sc = getState().script?.scenes.find((s) => s.id === sceneId);
  toast(`Moved to "${sc?.title || sceneId}"`);
}

/** Change the colour of the selected events (local instant action). */
export function recolorSelection(color: string): void {
  const { selection } = getState();
  if (!selection.length) {
    toast('Select objects first', 'error');
    return;
  }
  applyEdit((d) => {
    for (const id of selection) {
      const ev = locateEvent(d, id)?.ev;
      if (!ev) continue;
      ev.color = color;
      if (ev.type === 'write' && ev.segments) ev.segments = ev.segments.map((s) => ({ ...s, color }));
      if (ev.type === 'equation' && ev.parts) ev.parts = ev.parts.map((p) => ({ ...p, color }));
    }
  }, { touched: selection });
}

/** Multiply durations, gaps and narration pauses of a scene (slow down ×1.25 / speed up ×0.8). */
export function scaleSceneTiming(sceneId: string, factor: number): void {
  applyEdit((d) => {
    const sc = d.scenes.find((s) => s.id === sceneId);
    if (!sc) return;
    for (const ev of iterEvents(sc.events)) {
      ev.duration = r3(Math.max(0.05, ev.duration * factor));
      ev.gap = r3(Math.min(60, ev.gap * factor));
      if (ev.sync === 'manual') ev.start = r3(ev.start * factor);
      if (ev.exitAt != null) ev.exitAt = r3(ev.exitAt * factor);
      ev.edited = true;
    }
    sc.tail = r3(Math.min(30, sc.tail * factor));
    if (sc.minDuration) sc.minDuration = r3(sc.minDuration * factor);
  }, { scenes: [sceneId] });
  toast(factor > 1 ? 'Scene slowed down (×1.25)' : 'Scene sped up (×0.8)', 'success');
}

/* ------------------------------------------------------------------ scenes */

export function addScene(afterId?: string | null): void {
  const { script } = getState();
  if (!script) return;
  const id = uniqueSceneId(script);
  const scene: Scene = {
    id, title: `Scene ${script.scenes.length + 1}`, events: [], duration: 0, minDuration: 3, tail: 1,
    transition: { type: 'fade', duration: 0.5 }, background: null, notes: null, origin: 'user', edited: true,
  };
  applyEdit((d) => {
    const idx = afterId ? d.scenes.findIndex((s) => s.id === afterId) : -1;
    if (idx >= 0) d.scenes.splice(idx + 1, 0, scene);
    else d.scenes.push(scene);
  });
  selectScene(id);
  seekToScene(id);
}

export function duplicateScene(id: string): void {
  const { script } = getState();
  if (!script) return;
  const sc = script.scenes.find((s) => s.id === id);
  if (!sc) return;
  const [copy] = cloneScenesWithNewIds([sc], script);
  copy.title = `${sc.title} (copy)`;
  copy.origin = 'user';
  copy.edited = true;
  applyEdit((d) => {
    const idx = d.scenes.findIndex((s) => s.id === id);
    d.scenes.splice(idx + 1, 0, copy);
  });
  selectScene(copy.id);
}

export function deleteScene(id: string): void {
  const { script } = getState();
  if (!script) return;
  if (script.scenes.length <= 1) {
    toast('A lesson needs at least one scene', 'error');
    return;
  }
  const sc = script.scenes.find((s) => s.id === id);
  if (!sc || !confirm(`Delete scene "${sc.title || id}" and its ${sc.events.length} objects?`)) return;
  applyEdit((d) => {
    const ids = new Set(iterEvents(sc.events).map((e) => e.id));
    d.scenes = d.scenes.filter((s) => s.id !== id);
    for (const s of d.scenes) for (const ev of iterEvents(s.events)) ev.dependsOn = ev.dependsOn.filter((x) => !ids.has(x.split('#')[0]));
  });
  selectScene(null);
}

export function moveScene(id: string, toIndex: number): void {
  applyEdit((d) => {
    const from = d.scenes.findIndex((s) => s.id === id);
    if (from < 0) return;
    const [sc] = d.scenes.splice(from, 1);
    d.scenes.splice(Math.max(0, Math.min(d.scenes.length, toIndex)), 0, sc);
  });
}

export function seekToScene(id: string): void {
  const { script } = getState();
  if (!script) return;
  const off = sceneOffsets(script)[id];
  if (off != null) player.seek(off + 0.001);
}

export function previewScene(id: string): void {
  const { script } = getState();
  if (!script) return;
  const offs = sceneOffsets(script);
  const sc = script.scenes.find((s) => s.id === id);
  if (!sc) return;
  player.playRange(offs[id], offs[id] + sc.duration);
}

/** Append scenes from another script (template / import) with fresh ids. */
export function appendScenes(scenes: Scene[], palette?: Record<string, string>): void {
  const { script } = getState();
  if (!script) return;
  const copies = cloneScenesWithNewIds(scenes, script);
  applyEdit((d) => {
    d.scenes.push(...copies);
    if (palette) for (const [k, v] of Object.entries(palette)) if (!(k in d.palette)) d.palette[k] = v;
  }, { markEdited: false });
  toast(`Added ${copies.length} scene${copies.length > 1 ? 's' : ''}`, 'success');
}
