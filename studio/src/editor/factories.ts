// Constructors for new user events (origin "user") and ready-made insertable templates.
import type {
  ArrowEvent, CircleEvent, DiagramEvent, EquationEvent, EraseEvent, EventBase, FadeEvent, FreehandEvent, GraphEvent,
  HighlightEvent, ImageEvent, LessonEvent, LineEvent, MoveEvent, NarrationEvent, PauseEvent, Point, RectangleEvent,
  ScaleEvent, Script, TextEvent, TransitionEvent, UnderlineEvent, WriteEvent,
} from '../shared/types';

type Base = Omit<EventBase, 'type'>;

export function baseEvent(id: string, over: Partial<Base> = {}): Base {
  return {
    id,
    label: null,
    start: 0,
    duration: 1,
    sync: 'manual',
    dependsOn: [],
    gap: 0,
    layer: 0,
    position: { x: 160, y: 160 },
    color: 'white',
    opacity: 1,
    rotation: 0,
    scale: 1,
    narration: null,
    fitToNarration: false,
    exitAt: null,
    origin: 'user',
    edited: true,
    locked: false,
    ...over,
  };
}

const writeDur = (text: string, script: Script) =>
  Math.round(Math.max(0.6, text.replace(/\s/g, '').length * script.defaults.writeSecondsPerChar) * 100) / 100;

export function mkWrite(id: string, script: Script, content: string, pos: Point, color = 'white', fontSize?: number): WriteEvent {
  return {
    ...baseEvent(id, { position: pos, color, duration: writeDur(content, script) }),
    type: 'write', content, segments: null, font: null, fontSize: fontSize ?? script.defaults.fontSize,
    strokeWidth: 1.5, align: 'left', lineHeight: 1.3,
  };
}

export function mkText(id: string, script: Script, content: string, pos: Point, opts: Partial<TextEvent> = {}): TextEvent {
  return {
    ...baseEvent(id, { position: pos, duration: 0.8 }),
    type: 'text', content, font: null, fontSize: 48, align: 'left', bold: false, maxWidth: null, animation: 'fade',
    ...opts,
  } as TextEvent;
}

export function mkEquation(id: string, script: Script, latex: string, pos: Point, color = 'white', parts: EquationEvent['parts'] = null): EquationEvent {
  return {
    ...baseEvent(id, { position: pos, color, duration: Math.max(1, Math.min(6, latex.length * 0.06)) }),
    type: 'equation', latex: parts ? parts.map((p) => p.latex).join(' ') : latex, parts,
    fontSize: script.defaults.equationFontSize, align: 'left', animation: 'write',
  };
}

export function mkArrow(id: string, from: Point, to: Point, color = 'yellow', label: string | null = null, curve = 0): ArrowEvent {
  return {
    ...baseEvent(id, { position: { ...from }, color, duration: 0.7 }),
    type: 'arrow', from, to, curve, strokeWidth: 5, headSize: 22, doubleHead: false, dashed: false, label, labelColor: null,
  };
}

export function mkLine(id: string, from: Point, to: Point, color = 'white', dashed = false): LineEvent {
  return { ...baseEvent(id, { position: { ...from }, color, duration: 0.6 }), type: 'line', from, to, strokeWidth: 4, dashed };
}

export function mkRect(id: string, pos: Point, width = 300, height = 160, color = 'white', fill: string | null = null, cornerRadius = 8): RectangleEvent {
  return {
    ...baseEvent(id, { position: pos, color, duration: 0.8 }),
    type: 'rectangle', size: { width, height }, strokeWidth: 4, fill, cornerRadius,
  };
}

export function mkCircle(id: string, center: Point, radius: number | null, color = 'yellow', target: string | null = null): CircleEvent {
  return {
    ...baseEvent(id, { position: center, color, duration: 0.8 }),
    type: 'circle', target, radius: target ? null : radius, rx: null, ry: null, padding: 18, strokeWidth: 5,
  };
}

