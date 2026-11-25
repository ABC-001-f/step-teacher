// Pen-drawn shapes: highlight, underline, circle, arrow, line, rectangle, freehand.
import React from 'react';
import { random } from 'remotion';
import type {
  ArrowEvent, Box, CircleEvent, FreehandEvent, HighlightEvent, LineEvent, Point, RectangleEvent, UnderlineEvent,
} from '../../shared/types';
import {
  arrowHeadPath, catmullRomPath, dashReveal, fmt, handLoopPoints, lerpPt, penEase, quadSplit, quadTAtFraction, roundedRectPath, sub,
} from '../draw';
import { useFont } from '../fonts';
import { getTargetBox, locateEvent } from '../layout';
import { baseId } from '../timeline';
import { color, handwritingFont, type EventProps, type RenderCtx, sid, svgLayerStyle } from './common';
import { useKatexFonts } from './Equation';
import { HandLabel } from './Write';

const Layer: React.FC<{ ctx: RenderCtx; children: React.ReactNode; style?: React.CSSProperties }> = ({ ctx, children, style }) => (
  <svg width={ctx.canvasWidth} height={ctx.canvasHeight} style={{ ...svgLayerStyle, ...style }}>
    {children}
  </svg>
);

/** Box of a target in the item's local coordinates; makes sure handwriting fonts are loaded first. */
export function useTargetBox(ref: string | null | undefined, ctx: RenderCtx): Box | null {
  const loc = ref ? locateEvent(ctx.script, baseId(ref)) : null;
  const fontName =
    loc && loc.ev.type === 'write'
      ? handwritingFont(ctx, loc.ev.font)
      : loc && loc.ev.type === 'text' && loc.ev.animation === 'handwriting'
        ? loc.ev.font || ctx.script.defaults?.font || 'Ink Free'
        : null;
  const font = useFont(fontName, ctx.apiBase);
  const isEq = !!loc && loc.ev.type === 'equation';
  const katexReady = useKatexFonts(isEq);
  if (!ref || !loc) return null;
  if (fontName && !font) return null;
  if (isEq && !katexReady) return null;
  const b = getTargetBox(ref, ctx.script);
  if (!b) return null;
  return { x: b.x - ctx.offset.x, y: b.y - ctx.offset.y, width: b.width, height: b.height };
}

// ------------------------------------------------------------------------------- highlight

export const Highlight: React.FC<EventProps<HighlightEvent>> = ({ ev, progress, ctx }) => {
  const target = useTargetBox(ev.target, ctx);
  let box: Box;
  if (ev.box) box = ev.box;
  else if (target) box = { x: target.x - ev.padding, y: target.y - ev.padding, width: target.width + 2 * ev.padding, height: target.height + 2 * ev.padding };
  else if (ev.target) return null; // target not ready
  else box = { x: ev.position.x, y: ev.position.y, width: 300, height: 90 };
  const col = color(ev.color, ctx, '#FFD43B');
  const seed = ev.id;
  // marker stroke with slightly rough top/bottom edges
  const N = Math.max(6, Math.round(box.width / 40));
  const top: Point[] = [];
  const bottom: Point[] = [];
  const amp = Math.min(6, box.height * 0.06);
  for (let i = 0; i <= N; i++) {
    const x = box.x + (box.width * i) / N;
    top.push({ x, y: box.y + (random(`${seed}t${i}`) - 0.5) * 2 * amp });
    bottom.push({ x, y: box.y + box.height + (random(`${seed}b${i}`) - 0.5) * 2 * amp });
  }
  const capL = (random(`${seed}cl`) - 0.5) * amp * 2;
  const capR = (random(`${seed}cr`) - 0.5) * amp * 2;
  const d =
    `M${fmt(top[0].x + capL)},${fmt(top[0].y)} ` +
    top.slice(1).map((p) => `L${fmt(p.x)},${fmt(p.y)}`).join(' ') +
    ` L${fmt(bottom[N].x + capR)},${fmt(bottom[N].y)} ` +
    bottom.slice(0, N).reverse().map((p) => `L${fmt(p.x)},${fmt(p.y)}`).join(' ') +
    ' Z';
  const p = penEase(progress);
  const clipId = `${ctx.idPrefix}-${sid(ev.id)}-hl`;
  const reveal = box.x - amp * 2 + (box.width + amp * 4) * p;
  return (
    <Layer ctx={ctx}>
      <defs>
        <clipPath id={clipId}>
          <rect x={box.x - amp * 3} y={box.y - amp * 3} width={Math.max(0, reveal - box.x + amp * 3)} height={box.height + amp * 6} />
        </clipPath>
      </defs>
      <path d={d} fill={col} fillOpacity={ev.alpha ?? 0.3} stroke={col} strokeOpacity={(ev.alpha ?? 0.3) * 0.5} strokeWidth={3} strokeLinejoin="round" clipPath={`url(#${clipId})`} />
    </Layer>
  );
};

// ------------------------------------------------------------------------------- underline

