// Geometry helpers: bounding boxes of events in canvas coordinates (for targets such as
// circle / highlight / underline, and for the editor's selection overlay).
import type {
  Box, DiagramEvent, DiagramNode, EquationEvent, GraphEvent, LessonEvent, Point, Script, TextEvent, WriteEvent,
} from '../shared/types';
import { getCachedFont, SYMBOL_FALLBACK_FONT } from './fonts';
import { estimateTextBox, layoutText, layoutWrite } from './handwriting';
import { EQUATION_PART_GAP_EM, equationParts, katexFontsReady, measureEquation } from './equationMeasure';
import { baseId } from './timeline';

/** Resolve a project-relative asset path against the asset base URL. URLs are returned unchanged. */
export function resolveAsset(src: string, assetBase: string): string {
  if (!src) return src;
  if (/^(https?:|data:|blob:|file:)/i.test(src)) return src;
  if (!assetBase) return src;
  const base = assetBase.endsWith('/') ? assetBase : assetBase + '/';
  const path = src.replace(/^\.?\/+/, '').replace(/\\/g, '/');
  return base + path.split('/').map(encodeURIComponent).join('/');
}

export interface EventLocation {
  ev: LessonEvent;
  sceneId: string;
  /** accumulated group offset */
  offset: Point;
  ancestors: string[];
}

const locCache = new WeakMap<Script, Map<string, EventLocation>>();

/** Find an event anywhere in the script (incl. group children) with its group offset. */
export function locateEvent(script: Script, id: string): EventLocation | null {
  let map = locCache.get(script);
  if (!map) {
    map = new Map();
    const m = map;
    const walk = (events: LessonEvent[], sceneId: string, offset: Point, ancestors: string[]) => {
      for (const ev of events) {
        m.set(ev.id, { ev, sceneId, offset, ancestors });
        if (ev.type === 'group') {
          walk(ev.children ?? [], sceneId, { x: offset.x + ev.position.x, y: offset.y + ev.position.y }, [...ancestors, ev.id]);
        }
      }
    };
    for (const s of script.scenes ?? []) walk(s.events ?? [], s.id, { x: 0, y: 0 }, []);
    locCache.set(script, map);
  }
  return map.get(id) ?? null;
}

const shift = (b: Box, o: Point): Box => ({ x: b.x + o.x, y: b.y + o.y, width: b.width, height: b.height });

