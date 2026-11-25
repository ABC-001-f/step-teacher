// `diagram` events: flowcharts / generic node-edge drawings and molecules (atoms + bonds).
import React from 'react';
import type { DiagramEdge, DiagramEvent, DiagramNode, Point } from '../../shared/types';
import { arrowHeadPath, dashReveal, ellipsePath, fmt, penEase, roundedRectPath, sub } from '../draw';
import { useFont } from '../fonts';
import { diagramNodeSize } from '../layout';
import { color, handwritingFont, type EventProps, sid, svgLayerStyle } from './common';
import { HandLabel } from './Write';

const ELEMENT_COLORS: Record<string, string> = {
  O: '#F87171',
  N: '#60A5FA',
  H: '#FFFFFF',
  C: '#FFFFFF',
  Cl: '#4ADE80',
  F: '#4ADE80',
  Br: '#FB923C',
  I: '#C084FC',
  S: '#FFD43B',
  P: '#FB923C',
  Na: '#C084FC',
  K: '#C084FC',
  Li: '#C084FC',
  Mg: '#4ADE80',
  Ca: '#4ADE80',
  Fe: '#FB923C',
  B: '#FDBA74',
  Si: '#E5E7EB',
};

/** Default colour of an atom label such as "O", "OH", "Cl", "NH2", "O⁻". */
export function elementColor(label: string): string | null {
  const m = /^[^A-Za-z]*([A-Z][a-z]?)/.exec(label);
  if (!m) return null;
  return ELEMENT_COLORS[m[1]] ?? ELEMENT_COLORS[m[1][0]] ?? null;
}

interface NodeGeom {
  n: DiagramNode;
  c: Point;
  w: number;
  h: number;
  fs: number;
}

/** Distance from the node centre to its border along the unit direction (ux, uy). */
function borderDistance(g: NodeGeom, ux: number, uy: number, kind: DiagramEvent['kind']): number {
  const { n, w, h, fs } = g;
  const ax = Math.abs(ux) || 1e-9;
  const ay = Math.abs(uy) || 1e-9;
  switch (n.shape) {
    case 'box':
      return Math.min(w / 2 / ax, h / 2 / ay);
    case 'circle':
      return Math.max(w, h) / 2;
    case 'ellipse': {
      const rx = w / 2;
      const ry = h / 2;
      return 1 / Math.sqrt((ux / rx) ** 2 + (uy / ry) ** 2);
    }
    case 'atom':
    case 'none':
    default: {
      if (!n.label) return 0;
      const len = n.label.length;
      const hw = (len <= 1 ? fs * 0.36 : (w / 2) * 0.92) + fs * 0.14;
      const hh = fs * (kind === 'molecule' ? 0.48 : 0.6);
      return Math.min(hw / ax, hh / ay);
    }
  }
}