export function mkEllipse(id: string, center: Point, rx: number, ry: number, color = 'cyan'): CircleEvent {
  return {
    ...baseEvent(id, { position: center, color, duration: 0.8 }),
    type: 'circle', target: null, radius: null, rx, ry, padding: 18, strokeWidth: 5,
  };
}

export function mkFreehand(id: string, points: Point[], color: string, strokeWidth = 5): FreehandEvent {
  return {
    ...baseEvent(id, { position: { ...points[0] }, color, duration: Math.max(0.3, Math.min(4, points.length / 60)) }),
    type: 'freehand', points, strokeWidth, closed: false,
  };
}

export function mkUnderline(id: string, pos: Point, target: string | null, width = 300): UnderlineEvent {
  return {
    ...baseEvent(id, { position: pos, color: 'yellow', duration: 0.6 }),
    type: 'underline', target, width, strokeWidth: 5, style: 'straight',
  };
}

export function mkHighlight(id: string, pos: Point, target: string | null): HighlightEvent {
  return {
    ...baseEvent(id, { position: pos, color: 'yellow', duration: 0.6 }),
    type: 'highlight', target, box: target ? null : { x: pos.x, y: pos.y, width: 400, height: 100 }, padding: 12, alpha: 0.3,
  };
}

export function mkErase(id: string, targets: string[]): EraseEvent {
  return { ...baseEvent(id, { duration: 0.6 }), type: 'erase', targets, style: 'wipe' };
}

export function mkTransition(id: string): TransitionEvent {
  return { ...baseEvent(id, { duration: 0.6 }), type: 'transition', style: 'clear' };
}

export function mkPause(id: string, seconds = 1): PauseEvent {
  return { ...baseEvent(id, { duration: seconds }), type: 'pause' };
}

export function mkNarration(id: string, text: string): NarrationEvent {
  return { ...baseEvent(id, { duration: 0.5, narration: { text, offset: 0 } }), type: 'narration' };
}

export function mkMove(id: string, targets: string[], by: Point): MoveEvent {
  return { ...baseEvent(id, { duration: 0.8 }), type: 'move', targets, to: null, by, easing: 'ease' };
}

export function mkScale(id: string, targets: string[], to = 1.2): ScaleEvent {
  return { ...baseEvent(id, { duration: 0.6 }), type: 'scale', targets, to };
}

export function mkFade(id: string, targets: string[], to = 0.3): FadeEvent {
  return { ...baseEvent(id, { duration: 0.6 }), type: 'fade', targets, to };
}

export function mkImage(id: string, src: string, pos: Point, size: { width: number; height: number } | null, extra: Partial<ImageEvent> = {}): ImageEvent {
  return {
    ...baseEvent(id, { position: pos, duration: 0.8 }),
    type: 'image', src, sourceUrl: null, credit: null, size, fit: 'contain', animation: 'fade', ...extra,
  };
}

export function mkGraph(id: string, pos: Point, over: Partial<GraphEvent> = {}): GraphEvent {
  return {
    ...baseEvent(id, { position: pos, duration: 2 }),
    type: 'graph', kind: 'cartesian', title: null, size: { width: 800, height: 600 }, xRange: [-10, 10], yRange: [-10, 10],
    grid: true, gridStep: null, axisColor: 'white', xLabel: 'x', yLabel: 'y', showTicks: true,
    functions: [], points: [], series: [], shade: [], lines: [], bars: [],
    ...over,
  } as GraphEvent;
}

export function mkDiagram(id: string, pos: Point, over: Partial<DiagramEvent>): DiagramEvent {
  return {
    ...baseEvent(id, { position: pos, duration: 2 }),
    type: 'diagram', kind: 'generic', nodes: [{ id: 'a', label: 'A', x: 0, y: 0, shape: 'box' }], edges: [],
    fontSize: 40, strokeWidth: 4,
    ...over,
  } as DiagramEvent;
}