export function unionBoxes(boxes: (Box | null | undefined)[]): Box | null {
  const bs = boxes.filter((b): b is Box => !!b);
  if (!bs.length) return null;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const b of bs) {
    x1 = Math.min(x1, b.x);
    y1 = Math.min(y1, b.y);
    x2 = Math.max(x2, b.x + b.width);
    y2 = Math.max(y2, b.y + b.height);
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

export const padBox = (b: Box, p: number): Box => ({ x: b.x - p, y: b.y - p, width: b.width + 2 * p, height: b.height + 2 * p });

// ---------------------------------------------------------------- LaTeX width estimate

const SYMBOL_CMDS = new Set([
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta', 'iota', 'kappa',
  'lambda', 'mu', 'nu', 'xi', 'pi', 'rho', 'sigma', 'tau', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega',
  'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma', 'Phi', 'Psi', 'Omega', 'infty', 'partial', 'nabla',
  'hbar', 'ell', 'circ', 'degree', 'prime',
]);
const OPERATOR_CMDS = new Set([
  'times', 'cdot', 'div', 'pm', 'mp', 'leq', 'le', 'geq', 'ge', 'neq', 'ne', 'approx', 'equiv', 'sim', 'propto',
  'to', 'rightarrow', 'leftarrow', 'Rightarrow', 'Leftarrow', 'leftrightarrow', 'Leftrightarrow', 'implies', 'iff',
  'in', 'notin', 'subset', 'subseteq', 'cup', 'cap', 'rightleftharpoons', 'longrightarrow', 'mapsto', 'therefore', 'because',
]);
const FUNC_CMDS = new Set(['sin', 'cos', 'tan', 'log', 'ln', 'exp', 'lim', 'max', 'min', 'sec', 'csc', 'cot', 'arcsin', 'arccos', 'arctan', 'det']);

/** Estimated rendered width of a LaTeX string in em (KaTeX metrics, approximate). */
export function estimateLatexEm(latex: string): number {
  let i = 0;
  const s = latex;
  const readGroup = (): string => {
    while (s[i] === ' ') i++;
    if (s[i] === '{') {
      let depth = 1;
      const start = ++i;
      while (i < s.length && depth > 0) {
        if (s[i] === '\\') i++;
        else if (s[i] === '{') depth++;
        else if (s[i] === '}') depth--;
        i++;
      }
      return s.slice(start, i - 1);
    }
    if (s[i] === '\\') {
      const start = i++;
      while (i < s.length && /[a-zA-Z]/.test(s[i])) i++;
      if (i === start + 1) i++;
      return s.slice(start, i);
    }
    return s[i++] ?? '';
  };
  let w = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\') {
      i++;
      let name = '';
      while (i < s.length && /[a-zA-Z]/.test(s[i])) name += s[i++];
      if (!name) {
        const ch = s[i++];
        w += ch === ',' ? 0.17 : ch === ';' ? 0.28 : ch === '!' ? -0.17 : ch === ' ' ? 0.3 : 0.5;
        continue;
      }
      if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
        const a = readGroup();
        const b = readGroup();
        const scale = name === 'dfrac' ? 1 : 0.8;
        w += Math.max(estimateLatexEm(a), estimateLatexEm(b)) * scale + 0.25;
      } else if (name === 'sqrt') {
        while (s[i] === ' ') i++;
        if (s[i] === '[') {
          const end = s.indexOf(']', i);
          i = end < 0 ? s.length : end + 1;
          w += 0.3;
        }
        w += estimateLatexEm(readGroup()) + 0.9;
      } else if (['text', 'mathrm', 'textbf', 'mathbf', 'operatorname', 'mathit', 'textit', 'mathsf'].includes(name)) {
        const g = readGroup();
        w += g.length * 0.5;
      } else if (['left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'displaystyle', 'quad', 'qquad', 'limits'].includes(name)) {
        if (name === 'quad') w += 1;
        else if (name === 'qquad') w += 2;
        else if (name === 'left' || name === 'right') {
          i++;
          w += 0.45;
        }
      } else if (['vec', 'hat', 'bar', 'overline', 'underline', 'dot', 'ddot', 'tilde', 'overrightarrow', 'mathbb', 'mathcal', 'boxed'].includes(name)) {
        w += estimateLatexEm(readGroup()) + (name === 'boxed' ? 0.6 : 0);
      } else if (name === 'sum' || name === 'prod' || name === 'int' || name === 'oint') {
        w += name === 'int' || name === 'oint' ? 0.6 : 1.1;
      } else if (OPERATOR_CMDS.has(name)) {
        w += name.length > 6 || name.includes('arrow') ? 1.6 : 1.1;
      } else if (FUNC_CMDS.has(name)) {
        w += name.length * 0.5 + 0.17;
      } else if (SYMBOL_CMDS.has(name)) {
        w += 0.6;
      } else {
        w += 0.7;
      }
    } else if (c === '^' || c === '_') {
      i++;
      const g = readGroup();
      w += estimateLatexEm(g) * 0.7 + 0.05;
    } else if (c === '{' || c === '}') {
      i++;
    } else if (c === ' ' || c === '&') {
      i++;
    } else if (c === '=' || c === '<' || c === '>') {
      i++;
      w += 1.33;
    } else if (c === '+' || c === '-' || c === '*') {
      i++;
      w += 1.22;
    } else if (c === ',' || c === '.' || c === ';' || c === ':' || c === '!' || c === '|' || c === "'") {
      i++;
      w += c === ',' || c === ';' ? 0.45 : 0.3;
    } else if (c === '(' || c === ')' || c === '[' || c === ']') {
      i++;
      w += 0.39;
    } else if (/[0-9]/.test(c)) {
      i++;
      w += 0.5;
    } else if (/[A-Z]/.test(c)) {
      i++;
      w += 0.72;
    } else if (/[a-z]/.test(c)) {
      i++;
      w += c === 'm' || c === 'w' ? 0.8 : c === 'i' || c === 'l' || c === 'j' ? 0.36 : 0.55;
    } else {
      i++;
      w += 0.6;
    }
  }
  return Math.max(0, w);
}

/** True when the latex contains a tall construct (fraction, big operator...). */
export const latexIsTall = (latex: string) => /\\(d?frac|sum|int|prod|sqrt|binom|begin)/.test(latex);

export { EQUATION_PART_GAP_EM, equationParts };

/** Box of an equation (whole) and of each part: exact (DOM-measured) once KaTeX fonts are loaded, else estimated. */
export function equationBoxes(ev: EquationEvent): { box: Box; parts: Box[] } {
  if (katexFontsReady()) {
    const m = measureEquation(ev);
    if (m) return m;
  }
  return estimateEquationBoxes(ev);
}