export const Underline: React.FC<EventProps<UnderlineEvent>> = ({ ev, progress, ctx }) => {
  const target = useTargetBox(ev.target, ctx);
  if (ev.target && !target) return null;
  const sw = ev.strokeWidth;
  const x1 = target ? target.x - sw : ev.position.x;
  const x2 = target ? target.x + target.width + sw : ev.position.x + ev.width;
  const y = target ? target.y + target.height + sw * 1.2 : ev.position.y;
  const col = color(ev.color, ctx, '#FFD43B');
  const w = x2 - x1;
  const sag = (random(ev.id + 's') - 0.3) * Math.min(10, w * 0.02);
  const rise = (random(ev.id + 'r') - 0.5) * Math.min(8, w * 0.015);
  const straight = (dy: number) =>
    `M${fmt(x1)},${fmt(y + dy)} Q${fmt(x1 + w / 2)},${fmt(y + dy + sag)} ${fmt(x2)},${fmt(y + dy + rise)}`;
  const paths: string[] = [];
  if (ev.style === 'wavy') {
    const amp = Math.max(4, sw * 1.4);
    const wl = Math.max(18, sw * 6);
    const n = Math.max(2, Math.round(w / wl));
    const step = w / n;
    let d = `M${fmt(x1)},${fmt(y)}`;
    for (let i = 0; i < n; i++) {
      const xa = x1 + i * step;
      d += ` Q${fmt(xa + step / 4)},${fmt(y - amp)} ${fmt(xa + step / 2)},${fmt(y)} Q${fmt(xa + (3 * step) / 4)},${fmt(y + amp)} ${fmt(xa + step)},${fmt(y)}`;
    }
    paths.push(d);
  } else if (ev.style === 'double') {
    paths.push(straight(-sw * 1.1), straight(sw * 1.1));
  } else {
    paths.push(straight(0));
  }
  return (
    <Layer ctx={ctx}>
      {paths.map((d, i) => {
        const p = paths.length === 2 ? penEase(sub(progress, i * 0.45, 0.55 + i * 0.45)) : penEase(progress);
        if (p <= 0) return null;
        return <path key={i} d={d} fill="none" stroke={col} strokeWidth={sw} strokeLinecap="round" {...dashReveal(p)} />;
      })}
    </Layer>
  );
};

// ------------------------------------------------------------------------------- circle

export const Circle: React.FC<EventProps<CircleEvent>> = ({ ev, progress, ctx }) => {
  const target = useTargetBox(ev.target, ctx);
  if (ev.target && !target) return null;
  let cx: number;
  let cy: number;
  let rx: number;
  let ry: number;
  if (target) {
    cx = target.x + target.width / 2;
    cy = target.y + target.height / 2;
    // ellipse that encloses the box (+padding): scale box half-size by sqrt(2), but keep it snug
    rx = target.width / 2 + ev.padding + target.height * 0.18;
    ry = target.height / 2 + ev.padding * 0.8;
  } else {
    cx = ev.position.x;
    cy = ev.position.y;
    rx = ev.rx ?? ev.radius ?? 60;
    ry = ev.ry ?? ev.radius ?? 60;
  }
  const pts = handLoopPoints(cx, cy, rx, ry, ev.id);
  const d = catmullRomPath(pts);
  const p = penEase(progress);
  if (p <= 0) return null;
  return (
    <Layer ctx={ctx}>
      <path d={d} fill="none" stroke={color(ev.color, ctx, '#FFD43B')} strokeWidth={ev.strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...dashReveal(p)} />
    </Layer>
  );
};

// ------------------------------------------------------------------------------- arrow