/* ------------------------------------------------------------------ insertable templates */

export interface InsertCtx {
  script: Script;
  pos: Point; // suggested top-left (below the last object)
  id: (prefix: string) => string;
  selection: LessonEvent[];
}

export interface InsertTemplate {
  key: string;
  label: string;
  hint: string;
  /** Returns the events to insert (in order; first starts at the playhead, the rest follow). */
  make: (c: InsertCtx) => LessonEvent[];
  needsSelection?: boolean;
}

const selTargets = (c: InsertCtx) => c.selection.map((e) => e.id);

export const TEXT_TEMPLATES: InsertTemplate[] = [
  { key: 'write', label: 'Handwriting', hint: 'Text written stroke by stroke', make: (c) => [mkWrite(c.id('write'), c.script, 'New step', c.pos)] },
  { key: 'title', label: 'Title', hint: 'Big yellow title', make: (c) => [mkWrite(c.id('title'), c.script, 'Lesson title', { x: 160, y: 90 }, 'yellow', 96)] },
  { key: 'heading', label: 'Heading', hint: 'Underlined heading', make: (c) => {
    const w = mkWrite(c.id('heading'), c.script, 'Heading', c.pos, 'cyan', 80);
    const u = mkUnderline(c.id('underline'), { x: c.pos.x, y: c.pos.y + 100 }, w.id);
    return [w, u];
  } },
  { key: 'segments', label: 'Coloured line', hint: 'Write with coloured segments', make: (c) => {
    const w = mkWrite(c.id('write'), c.script, '', c.pos);
    w.segments = [{ text: 'Speed = ', color: 'white' }, { text: 'distance', color: 'yellow' }, { text: ' / ', color: 'white' }, { text: 'time', color: 'green' }];
    w.content = w.segments.map((s) => s.text).join('');
    w.duration = writeDur(w.content, c.script);
    return [w];
  } },
  { key: 'list', label: 'Bullet list', hint: 'Three handwritten bullets', make: (c) => {
    const items = ['• First point', '• Second point', '• Third point'];
    return items.map((t, i) => {
      const w = mkWrite(c.id('bullet'), c.script, t, { x: c.pos.x, y: c.pos.y + i * 90 }, 'white', 60);
      if (i > 0) w.sync = 'after';
      return w;
    });
  } },
  { key: 'label', label: 'Typeset label', hint: 'Clean text (fade in)', make: (c) => [mkText(c.id('text'), c.script, 'Label', c.pos)] },
  { key: 'note', label: 'Note (typewriter)', hint: 'Typewriter text', make: (c) => [mkText(c.id('note'), c.script, 'Note: remember the units!', c.pos, { animation: 'typewriter', color: 'orange', fontSize: 44 })] },
  { key: 'answer', label: 'Answer box', hint: 'Green answer with a box', make: (c) => {
    const w = mkWrite(c.id('answer'), c.script, 'x = 2', { x: c.pos.x + 30, y: c.pos.y + 20 }, 'green');
    const r = mkRect(c.id('box'), c.pos, 320, 130, 'green');
    r.sync = 'after';
    return [w, r];
  } },
];

