// Exact equation geometry: renders the KaTeX HTML of an equation into a hidden, unscaled DOM
// node and measures it synchronously (same styles as events/Equation.tsx). Used for targets
// (circle / highlight / underline on "eq" or "eq#N") and the editor's selection boxes.
// Measurements are cached only once the KaTeX fonts are loaded (so they are final).
import katex from 'katex';
import 'katex/dist/katex.min.css';
import type { Box, EquationEvent } from '../shared/types';

export const KATEX_SCALE = 1.21; // .katex { font-size: 1.21em }
export const EQUATION_PART_GAP_EM = 0.2;
export const EQUATION_LINE_HEIGHT = 1.2;

export function equationParts(ev: EquationEvent): { latex: string; color?: string | null }[] {
  return ev.parts && ev.parts.length ? ev.parts : [{ latex: ev.latex, color: null }];
}

const htmlCache = new Map<string, string>();

export function renderLatex(latex: string): { html: string; error: string | null } {
  const hit = htmlCache.get(latex);
  if (hit !== undefined) return { html: hit, error: null };
  try {
    const html = katex.renderToString(latex, {
      throwOnError: false,
      displayMode: false,
      output: 'html',
      strict: 'ignore',
      trust: false,
      errorColor: '#F87171',
    });
    if (htmlCache.size > 2000) htmlCache.clear();
    htmlCache.set(latex, html);
    return { html, error: null };
  } catch (err) {
    return { html: '', error: err instanceof Error ? err.message : String(err) };
  }
}

let katexFontsPromise: Promise<void> | null = null;
let fontsReady = false;

export const katexFontsReady = () => fontsReady;

/** Loads the KaTeX web fonts (they load lazily otherwise and could miss the frame capture). */
export function ensureKatexFonts(): Promise<void> {
  if (fontsReady) return Promise.resolve();
  if (!katexFontsPromise) {
    katexFontsPromise = (async () => {
      if (typeof document === 'undefined' || !document.fonts) {
        fontsReady = true;
        return;
      }
      const specs = [
        '1em KaTeX_Main',
        'italic 1em KaTeX_Main',
        'bold 1em KaTeX_Main',
        'italic 1em KaTeX_Math',
        'bold italic 1em KaTeX_Math',
        '1em KaTeX_AMS',
        '1em KaTeX_Size1',
        '1em KaTeX_Size2',
        '1em KaTeX_Size3',
        '1em KaTeX_Size4',
        '1em KaTeX_Caligraphic',
      ];
      await Promise.all(specs.map((s) => document.fonts.load(s, 'x+1=2').catch(() => [])));
      await document.fonts.ready;
      fontsReady = true;
    })();
  }
  return katexFontsPromise;
}

export interface EquationGeometry {
  box: Box;
  parts: Box[];
}

const measureCache = new Map<string, EquationGeometry>();

/** Measured geometry relative to the equation anchor (x = left edge, y = top). Null outside a browser. */
function measureRaw(latexes: string[], fontSize: number): { width: number; height: number; parts: Box[] } | null {
  if (typeof document === 'undefined' || !document.body) return null;
  const key = JSON.stringify([latexes, fontSize]);
  const hit = measureCache.get(key);
  if (hit) return { width: hit.box.width, height: hit.box.height, parts: hit.parts };
  const host = document.createElement('div');
  host.style.cssText = [
    'position:absolute',
    'left:-20000px',
    'top:0',
    'visibility:hidden',
    'pointer-events:none',
    'display:flex',
    'flex-direction:row',
    'align-items:baseline',
    `gap:${EQUATION_PART_GAP_EM * fontSize}px`,
    'white-space:nowrap',
    `font-size:${fontSize / KATEX_SCALE}px`,
    `line-height:${EQUATION_LINE_HEIGHT}`,
  ].join(';');
  for (const l of latexes) {
    const span = document.createElement('span');
    span.style.display = 'inline-block';
    span.innerHTML = renderLatex(l).html;
    host.appendChild(span);
  }
  document.body.appendChild(host);
  const hr = host.getBoundingClientRect();
  const parts: Box[] = [];
  host.childNodes.forEach((n) => {
    const el = n as HTMLElement;
    // tight box of the visible ink: union of the katex-html children
    const r = el.getBoundingClientRect();
    const inner = el.querySelector('.katex-html') as HTMLElement | null;
    let top = r.top;
    let bottom = r.bottom;
    if (inner) {
      const bases = inner.querySelectorAll(':scope > .base');
      if (bases.length) {
        top = Infinity;
        bottom = -Infinity;
        bases.forEach((b) => {
          const br = (b as HTMLElement).getBoundingClientRect();
          top = Math.min(top, br.top);
          bottom = Math.max(bottom, br.bottom);
        });
      }
    }
    parts.push({ x: r.left - hr.left, y: top - hr.top, width: r.width, height: Math.max(1, bottom - top) });
  });
  const out = { width: hr.width, height: hr.height, parts };
  document.body.removeChild(host);
  if (fontsReady) {
    if (measureCache.size > 1000) measureCache.clear();
    measureCache.set(key, { box: { x: 0, y: 0, width: out.width, height: out.height }, parts });
  }
  return out;
}

/**
 * Exact boxes (canvas coordinates, no group offset) of an equation and its parts, or null when
 * the DOM is unavailable. Only accurate once KaTeX fonts are loaded (see ensureKatexFonts).
 */
export function measureEquation(ev: EquationEvent): EquationGeometry | null {
  const parts = equationParts(ev);
  const m = measureRaw(
    parts.map((p) => p.latex),
    ev.fontSize,
  );
  if (!m) return null;
  let x = ev.position.x;
  if (ev.align === 'center') x -= m.width / 2;
  else if (ev.align === 'right') x -= m.width;
  const y = ev.position.y;
  // whole box: tight vertical extent of all parts
  const top = Math.min(...m.parts.map((p) => p.y));
  const bottom = Math.max(...m.parts.map((p) => p.y + p.height));
  return {
    box: { x, y: y + top, width: m.width, height: bottom - top },
    parts: m.parts.map((p) => ({ x: x + p.x, y: y + p.y, width: p.width, height: p.height })),
  };
}
