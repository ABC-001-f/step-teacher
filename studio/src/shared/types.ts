// Lesson script types - TypeScript mirror of backend/app/schema.py. Keep in sync.
// Coordinates are canvas pixels (default 1920x1080). Times are seconds.
// Event `start` is relative to its scene start.

import type { Effect } from './effects';
export type { Effect } from './effects';

export type SyncMode = 'after' | 'with' | 'manual';
export type Align = 'left' | 'center' | 'right';

export interface Point { x: number; y: number }
export interface Size { width: number; height: number }
export interface Box { x: number; y: number; width: number; height: number }

export interface Narration {
  text: string;
  audio?: string | null; // project-relative path e.g. "audio/event_1_ab12cd34.mp3"
  audioDuration?: number | null; // measured audio length (s)
  offset?: number; // seconds after event start
  engine?: string | null;
  voice?: string | null;
  rate?: number | null; // percent, 0 = normal
  sourceHash?: string | null;
  imported?: boolean;
}

export interface EventBase {
  id: string;
  type: EventType;
  label?: string | null;
  start: number;
  duration: number;
  sync: SyncMode;
  dependsOn: string[];
  gap: number;
  layer: number;
  position: Point;
  color: string; // hex or palette name
  opacity: number;
  rotation: number;
  scale: number;
  narration?: Narration | null;
  fitToNarration: boolean;
  exitAt?: number | null;
  /** Effect stack (see shared/effects.ts). May be missing in old scripts - treat as []. */
  effects?: Effect[];
  origin: 'script' | 'user';
  edited: boolean;
  locked: boolean;
}

export interface Segment { text: string; color?: string | null }
export interface EquationPart { latex: string; color?: string | null }

export interface WriteEvent extends EventBase {
  type: 'write';
  content: string;
  segments?: Segment[] | null;
  font?: string | null;
  fontSize: number;
  strokeWidth: number;
  align: Align;
  lineHeight: number;
}
export interface TextEvent extends EventBase {
  type: 'text';
  content: string;
  font?: string | null;
  fontSize: number;
  align: Align;
  bold: boolean;
  maxWidth?: number | null;
  animation: 'fade' | 'typewriter' | 'handwriting' | 'wipe' | 'none';
}
export interface EquationEvent extends EventBase {
  type: 'equation';
  latex: string;
  parts?: EquationPart[] | null;
  fontSize: number;
  align: Align;
  animation: 'write' | 'fade' | 'none';
}
export interface EraseEvent extends EventBase { type: 'erase'; targets: string[]; style: 'wipe' | 'fade' }
export interface HighlightEvent extends EventBase {
  type: 'highlight'; target?: string | null; box?: Box | null; padding: number; alpha: number;
}
export interface UnderlineEvent extends EventBase {
  type: 'underline'; target?: string | null; width: number; strokeWidth: number; style: 'straight' | 'wavy' | 'double';
}
export interface CircleEvent extends EventBase {
  type: 'circle'; target?: string | null; radius?: number | null; rx?: number | null; ry?: number | null;
  padding: number; strokeWidth: number;
}
export interface ArrowEvent extends EventBase {
  type: 'arrow'; from: Point; to: Point; curve: number; strokeWidth: number; headSize: number;
  doubleHead: boolean; dashed: boolean; label?: string | null; labelColor?: string | null;
}
export interface LineEvent extends EventBase { type: 'line'; from: Point; to: Point; strokeWidth: number; dashed: boolean }
export interface RectangleEvent extends EventBase {
  type: 'rectangle'; size: Size; strokeWidth: number; fill?: string | null; cornerRadius: number;
}
export interface FreehandEvent extends EventBase { type: 'freehand'; points: Point[]; strokeWidth: number; closed: boolean }
/** `src`: project-relative path ("images/x.png") or http(s) URL (backend localizes URLs into images/). */
export interface ImageEvent extends EventBase {
  type: 'image'; src: string; sourceUrl?: string | null; credit?: string | null;
  size?: Size | null; fit: 'contain' | 'cover' | 'fill'; animation: 'fade' | 'wipe' | 'none';
}
export interface GraphFunction { expr: string; color: string; label?: string | null; domain?: [number, number] | null; strokeWidth: number }
export interface GraphPoint { x: number; y: number; label?: string | null; color: string }
export interface GraphSeries {
  points: [number, number][]; color: string; label?: string | null; dashed: boolean; showPoints: boolean; strokeWidth: number;
}
export interface GraphShade { expr: string; expr2?: string | null; from: number; to: number; color: string; alpha: number }
export interface GraphLine { x?: number | null; y?: number | null; color: string; dashed: boolean; label?: string | null }
export interface GraphBar { label: string; value: number; color?: string | null }
/** `position` = top-left of plot area. kind: cartesian | bar | numberline. */
export interface GraphEvent extends EventBase {
  type: 'graph'; kind: 'cartesian' | 'bar' | 'numberline'; title?: string | null;
  size: Size; xRange: [number, number]; yRange: [number, number]; grid: boolean;
  gridStep?: number | null; axisColor: string; xLabel?: string | null; yLabel?: string | null; showTicks: boolean;
  functions: GraphFunction[]; points: GraphPoint[]; series: GraphSeries[]; shade: GraphShade[];
  lines: GraphLine[]; bars: GraphBar[];
}
export interface DiagramNode {
  id: string; label: string; x: number; y: number;
  shape: 'box' | 'circle' | 'ellipse' | 'none' | 'atom';
  color?: string | null; width?: number | null; height?: number | null; fontSize?: number | null;
}
export interface DiagramEdge {
  from: string; to: string; label?: string | null;
  style: 'arrow' | 'line' | 'dashed' | 'single' | 'double' | 'triple' | 'wedge' | 'hash';
  color?: string | null;
}
export interface DiagramEvent extends EventBase {
  type: 'diagram'; kind: 'flowchart' | 'molecule' | 'generic'; nodes: DiagramNode[]; edges: DiagramEdge[];
  fontSize: number; strokeWidth: number;
}
export interface NarrationEvent extends EventBase { type: 'narration' }
export interface PauseEvent extends EventBase { type: 'pause' }
export interface TransitionEvent extends EventBase { type: 'transition'; style: 'clear' | 'fade' }
export interface MoveEvent extends EventBase {
  type: 'move'; targets: string[]; to?: Point | null; by?: Point | null; easing: 'linear' | 'ease' | 'spring';
}
export interface ScaleEvent extends EventBase { type: 'scale'; targets: string[]; to: number }
export interface FadeEvent extends EventBase { type: 'fade'; targets: string[]; to: number }
export interface GroupEvent extends EventBase { type: 'group'; children: LessonEvent[] }