export const EQUATION_TEMPLATES: InsertTemplate[] = [
  { key: 'eq', label: 'Equation', hint: 'Blank LaTeX equation', make: (c) => [mkEquation(c.id('eq'), c.script, 'y = mx + b', c.pos)] },
  { key: 'fraction', label: 'Fraction', hint: '\\frac{a}{b}', make: (c) => [mkEquation(c.id('eq'), c.script, '\\frac{a}{b} = \\frac{c}{d}', c.pos)] },
  { key: 'quadratic', label: 'Quadratic formula', hint: 'Coloured parts', make: (c) => [mkEquation(c.id('eq'), c.script, '', c.pos, 'white', [
    { latex: 'x =', color: 'white' }, { latex: '\\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', color: 'yellow' },
  ])] },
  { key: 'solve', label: 'Solve-for-x steps', hint: 'Three steps, one per line', make: (c) => {
    const lines: [string, string][] = [['2x + 4 = 10', 'white'], ['2x = 6', 'blue'], ['x = 3', 'green']];
    return lines.map(([l, col], i) => {
      const e = mkEquation(c.id('step'), c.script, l, { x: c.pos.x, y: c.pos.y + i * 110 }, col);
      if (i > 0) { e.sync = 'after'; e.gap = 0.4; }
      return e;
    });
  } },
  { key: 'system', label: 'System of equations', hint: 'cases environment', make: (c) => [mkEquation(c.id('eq'), c.script, '\\begin{cases} x + y = 5 \\\\ x - y = 1 \\end{cases}', c.pos)] },
  { key: 'integral', label: 'Integral', hint: 'Definite integral', make: (c) => [mkEquation(c.id('eq'), c.script, '\\int_{0}^{2} x^2\\,dx = \\frac{8}{3}', c.pos)] },
  { key: 'derivative', label: 'Derivative', hint: 'Power rule', make: (c) => [mkEquation(c.id('eq'), c.script, '\\frac{d}{dx}x^n = n x^{n-1}', c.pos, 'cyan')] },
  { key: 'chem', label: 'Chemical equation', hint: 'Reaction arrow', make: (c) => [mkEquation(c.id('eq'), c.script, '2H_2 + O_2 \\rightarrow 2H_2O', c.pos)] },
  { key: 'pyth', label: 'Pythagoras', hint: 'a² + b² = c²', make: (c) => [mkEquation(c.id('eq'), c.script, '', c.pos, 'white', [
    { latex: 'a^2', color: 'blue' }, { latex: '+ b^2', color: 'green' }, { latex: '= c^2', color: 'yellow' },
  ])] },
];

export const DRAWING_TEMPLATES: InsertTemplate[] = [
  { key: 'arrow', label: 'Arrow', hint: 'Straight arrow', make: (c) => [mkArrow(c.id('arrow'), { ...c.pos }, { x: c.pos.x + 300, y: c.pos.y })] },
  { key: 'curved', label: 'Curved arrow', hint: 'Bent arrow', make: (c) => [mkArrow(c.id('arrow'), { ...c.pos }, { x: c.pos.x + 300, y: c.pos.y }, 'cyan', null, 60)] },
  { key: 'force', label: 'Force arrow', hint: 'Labelled force vector', make: (c) => {
    const a = mkArrow(c.id('force'), { x: c.pos.x, y: c.pos.y + 40 }, { x: c.pos.x + 320, y: c.pos.y + 40 }, 'red', 'F = 10 N');
    a.strokeWidth = 7;
    a.headSize = 30;
    return [a];
  } },
  { key: 'line', label: 'Line', hint: 'Straight line', make: (c) => [mkLine(c.id('line'), { ...c.pos }, { x: c.pos.x + 400, y: c.pos.y })] },
  { key: 'dashed', label: 'Dashed line', hint: 'Dashed guide line', make: (c) => [mkLine(c.id('line'), { ...c.pos }, { x: c.pos.x + 400, y: c.pos.y }, 'gray', true)] },
  { key: 'underline', label: 'Underline', hint: 'Under the selection (or free)', make: (c) => {
    const t = selTargets(c);
    if (t.length) return t.map((id) => { const u = mkUnderline(c.id('underline'), c.pos, id); return u; });
    return [mkUnderline(c.id('underline'), c.pos, null)];
  } },
  { key: 'wavy', label: 'Wavy underline', hint: 'Wavy emphasis', make: (c) => {
    const t = selTargets(c);
    const u = mkUnderline(c.id('underline'), c.pos, t[0] ?? null);
    u.style = 'wavy';
    u.color = 'red';
    return [u];
  } },
  { key: 'circleSel', label: 'Circle it', hint: 'Circle around the selection', make: (c) => {
    const t = selTargets(c);
    if (t.length) return t.map((id) => mkCircle(c.id('circle'), c.pos, null, 'yellow', id));
    return [mkCircle(c.id('circle'), { x: c.pos.x + 80, y: c.pos.y + 80 }, 80)];
  } },
  { key: 'highlight', label: 'Highlight', hint: 'Marker behind the selection', make: (c) => {
    const t = selTargets(c);
    if (t.length) return t.map((id) => mkHighlight(c.id('highlight'), c.pos, id));
    return [mkHighlight(c.id('highlight'), c.pos, null)];
  } },
  { key: 'erase', label: 'Erase selection', hint: 'Wipe the selected objects', needsSelection: true, make: (c) => [mkErase(c.id('erase'), selTargets(c))] },
  { key: 'emphasis', label: 'Pulse (scale)', hint: 'Scale the selection up', needsSelection: true, make: (c) => [mkScale(c.id('scale'), selTargets(c), 1.2)] },
  { key: 'dim', label: 'Dim (fade)', hint: 'Fade the selection to 30%', needsSelection: true, make: (c) => [mkFade(c.id('fade'), selTargets(c), 0.3)] },
  { key: 'move', label: 'Slide (move)', hint: 'Move the selection right', needsSelection: true, make: (c) => [mkMove(c.id('move'), selTargets(c), { x: 200, y: 0 })] },
  { key: 'transition', label: 'Clear board', hint: 'Transition: wipe everything', make: (c) => [mkTransition(c.id('clear'))] },
  { key: 'pause', label: 'Pause', hint: 'Hold for one second', make: (c) => [mkPause(c.id('pause'), 1)] },
  { key: 'voice', label: 'Narration only', hint: 'Voice-over without a visual', make: (c) => [mkNarration(c.id('voice'), 'Now let us look at this more closely.')] },
];