export const Diagram: React.FC<EventProps<DiagramEvent>> = ({ ev, progress, ctx }) => {
  const font = useFont(handwritingFont(ctx), ctx.apiBase);
  if (!font) return null;
  const prefix = `${ctx.idPrefix}-${sid(ev.id)}`;
  const base = color(ev.color, ctx);
  const isMol = ev.kind === 'molecule';
  const sw = ev.strokeWidth;
  const geoms: Record<string, NodeGeom> = {};
  for (const n of ev.nodes) {
    const { w, h } = diagramNodeSize(n, ev);
    geoms[n.id] = { n, c: { x: ev.position.x + n.x, y: ev.position.y + n.y }, w, h, fs: n.fontSize ?? ev.fontSize };
  }
  const nodeColor = (n: DiagramNode) => {
    if (n.color) return color(n.color, ctx, base);
    if (isMol && (n.shape === 'atom' || n.shape === 'none')) return elementColor(n.label) ?? base;
    return base;
  };

  const weights = [...ev.nodes.map((n) => (n.label || n.shape === 'box' || n.shape === 'circle' || n.shape === 'ellipse' ? 1 : 0.15)), ...ev.edges.map(() => 0.7)];
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const slots: { s: number; e: number }[] = [];
  let acc = 0;
  for (const w of weights) {
    slots.push({ s: acc / total, e: (acc + w) / total });
    acc += w;
  }
  const out: React.ReactNode[] = [];

  ev.nodes.forEach((n, i) => {
    const p = sub(progress, slots[i].s, slots[i].e);
    if (p <= 0) return;
    const g = geoms[n.id];
    const col = nodeColor(n);
    const hasOutline = n.shape === 'box' || n.shape === 'circle' || n.shape === 'ellipse';
    if (hasOutline) {
      const op = penEase(sub(p, 0, 0.6));
      let d = '';
      if (n.shape === 'box') d = roundedRectPath(g.c.x - g.w / 2, g.c.y - g.h / 2, g.w, g.h, Math.min(14, g.h * 0.2));
      else if (n.shape === 'circle') d = ellipsePath(g.c.x, g.c.y, Math.max(g.w, g.h) / 2, Math.max(g.w, g.h) / 2);
      else d = ellipsePath(g.c.x, g.c.y, g.w / 2, g.h / 2);
      if (op > 0) out.push(<path key={`n${i}`} d={d} fill="none" stroke={col} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round" {...dashReveal(op)} />);
    }
    if (n.label) {
      const lp = hasOutline ? sub(p, 0.35, 1) : p;
      out.push(
        <HandLabel
          key={`l${i}`}
          font={font}
          text={n.label}
          x={g.c.x}
          y={g.c.y}
          align="center"
          anchor="middle"
          fontSize={g.fs}
          color={col}
          progress={lp}
          idPrefix={`${prefix}-n${i}`}
          strokeWidth={Math.max(1, g.fs / 40)}
        />,
      );
    }
  });

  ev.edges.forEach((e: DiagramEdge, j) => {
    const slot = slots[ev.nodes.length + j];
    const p = sub(progress, slot.s, slot.e);
    if (p <= 0) return;
    const ga = geoms[e.from];
    const gb = geoms[e.to];
    if (!ga || !gb) return;
    const dx = gb.c.x - ga.c.x;
    const dy = gb.c.y - ga.c.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const isBond = isMol || ['single', 'double', 'triple', 'wedge', 'hash'].includes(e.style);
    const gap = isBond ? 0 : 6;
    const da = borderDistance(ga, ux, uy, ev.kind) + gap;
    const db = borderDistance(gb, -ux, -uy, ev.kind) + gap;
    if (da + db >= len - 2) return;
    const a = { x: ga.c.x + ux * da, y: ga.c.y + uy * da };
    const b = { x: gb.c.x - ux * db, y: gb.c.y - uy * db };
    const col = e.color ? color(e.color, ctx, base) : base;
    const pe = penEase(e.label ? sub(p, 0, 0.75) : p);
    const nx = -uy;
    const ny = ux;
    const seg = (off: number, key: string, dashed = false, trimEnd = 0) => {
      const sx = a.x + nx * off;
      const sy = a.y + ny * off;
      const fullLen = Math.hypot(b.x - a.x, b.y - a.y) - trimEnd;
      const ex = sx + ux * fullLen * pe;
      const ey = sy + uy * fullLen * pe;
      return (
        <path
          key={key}
          d={`M${fmt(sx)},${fmt(sy)} L${fmt(ex)},${fmt(ey)}`}
          stroke={col}
          strokeWidth={sw}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={dashed ? `${sw * 3} ${sw * 2.5}` : undefined}
        />
      );
    };
    const style = e.style ?? (isMol ? 'single' : 'arrow');
    const bondGap = Math.max(sw * 1.9, 7);
    if (style === 'double') {
      out.push(seg(-bondGap / 2 - sw * 0.2, `e${j}a`), seg(bondGap / 2 + sw * 0.2, `e${j}b`));
    } else if (style === 'triple') {
      out.push(seg(-bondGap, `e${j}a`), seg(0, `e${j}b`), seg(bondGap, `e${j}c`));
    } else if (style === 'wedge') {
      const wd = Math.max(sw * 3, ev.fontSize * 0.32);
      const tip = { x: a.x + (b.x - a.x) * pe, y: a.y + (b.y - a.y) * pe };
      const half = (wd / 2) * pe;
      out.push(
        <path key={`e${j}`} d={`M${fmt(a.x)},${fmt(a.y)} L${fmt(tip.x + nx * half)},${fmt(tip.y + ny * half)} L${fmt(tip.x - nx * half)},${fmt(tip.y - ny * half)} Z`} fill={col} stroke={col} strokeWidth={1} strokeLinejoin="round" />,
      );
    } else if (style === 'hash') {
      const wd = Math.max(sw * 3, ev.fontSize * 0.32);
      const count = Math.max(4, Math.round(len / 14));
      const lines: React.ReactNode[] = [];
      for (let k = 0; k <= count; k++) {
        const f = k / count;
        if (f > pe + 1e-6) break;
        const cx = a.x + (b.x - a.x) * f;
        const cy = a.y + (b.y - a.y) * f;
        const half = Math.max(1.5, (wd / 2) * f);
        lines.push(<line key={k} x1={cx + nx * half} y1={cy + ny * half} x2={cx - nx * half} y2={cy - ny * half} stroke={col} strokeWidth={Math.max(2, sw * 0.6)} strokeLinecap="round" />);
      }
      out.push(<g key={`e${j}`}>{lines}</g>);
    } else if (style === 'arrow') {
      const head = Math.max(16, sw * 4.5);
      out.push(seg(0, `e${j}`, false, sw * 0.6));
      if (pe > 0.9) {
        out.push(
          <path key={`e${j}h`} d={arrowHeadPath(b, { x: ux, y: uy }, head * (0.5 + 0.5 * sub(pe, 0.9, 1)))} stroke={col} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" fill="none" />,
        );
      }
    } else {
      out.push(seg(0, `e${j}`, style === 'dashed'));
    }
    if (e.label) {
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const fs = ev.fontSize * 0.7;
      // put the label on the upper / left side of the edge
      let ox = nx;
      let oy = ny;
      if (oy > 0 || (Math.abs(oy) < 1e-6 && ox > 0)) {
        ox = -ox;
        oy = -oy;
      }
      const dist = fs * 0.8 + sw;
      out.push(
        <HandLabel
          key={`el${j}`}
          font={font}
          text={e.label}
          x={mid.x + ox * dist}
          y={mid.y + oy * dist}
          align={Math.abs(ox) > 0.8 ? (ox > 0 ? 'left' : 'right') : 'center'}
          anchor="middle"
          fontSize={fs}
          color={col}
          progress={sub(p, 0.7, 1)}
          idPrefix={`${prefix}-e${j}`}
        />,
      );
    }
  });

  return (
    <svg width={ctx.canvasWidth} height={ctx.canvasHeight} style={svgLayerStyle}>
      {out}
    </svg>
  );
};