export type LessonEvent =
  | WriteEvent | TextEvent | EquationEvent | EraseEvent | HighlightEvent | UnderlineEvent | CircleEvent
  | ArrowEvent | LineEvent | RectangleEvent | FreehandEvent | ImageEvent | GraphEvent | DiagramEvent
  | NarrationEvent | PauseEvent | TransitionEvent | MoveEvent | ScaleEvent | FadeEvent | GroupEvent;

export type EventType = LessonEvent['type'];

export const EVENT_TYPES: EventType[] = [
  'write', 'text', 'equation', 'erase', 'highlight', 'underline', 'circle', 'arrow', 'line', 'rectangle',
  'freehand', 'image', 'graph', 'diagram', 'narration', 'pause', 'transition', 'move', 'scale', 'fade', 'group',
];
export const TARGETING_TYPES: EventType[] = ['erase', 'move', 'scale', 'fade'];

export interface SceneTransition { type: 'none' | 'fade' | 'wipe'; duration: number }

export interface Scene {
  id: string;
  title: string;
  events: LessonEvent[];
  duration: number; // computed
  minDuration?: number | null;
  tail: number;
  transition: SceneTransition;
  background?: string | null;
  notes?: string | null;
  origin: 'script' | 'user';
  edited: boolean;
}

export interface AudioTrack {
  id: string; kind: 'music' | 'sfx'; src: string; start: number; duration?: number | null;
  volume: number; loop: boolean; fadeIn: number; fadeOut: number;
}

export interface Canvas { width: number; height: number; background: string; fps: number }

export interface Defaults {
  font: string; textFont: string; fontSize: number; equationFontSize: number;
  writeSecondsPerChar: number; engine: string; voice: string; rate: number;
}

export interface Script {
  version: number;
  title: string;
  description?: string | null;
  topic?: string | null;
  canvas: Canvas;
  palette: Record<string, string>;
  defaults: Defaults;
  scenes: Scene[];
  audioTracks: AudioTrack[];
  /** Optional app ribbon at the bottom of the video (see video/PromoRibbon.tsx). */
  promo?: Promo | null;
  duration: number; // computed
}

export interface Promo {
  name: string;
  subtitle?: string;
  /** data: URL or project-relative path */
  icon?: string | null;
  messages?: string[];
  start?: number;
  every?: number;
  show?: number;
  /** "top" for Shorts, where YouTube's title and buttons cover the bottom of the screen */
  position?: 'bottom' | 'top';
  /** show once, over the last `show` seconds (Shorts: after the teaching is done) */
  atEnd?: boolean;
}

/** Output settings for preview/render (may differ from the script canvas). */
export interface OutputSettings { width: number; height: number; fps: number }

/** Props of the Remotion "Lesson" and "Thumbnail" compositions. */
export interface LessonProps {
  script: Script;
  /** Base URL used to resolve project files, e.g. "http://127.0.0.1:8765/files/<projectId>/". */
  assetBase: string;
  /** Base URL of the backend (fonts are at `${apiBase}/fonts/file/<name>`). */
  apiBase: string;
  output: OutputSettings;
  /** Thumbnail only. */
  thumbnail?: { title?: string; subtitle?: string; badge?: string; audience?: string; subject?: string; art?: string; frame?: number } | null;
  /** Editor preview only: render guides for the selected events. */
  selectedIds?: string[];
  /** "Like & Subscribe" overlay at the bottom-centre (default: shown; false hides it). */
  subscribeCta?: boolean;
}

export const DEFAULT_PALETTE: Record<string, string> = {
  white: '#FFFFFF', yellow: '#FFD43B', green: '#4ADE80', blue: '#60A5FA', red: '#F87171',
  purple: '#C084FC', orange: '#FB923C', pink: '#F472B6', cyan: '#22D3EE', gray: '#9CA3AF',
};

export function resolveColor(color: string | null | undefined, palette: Record<string, string>, fallback = '#FFFFFF'): string {
  if (!color) return fallback;
  if (color.startsWith('#')) return color;
  return palette[color.toLowerCase()] ?? DEFAULT_PALETTE[color.toLowerCase()] ?? color;
}

/** Flatten events including group children (depth first). */
export function iterEvents(events: LessonEvent[]): LessonEvent[] {
  const out: LessonEvent[] = [];
  for (const ev of events) {
    out.push(ev);
    if (ev.type === 'group') out.push(...iterEvents(ev.children));
  }
  return out;
}
