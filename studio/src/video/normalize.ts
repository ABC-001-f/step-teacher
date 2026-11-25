// Fills schema defaults (mirror of backend/app/schema.py) into a possibly partial script so the
// engine never crashes on missing fields (demo scripts, editor drafts, hand-written test JSON).
import type { LessonEvent, Scene, Script } from '../shared/types';
import { DEFAULT_PALETTE } from '../shared/types';

type Obj = Record<string, unknown>;

const BASE: Obj = {
  label: null,
  start: 0,
  duration: 1,
  sync: 'after',
  dependsOn: [],
  gap: 0.25,
  layer: 0,
  color: 'white',
  opacity: 1,
  rotation: 0,
  scale: 1,
  narration: null,
  fitToNarration: false,
  exitAt: null,
  origin: 'script',
  edited: false,
  locked: false,
};

const TYPE_DEFAULTS: Record<string, Obj> = {
  write: { content: '', segments: null, font: null, fontSize: 72, strokeWidth: 1.5, align: 'left', lineHeight: 1.3 },
  text: { font: null, fontSize: 48, align: 'left', bold: false, maxWidth: null, animation: 'fade' },
  equation: { latex: '', parts: null, fontSize: 64, align: 'left', animation: 'write' },
  erase: { targets: [], style: 'wipe', duration: 0.6 },
  highlight: { target: null, box: null, padding: 12, alpha: 0.3, color: 'yellow', duration: 0.6 },
  underline: { target: null, width: 300, strokeWidth: 5, style: 'straight', color: 'yellow', duration: 0.6 },
  circle: { target: null, radius: null, rx: null, ry: null, padding: 18, strokeWidth: 5, color: 'yellow', duration: 0.8 },
  arrow: { curve: 0, strokeWidth: 5, headSize: 22, doubleHead: false, dashed: false, label: null, labelColor: null, duration: 0.7 },
  line: { strokeWidth: 4, dashed: false, duration: 0.6 },
  rectangle: { size: { width: 300, height: 160 }, strokeWidth: 4, fill: null, cornerRadius: 8, duration: 0.8 },
  freehand: { points: [], strokeWidth: 5, closed: false, duration: 1 },
  image: { sourceUrl: null, credit: null, size: null, fit: 'contain', animation: 'fade', duration: 0.8 },
  graph: {
    kind: 'cartesian', title: null, size: { width: 800, height: 600 }, xRange: [-10, 10], yRange: [-10, 10], grid: true,
    gridStep: null, axisColor: 'white', xLabel: 'x', yLabel: 'y', showTicks: true, functions: [], points: [], series: [],
    shade: [], lines: [], bars: [], duration: 2,
  },
  diagram: { kind: 'generic', nodes: [], edges: [], fontSize: 40, strokeWidth: 4, duration: 2 },
  narration: {},
  pause: {},
  transition: { style: 'clear', duration: 0.6 },
  move: { targets: [], to: null, by: null, easing: 'ease', duration: 0.8 },
  scale: { targets: [], to: 1.2, duration: 0.6 },
  fade: { targets: [], to: 0.3, duration: 0.6 },
  group: { children: [] },
};

const fill = (o: Obj, d: Obj) => {
  for (const [k, v] of Object.entries(d)) {
    if (o[k] === undefined) o[k] = Array.isArray(v) ? [...v] : v && typeof v === 'object' ? { ...(v as Obj) } : v;
  }
};

let autoId = 0;

function normEvent(raw: LessonEvent): LessonEvent {
  const e = raw as unknown as Obj;
  const type = String(e.type);
  fill(e, TYPE_DEFAULTS[type] ?? {});
  fill(e, BASE);
  if (!e.id) e.id = `ev_auto_${++autoId}`;
  if (!e.position) e.position = { x: 160, y: 160 };
  if (typeof e.narration === 'string') e.narration = e.narration.trim() ? { text: e.narration } : null;
  if (typeof e.dependsOn === 'string') e.dependsOn = [e.dependsOn];
  if (typeof e.targets === 'string') e.targets = [e.targets];
  if (!Array.isArray(e.effects)) e.effects = [];
  for (const fx of e.effects as Obj[]) {
    fill(fx, { delay: 0, duration: 0.6, easing: 'easeOut', intensity: 1, repeat: 0, repeatDelay: 0, enabled: true });
  }
  if (type === 'write' && Array.isArray(e.segments) && e.segments.length) {
    e.content = (e.segments as { text: string }[]).map((s) => s.text).join('');
  }
  if (type === 'equation' && Array.isArray(e.parts) && e.parts.length) {
    e.latex = (e.parts as { latex: string }[]).map((p) => p.latex).join(' ');
  }
  if (type === 'graph') {
    for (const f of (e.functions as Obj[]) ?? []) fill(f, { color: 'yellow', label: null, domain: null, strokeWidth: 4 });
    for (const p of (e.points as Obj[]) ?? []) fill(p, { label: null, color: 'white' });
    for (const s of (e.series as Obj[]) ?? []) fill(s, { color: 'blue', label: null, dashed: false, showPoints: true, strokeWidth: 4 });
    for (const s of (e.shade as Obj[]) ?? []) fill(s, { expr2: null, color: 'blue', alpha: 0.25 });
    for (const l of (e.lines as Obj[]) ?? []) fill(l, { x: null, y: null, color: 'gray', dashed: true, label: null });
  }
  if (type === 'diagram') {
    for (const n of (e.nodes as Obj[]) ?? []) fill(n, { label: '', x: 0, y: 0, shape: 'box', color: null, width: null, height: null, fontSize: null });
    for (const ed of (e.edges as Obj[]) ?? []) fill(ed, { label: null, style: 'arrow', color: null });
  }
  if (type === 'group') e.children = ((e.children as LessonEvent[]) ?? []).map(normEvent);
  return e as unknown as LessonEvent;
}

function normScene(raw: Scene, i: number): Scene {
  const s = raw as unknown as Obj;
  fill(s, { title: '', duration: 0, minDuration: null, tail: 1, background: null, notes: null, origin: 'script', edited: false });
  if (!s.id) s.id = `scene_${i + 1}`;
  if (!s.transition) s.transition = { type: 'fade', duration: 0.5 };
  s.events = ((s.events as LessonEvent[]) ?? []).map(normEvent);
  return s as unknown as Scene;
}

/** Returns a deep copy of the script with every schema default filled in. */
export function normalizeScript(input: Script): Script {
  const s = structuredClone(input) as unknown as Obj;
  fill(s, { version: 1, title: 'Untitled lesson', description: null, topic: null, audioTracks: [], duration: 0 });
  s.canvas = { width: 1920, height: 1080, background: '#000000', fps: 30, ...((s.canvas as Obj) ?? {}) };
  s.palette = { ...DEFAULT_PALETTE, ...((s.palette as Obj) ?? {}) };
  s.defaults = {
    font: 'Ink Free', textFont: 'Segoe UI', fontSize: 72, equationFontSize: 64, writeSecondsPerChar: 0.09,
    engine: 'edge', voice: 'en-US-AndrewNeural', rate: 0, ...((s.defaults as Obj) ?? {}),
  };
  s.scenes = ((s.scenes as Scene[]) ?? []).map(normScene);
  for (const t of (s.audioTracks as Obj[]) ?? []) fill(t, { kind: 'music', start: 0, duration: null, volume: 0.15, loop: false, fadeIn: 0, fadeOut: 0 });
  return s as unknown as Script;
}