/** Estimated box of an equation (whole) and of each part (no DOM needed). */
export function estimateEquationBoxes(ev: EquationEvent): { box: Box; parts: Box[] } {
  const parts = equationParts(ev);
  const fs = ev.fontSize;
  const widths = parts.map((p) => Math.max(0.5, estimateLatexEm(p.latex)) * fs);
  const gap = EQUATION_PART_GAP_EM * fs;
  const total = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, parts.length - 1);
  const tall = parts.some((p) => latexIsTall(p.latex));
  const height = fs * (tall ? 2.3 : 1.4);
  let x = ev.position.x;
  if (ev.align === 'center') x -= total / 2;
  else if (ev.align === 'right') x -= total;
  const y = ev.position.y;
  const partBoxes: Box[] = [];
  let cx = x;
  for (const w of widths) {
    partBoxes.push({ x: cx, y, width: w, height });
    cx += w + gap;
  }
  return { box: { x, y, width: total, height }, parts: partBoxes };
}

// ---------------------------------------------------------------- per-type boxes (local coords)

function writeLayoutBox(ev: WriteEvent, script: Script | null, segment: number | null): Box {
  const fontName = ev.font || script?.defaults?.font || 'Ink Free';
  const font = getCachedFont(fontName);
  if (font) {
    const layout = layoutWrite(ev, font, [getCachedFont(SYMBOL_FALLBACK_FONT)]);
    if (segment !== null) {
      const sb = layout.segmentBoxes[segment];
      if (sb) return sb;
    }
    return layout.box;
  }
  const est = estimateTextBox(ev.content, ev.position.x, ev.position.y, ev.fontSize, ev.lineHeight || 1.3, ev.align);
  if (segment !== null && ev.segments && ev.segments[segment]) {
    // proportional estimate on the first line
    const before = ev.segments.slice(0, segment).reduce((a, s) => a + s.text.length, 0);
    const total = Math.max(1, ev.content.split('\n')[0].length);
    const len = ev.segments[segment].text.length;
    return {
      x: est.x + (est.width * Math.min(before, total)) / total,
      y: est.y,
      width: Math.max(ev.fontSize * 0.3, (est.width * len) / total),
      height: ev.fontSize * 1.25,
    };
  }
  return est;
}

function textBox(ev: TextEvent, script: Script | null): Box {
  const charW = ev.bold ? 0.56 : 0.52;
  const fontName = ev.font || (ev.animation === 'handwriting' ? script?.defaults?.font || 'Ink Free' : script?.defaults?.textFont || 'Segoe UI');
  const font = getCachedFont(fontName);
  if (font) {
    return layoutText(font, {
      text: ev.content,
      x: ev.position.x,
      y: ev.position.y,
      fontSize: ev.fontSize,
      lineHeight: 1.25,
      align: ev.align,
      maxWidth: ev.maxWidth,
    }).box;
  }
  if (ev.maxWidth) {
    const est = estimateTextBox(ev.content, ev.position.x, ev.position.y, ev.fontSize, 1.25, ev.align, charW);
    const lines = Math.max(1, Math.ceil(est.width / ev.maxWidth));
    const width = Math.min(est.width, ev.maxWidth);
    let x = ev.position.x;
    if (ev.align === 'center') x -= width / 2;
    else if (ev.align === 'right') x -= width;
    return { x, y: ev.position.y, width, height: est.height + (lines - 1) * ev.fontSize * 1.25 };
  }
  return estimateTextBox(ev.content, ev.position.x, ev.position.y, ev.fontSize, 1.25, ev.align, charW);
}

export function diagramNodeSize(n: DiagramNode, ev: DiagramEvent): { w: number; h: number } {
  const fs = n.fontSize ?? ev.fontSize;
  const lines = (n.label ?? '').split('\n');
  const longest = Math.max(0, ...lines.map((l) => l.length));
  if (n.shape === 'atom' || n.shape === 'none') {
    if (!n.label) return { w: 0, h: 0 };
    return { w: n.width ?? Math.max(fs * 0.7, longest * fs * 0.55), h: n.height ?? fs * 1.1 * lines.length };
  }
  const w = n.width ?? Math.max(fs * 2.2, longest * fs * 0.55 + fs * 1.2);
  const h = n.height ?? Math.max(fs * 1.7, lines.length * fs * 1.25 + fs * 0.6);
  if (n.shape === 'circle') {
    const d = Math.max(w, h, (n.width ?? 0), (n.height ?? 0));
    const dd = n.width || n.height ? Math.max(n.width ?? 0, n.height ?? 0) : Math.max(longest * fs * 0.55 + fs * 0.8, fs * 1.8);
    return { w: dd || d, h: dd || d };
  }
  if (n.shape === 'ellipse') return { w: n.width ?? w * 1.2, h: n.height ?? h * 1.1 };
  return { w, h };
}