export const SHAPE_TEMPLATES: InsertTemplate[] = [
  { key: 'rect', label: 'Rectangle', hint: 'Outlined box', make: (c) => [mkRect(c.id('rect'), c.pos)] },
  { key: 'rounded', label: 'Rounded box', hint: 'Soft corners', make: (c) => [mkRect(c.id('rect'), c.pos, 360, 180, 'cyan', null, 30)] },
  { key: 'filled', label: 'Filled box', hint: 'Translucent fill', make: (c) => [mkRect(c.id('rect'), c.pos, 360, 180, 'blue', '#60A5FA33', 12)] },
  { key: 'square', label: 'Square', hint: '200 × 200', make: (c) => [mkRect(c.id('square'), c.pos, 200, 200, 'white', null, 0)] },
  { key: 'circle', label: 'Circle', hint: 'Free circle', make: (c) => [mkCircle(c.id('circle'), { x: c.pos.x + 100, y: c.pos.y + 100 }, 100, 'white')] },
  { key: 'ellipse', label: 'Ellipse', hint: 'Oval shape', make: (c) => [mkEllipse(c.id('ellipse'), { x: c.pos.x + 160, y: c.pos.y + 90 }, 160, 90)] },
  { key: 'triangle', label: 'Triangle', hint: 'Closed freehand path', make: (c) => {
    const p = c.pos;
    const f = mkFreehand(c.id('triangle'), [{ x: p.x, y: p.y + 260 }, { x: p.x + 300, y: p.y + 260 }, { x: p.x + 300, y: p.y }, { x: p.x, y: p.y + 260 }], 'white', 4);
    f.closed = true;
    return [f];
  } },
];