export const Arrow: React.FC<EventProps<ArrowEvent>> = ({ ev, progress, ctx }) => {
  const font = useFont(ev.label ? handwritingFont(ctx) : null, ctx.apiBase);
  const a = ev.from;
  const b = ev.to;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = (b.y - a.y) / len;
  const ny = -(b.x - a.x) / len;
  const c: Point = { x: (a.x + b.x) / 2 + nx * (ev.curve ?? 0), y: (a.y + b.y) / 2 + ny * (ev.curve ?? 0) };
  const col = color(ev.color, ctx);
  const hasLabel = !!ev.label;
  const shaftP = penEase(sub(progress, 0, hasLabel ? 0.62 : 0.8));
  const headP = sub(progress, hasLabel ? 0.6 : 0.78, hasLabel ? 0.72 : 0.95);
  const labelP = sub(progress, 0.68, 1);
  const sw = ev.strokeWidth;
  const head = ev.headSize;
  // shaft trimmed so it doesn't poke through the head tip
  const trimEnd = head > 0 ? Math.min(0.25, (sw * 0.8) / len) : 0;
  const trimStart = ev.doubleHead && head > 0 ? Math.min(0.25, (sw * 0.8) / len) : 0;
  const t0 = quadTAtFraction(a, c, b, trimStart);
  const t1 = quadTAtFraction(a, c, b, trimStart + (1 - trimStart - trimEnd) * shaftP);
  const parts: React.ReactNode[] = [];
  if (shaftP > 0 && t1 > t0) {
    // [t0, t1] sub-curve: split at t1, then drop the first t0/t1 part
    const [p0, c1, e1] = quadSplit(a, c, b, t1);
    const u = t1 > 0 ? t0 / t1 : 0;
    const startPt = (() => {
      const q0 = lerpPt(p0, c1, u);
      const q1 = lerpPt(c1, e1, u);
      return { s: lerpPt(q0, q1, u), c: q1 };
    })();
    const d = `M${fmt(startPt.s.x)},${fmt(startPt.s.y)} Q${fmt(startPt.c.x)},${fmt(startPt.c.y)} ${fmt(e1.x)},${fmt(e1.y)}`;
    parts.push(
      <path
        key="shaft"
        d={d}
        fill="none"
        stroke={col}
        strokeWidth={sw}
        strokeLinecap="round"
        strokeDasharray={ev.dashed ? `${sw * 3} ${sw * 2.5}` : undefined}
      />,
    );
  }
  if (headP > 0 && head > 0) {
    const size = head * (0.4 + 0.6 * headP);
    const dirEnd = { x: b.x - c.x, y: b.y - c.y };
    parts.push(
      <path key="h1" d={arrowHeadPath(b, dirEnd, size)} fill="none" stroke={col} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" opacity={Math.min(1, headP * 2)} />,
    );
    if (ev.doubleHead) {
      const dirStart = { x: a.x - c.x, y: a.y - c.y };
      parts.push(
        <path key="h2" d={arrowHeadPath(a, dirStart, size)} fill="none" stroke={col} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" opacity={Math.min(1, headP * 2)} />,
      );
    }
  }
  if (hasLabel && labelP > 0 && font) {
    const mid = { x: 0.25 * a.x + 0.5 * c.x + 0.25 * b.x, y: 0.25 * a.y + 0.5 * c.y + 0.25 * b.y };
    const fs = Math.max(28, Math.min(56, sw * 8));
    // place the label on the outer side of the bend (or above a straight arrow)
    let sx = nx;
    let sy = ny;
    if ((ev.curve ?? 0) < 0) {
      sx = -nx;
      sy = -ny;
    } else if (!ev.curve && sy > 0) {
      sx = -nx;
      sy = -ny;
    }
    const dist = fs * 0.75 + sw;
    parts.push(
      <HandLabel
        key="label"
        font={font}
        text={ev.label!}
        x={mid.x + sx * dist}
        y={mid.y + sy * dist}
        fontSize={fs}
        align={Math.abs(sx) > 0.7 ? (sx > 0 ? 'left' : 'right') : 'center'}
        anchor="middle"
        color={color(ev.labelColor ?? ev.color, ctx)}
        progress={labelP}
        idPrefix={`${ctx.idPrefix}-${sid(ev.id)}-lbl`}
      />,
    );
  }
  return <Layer ctx={ctx}>{parts}</Layer>;
};

// ------------------------------------------------------------------------------- line

export const Line: React.FC<EventProps<LineEvent>> = ({ ev, progress, ctx }) => {
  const p = penEase(progress);
  if (p <= 0) return null;
  const end = lerpPt(ev.from, ev.to, p);
  return (
    <Layer ctx={ctx}>
      <path
        d={`M${fmt(ev.from.x)},${fmt(ev.from.y)} L${fmt(end.x)},${fmt(end.y)}`}
        stroke={color(ev.color, ctx)}
        strokeWidth={ev.strokeWidth}
        strokeLinecap="round"
        strokeDasharray={ev.dashed ? `${ev.strokeWidth * 3} ${ev.strokeWidth * 2.5}` : undefined}
        fill="none"
      />
    </Layer>
  );
};

// ------------------------------------------------------------------------------- rectangle

export const Rectangle: React.FC<EventProps<RectangleEvent>> = ({ ev, progress, ctx }) => {
  const col = color(ev.color, ctx);
  const hasFill = !!ev.fill;
  const strokeP = penEase(sub(progress, 0, hasFill ? 0.75 : 1));
  const fillP = hasFill ? sub(progress, 0.65, 1) : 0;
  const d = roundedRectPath(ev.position.x, ev.position.y, ev.size.width, ev.size.height, ev.cornerRadius ?? 0);
  return (
    <Layer ctx={ctx}>
      {hasFill && fillP > 0 ? <path d={d} fill={color(ev.fill, ctx)} opacity={fillP} stroke="none" /> : null}
      {ev.strokeWidth > 0 && strokeP > 0 ? (
        <path d={d} fill="none" stroke={col} strokeWidth={ev.strokeWidth} strokeLinejoin="round" strokeLinecap="round" {...dashReveal(strokeP)} />
      ) : null}
    </Layer>
  );
};

// ------------------------------------------------------------------------------- freehand

export const Freehand: React.FC<EventProps<FreehandEvent>> = ({ ev, progress, ctx }) => {
  const p = penEase(progress);
  if (p <= 0 || ev.points.length < 2) return null;
  const d = catmullRomPath(ev.points, ev.closed);
  return (
    <Layer ctx={ctx}>
      <path d={d} fill="none" stroke={color(ev.color, ctx)} strokeWidth={ev.strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...dashReveal(p)} />
    </Layer>
  );
};