function diagramBox(ev: DiagramEvent): Box {
  const boxes = ev.nodes.map((n) => {
    const { w, h } = diagramNodeSize(n, ev);
    const ww = Math.max(w, 8);
    const hh = Math.max(h, 8);
    return { x: ev.position.x + n.x - ww / 2, y: ev.position.y + n.y - hh / 2, width: ww, height: hh };
  });
  return padBox(unionBoxes(boxes) ?? { x: ev.position.x, y: ev.position.y, width: 10, height: 10 }, ev.strokeWidth);
}

function graphBox(ev: GraphEvent): Box {
  const titleH = ev.title ? 110 : 0;
  return { x: ev.position.x - 50, y: ev.position.y - titleH - 10, width: ev.size.width + 100, height: ev.size.height + titleH + 60 };
}

/** Local box (without group offset) of an event; `part` = segment/part index for write/equation. */
export function eventLocalBox(ev: LessonEvent, script: Script | null, part: number | null = null): Box | null {
  const p = ev.position ?? { x: 0, y: 0 };
  switch (ev.type) {
    case 'write':
      return writeLayoutBox(ev, script, part);
    case 'text':
      return textBox(ev, script);
    case 'equation': {
      const est = equationBoxes(ev);
      if (part !== null && est.parts[part]) return est.parts[part];
      return est.box;
    }
    case 'highlight': {
      if (ev.box) return ev.box;
      if (ev.target && script) {
        const tb = getTargetBox(ev.target, script);
        if (tb) return padBox(tb, ev.padding);
      }
      return { x: p.x, y: p.y, width: 300, height: 90 };
    }
    case 'underline': {
      if (ev.target && script) {
        const tb = getTargetBox(ev.target, script);
        if (tb) return { x: tb.x, y: tb.y + tb.height + 2, width: tb.width, height: ev.strokeWidth * (ev.style === 'double' ? 4 : 3) + 8 };
      }
      return { x: p.x, y: p.y - ev.strokeWidth * 2, width: ev.width, height: ev.strokeWidth * 4 + 8 };
    }
    case 'circle': {
      if (ev.target && script) {
        const tb = getTargetBox(ev.target, script);
        if (tb) return padBox(tb, ev.padding + ev.strokeWidth);
      }
      const rx = ev.rx ?? ev.radius ?? 60;
      const ry = ev.ry ?? ev.radius ?? 60;
      return { x: p.x - rx, y: p.y - ry, width: rx * 2, height: ry * 2 };
    }
    case 'arrow':
    case 'line': {
      const a = ev.from;
      const b = ev.to;
      let pts: Point[] = [a, b];
      if (ev.type === 'arrow' && ev.curve) {
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const nx = (b.y - a.y) / len;
        const ny = -(b.x - a.x) / len;
        pts = [a, b, { x: (a.x + b.x) / 2 + nx * ev.curve * 0.5, y: (a.y + b.y) / 2 + ny * ev.curve * 0.5 }];
      }
      const bx = unionBoxes(pts.map((q) => ({ x: q.x, y: q.y, width: 0, height: 0 })))!;
      return padBox(bx, Math.max(ev.strokeWidth, ev.type === 'arrow' ? ev.headSize / 2 : 0));
    }
    case 'rectangle':
      return { x: p.x, y: p.y, width: ev.size.width, height: ev.size.height };
    case 'freehand': {
      const bx = unionBoxes(ev.points.map((q) => ({ x: q.x, y: q.y, width: 0, height: 0 })));
      return bx ? padBox(bx, ev.strokeWidth) : null;
    }
    case 'image': {
      const s = ev.size ?? { width: 480, height: 360 };
      return { x: p.x, y: p.y, width: s.width, height: s.height };
    }
    case 'graph':
      return graphBox(ev);
    case 'diagram':
      return diagramBox(ev);
    case 'group': {
      const kids = (ev.children ?? []).map((c) => eventLocalBox(c, script));
      const u = unionBoxes(kids);
      return u ? shift(u, p) : null;
    }
    default:
      return null;
  }
}

/** Bounding box of an event in canvas coordinates (including group offsets). */
export function getEventBox(ev: LessonEvent, script: Script): Box | null {
  const loc = locateEvent(script, ev.id);
  const offset = loc && loc.ev === ev ? loc.offset : loc?.offset ?? { x: 0, y: 0 };
  const b = eventLocalBox(ev, script);
  return b ? shift(b, offset) : null;
}

/** Box of a target reference ("id" or "id#N": segment N of a write / part N of an equation). */
export function getTargetBox(ref: string, script: Script): Box | null {
  const id = baseId(ref);
  const hash = ref.indexOf('#');
  const part = hash >= 0 ? parseInt(ref.slice(hash + 1), 10) : NaN;
  const loc = locateEvent(script, id);
  if (!loc) return null;
  const b = eventLocalBox(loc.ev, script, Number.isFinite(part) ? part : null);
  return b ? shift(b, loc.offset) : null;
}