export const GRAPH_TEMPLATES: InsertTemplate[] = [
  { key: 'axes', label: 'Blank axes', hint: 'Cartesian grid', make: (c) => [mkGraph(c.id('graph'), c.pos)] },
  { key: 'linear', label: 'Line y = 2x + 1', hint: 'Linear function', make: (c) => [mkGraph(c.id('graph'), c.pos, {
    functions: [{ expr: '2*x + 1', color: 'yellow', label: 'y = 2x + 1', domain: null, strokeWidth: 4 }],
    points: [{ x: 0, y: 1, label: '(0, 1)', color: 'green' }],
  })] },
  { key: 'parabola', label: 'Parabola', hint: 'y = x² − 4 with roots', make: (c) => [mkGraph(c.id('parabola'), c.pos, {
    xRange: [-5, 5], yRange: [-5, 10],
    functions: [{ expr: 'x^2 - 4', color: 'yellow', label: 'y = x² − 4', domain: null, strokeWidth: 4 }],
    points: [{ x: -2, y: 0, label: '-2', color: 'green' }, { x: 2, y: 0, label: '2', color: 'green' }, { x: 0, y: -4, label: 'vertex', color: 'red' }],
  })] },
  { key: 'sine', label: 'Sine wave', hint: 'y = sin(x)', make: (c) => [mkGraph(c.id('graph'), c.pos, {
    size: { width: 1000, height: 400 }, xRange: [-7, 7], yRange: [-2, 2],
    functions: [{ expr: 'sin(x)', color: 'cyan', label: 'sin x', domain: null, strokeWidth: 4 }],
  })] },
  { key: 'area', label: 'Area under curve', hint: 'Shaded integral', make: (c) => [mkGraph(c.id('graph'), c.pos, {
    xRange: [-1, 4], yRange: [-1, 10],
    functions: [{ expr: 'x^2', color: 'yellow', label: null, domain: null, strokeWidth: 4 }],
    shade: [{ expr: 'x^2', expr2: null, from: 0, to: 2, color: 'blue', alpha: 0.3 }],
  })] },
  { key: 'asymptote', label: 'Asymptotes', hint: 'y = 1/x with reference lines', make: (c) => [mkGraph(c.id('graph'), c.pos, {
    xRange: [-5, 5], yRange: [-5, 5],
    functions: [{ expr: '1/x', color: 'purple', label: 'y = 1/x', domain: null, strokeWidth: 4 }],
    lines: [{ x: 0, y: null, color: 'gray', dashed: true, label: 'x = 0' }, { x: null, y: 0, color: 'gray', dashed: true, label: 'y = 0' }],
  })] },
  { key: 'vt', label: 'Velocity–time', hint: 'Data series', make: (c) => [mkGraph(c.id('graph'), c.pos, {
    xRange: [0, 10], yRange: [0, 20], xLabel: 't (s)', yLabel: 'v (m/s)', grid: true,
    series: [{ points: [[0, 0], [4, 16], [7, 16], [10, 0]], color: 'blue', label: 'v(t)', dashed: false, showPoints: true, strokeWidth: 4 }],
  })] },
  { key: 'bars', label: 'Bar chart', hint: 'Four bars', make: (c) => [mkGraph(c.id('bars'), c.pos, {
    kind: 'bar', xRange: [0, 4], yRange: [0, 10], xLabel: null, yLabel: null, grid: false,
    bars: [{ label: 'A', value: 4, color: 'blue' }, { label: 'B', value: 7, color: 'green' }, { label: 'C', value: 3, color: 'yellow' }, { label: 'D', value: 9, color: 'red' }],
  })] },
  { key: 'numberline', label: 'Number line', hint: '−5 … 5 with points', make: (c) => [mkGraph(c.id('numberline'), c.pos, {
    kind: 'numberline', size: { width: 1100, height: 120 }, xRange: [-5, 5], yRange: [-1, 1], grid: false, xLabel: null, yLabel: null,
    points: [{ x: -2, y: 0, label: '-2', color: 'red' }, { x: 3, y: 0, label: '3', color: 'green' }],
  })] },
  { key: 'flowchart', label: 'Flowchart', hint: 'Start → process → end', make: (c) => [mkDiagram(c.id('flowchart'), c.pos, {
    kind: 'flowchart',
    nodes: [
      { id: 'start', label: 'Start', x: 0, y: 0, shape: 'ellipse', color: 'green' },
      { id: 'step', label: 'Process', x: 340, y: 0, shape: 'box', color: 'white' },
      { id: 'check', label: 'Done?', x: 680, y: 0, shape: 'box', color: 'yellow' },
      { id: 'end', label: 'End', x: 680, y: 220, shape: 'ellipse', color: 'red' },
    ],
    edges: [
      { from: 'start', to: 'step', style: 'arrow' },
      { from: 'step', to: 'check', style: 'arrow' },
      { from: 'check', to: 'end', style: 'arrow', label: 'yes' },
    ],
  })] },
  { key: 'water', label: 'Water molecule', hint: 'H₂O atoms + bonds', make: (c) => [mkDiagram(c.id('water'), c.pos, {
    kind: 'molecule',
    nodes: [
      { id: 'O', label: 'O', x: 160, y: 0, shape: 'atom', color: 'red' },
      { id: 'H1', label: 'H', x: 0, y: 120, shape: 'atom', color: 'white' },
      { id: 'H2', label: 'H', x: 320, y: 120, shape: 'atom', color: 'white' },
    ],
    edges: [{ from: 'O', to: 'H1', style: 'single' }, { from: 'O', to: 'H2', style: 'single' }],
  })] },
  { key: 'co2', label: 'Carbon dioxide', hint: 'O=C=O double bonds', make: (c) => [mkDiagram(c.id('co2'), c.pos, {
    kind: 'molecule',
    nodes: [
      { id: 'O1', label: 'O', x: 0, y: 0, shape: 'atom', color: 'red' },
      { id: 'C', label: 'C', x: 200, y: 0, shape: 'atom', color: 'gray' },
      { id: 'O2', label: 'O', x: 400, y: 0, shape: 'atom', color: 'red' },
    ],
    edges: [{ from: 'O1', to: 'C', style: 'double' }, { from: 'C', to: 'O2', style: 'double' }],
  })] },
  { key: 'methane', label: 'Methane', hint: 'CH₄ with wedge/hash bonds', make: (c) => [mkDiagram(c.id('methane'), c.pos, {
    kind: 'molecule',
    nodes: [
      { id: 'C', label: 'C', x: 200, y: 160, shape: 'atom', color: 'gray' },
      { id: 'H1', label: 'H', x: 200, y: 0, shape: 'atom' },
      { id: 'H2', label: 'H', x: 30, y: 260, shape: 'atom' },
      { id: 'H3', label: 'H', x: 370, y: 260, shape: 'atom' },
      { id: 'H4', label: 'H', x: 330, y: 120, shape: 'atom' },
    ],
    edges: [
      { from: 'C', to: 'H1', style: 'single' }, { from: 'C', to: 'H2', style: 'single' },
      { from: 'C', to: 'H3', style: 'wedge' }, { from: 'C', to: 'H4', style: 'hash' },
    ],
  })] },
  { key: 'cycle', label: 'Cycle diagram', hint: 'Three-step loop', make: (c) => [mkDiagram(c.id('cycle'), c.pos, {
    kind: 'generic',
    nodes: [
      { id: 'a', label: 'Evaporation', x: 200, y: 0, shape: 'circle', color: 'blue', width: 220, height: 220, fontSize: 28 },
      { id: 'b', label: 'Condensation', x: 450, y: 300, shape: 'circle', color: 'cyan', width: 220, height: 220, fontSize: 28 },
      { id: 'c', label: 'Precipitation', x: -50, y: 300, shape: 'circle', color: 'green', width: 220, height: 220, fontSize: 28 },
    ],
    edges: [{ from: 'a', to: 'b', style: 'arrow' }, { from: 'b', to: 'c', style: 'arrow' }, { from: 'c', to: 'a', style: 'arrow' }],
  })] },
];
