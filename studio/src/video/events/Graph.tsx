// `graph` events: cartesian plots, bar charts and number lines, drawn progressively.
import type { Font } from 'opentype.js';
import React from 'react';
import type { Box, GraphEvent, Point } from '../../shared/types';
import { arrowHeadTriangle, easeOutBack, fmt, lighten, penEase, sub } from '../draw';
import { useFont } from '../fonts';
import { compileExpr } from '../mathExpr';
import { color, handwritingFont, type EventProps, type RenderCtx, sid, svgLayerStyle } from './common';
import { HandLabel } from './Write';

/** 1, 2, 5 × 10^k step giving roughly `target` intervals over `range`. */
export function niceStep(range: number, target = 10): number {
  if (!(range > 0)) return 1;
  const raw = range / target;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  const m = n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10;
  return m * mag;
}

export function ticksFor(min: number, max: number, step: number): number[] {
  const out: number[] = [];
  if (!(step > 0)) return out;
  const start = Math.ceil(min / step - 1e-9) * step;
  for (let v = start, i = 0; v <= max + step * 1e-9 && i < 500; v += step, i++) {
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return out;
}

export const formatNum = (v: number) => {
  if (Math.abs(v) >= 1e5 || (Math.abs(v) < 1e-3 && v !== 0)) return v.toExponential(1);
  const r = Math.round(v * 1000) / 1000;
  return String(r).replace('-', '−');
};

/** Stage allocation: each stage gets a sub-range of [0,1] proportional to its weight. */
function stages(weights: number[]): { start: number; end: number }[] {
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let t = 0;
  return weights.map((w) => {
    const s = t / total;
    t += w;
    return { start: s, end: t / total };
  });
}

/** First fraction f (by length) of a polyline. */
function partialPolyline(pts: Point[], f: number): Point[] {
  if (f >= 1 || pts.length < 2) return pts;
  if (f <= 0) return [pts[0]];
  const lens: number[] = [0];
  for (let i = 1; i < pts.length; i++) lens.push(lens[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const target = lens[lens.length - 1] * f;
  const out: Point[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    if (lens[i] >= target) {
      const seg = lens[i] - lens[i - 1] || 1;
      const u = (target - lens[i - 1]) / seg;
      out.push({ x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * u, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * u });
      return out;
    }
    out.push(pts[i]);
  }
  return out;
}

const polyD = (pts: Point[]) => (pts.length ? `M${pts.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(' L')}` : '');

const PenTip: React.FC<{ x: number; y: number; col: string; r: number }> = ({ x, y, col, r }) => (
  <g>
    <circle cx={x} cy={y} r={r * 2.4} fill={lighten(col, 0.3)} opacity={0.25} />
    <circle cx={x} cy={y} r={r} fill={lighten(col, 0.6)} opacity={0.95} />
  </g>
);

interface Frame {
  x0: number;
  y0: number;
  w: number;
  h: number;
  X: (x: number) => number;
  Y: (y: number) => number;
}

function makeFrame(ev: GraphEvent): Frame {
  const [xmin, xmax] = ev.xRange;
  const [ymin, ymax] = ev.yRange;
  const x0 = ev.position.x;
  const y0 = ev.position.y;
  const w = ev.size.width;
  const h = ev.size.height;
  return {
    x0, y0, w, h,
    X: (x: number) => x0 + ((x - xmin) / (xmax - xmin || 1)) * w,
    Y: (y: number) => y0 + h - ((y - ymin) / (ymax - ymin || 1)) * h,
  };
}

interface Common {
  ev: GraphEvent;
  ctx: RenderCtx;
  font: Font | null;
  prefix: string;
  axisCol: string;
  labelFs: number;
}

/** Axes with arrowheads; returns elements. `p` = drawing progress of the axes. */
function axes(c: Common, f: Frame, p: number, xAxisY: number, yAxisX: number, opts: { bothEnds: boolean; yAxis: boolean }): React.ReactNode[] {
  if (p <= 0) return [];
  const out: React.ReactNode[] = [];
  const ext = 22;
  const sw = 3;
  const pe = penEase(p);
  // x axis: from left (or centre) outward
  const xl = f.x0 - (opts.bothEnds ? ext : 0);
  const xr = f.x0 + f.w + ext;
  const xEnd = xl + (xr - xl) * pe;
  out.push(<path key="xa" d={`M${fmt(xl)},${fmt(xAxisY)} L${fmt(xEnd)},${fmt(xAxisY)}`} stroke={c.axisCol} strokeWidth={sw} strokeLinecap="round" fill="none" />);
  if (opts.yAxis) {
    const yb = f.y0 + f.h + (opts.bothEnds ? ext : 0);
    const yt = f.y0 - ext;
    const yEnd = yb + (yt - yb) * pe;
    out.push(<path key="ya" d={`M${fmt(yAxisX)},${fmt(yb)} L${fmt(yAxisX)},${fmt(yEnd)}`} stroke={c.axisCol} strokeWidth={sw} strokeLinecap="round" fill="none" />);
  }
  if (p >= 0.85) {
    const o = sub(p, 0.85, 1);
    out.push(<path key="xh" d={arrowHeadTriangle({ x: xr + 4, y: xAxisY }, { x: 1, y: 0 }, 18)} fill={c.axisCol} opacity={o} />);
    if (opts.bothEnds) out.push(<path key="xh2" d={arrowHeadTriangle({ x: xl - 4, y: xAxisY }, { x: -1, y: 0 }, 18)} fill={c.axisCol} opacity={o} />);
    if (opts.yAxis) {
      out.push(<path key="yh" d={arrowHeadTriangle({ x: yAxisX, y: f.y0 - ext - 4 }, { x: 0, y: -1 }, 18)} fill={c.axisCol} opacity={o} />);
      if (opts.bothEnds) out.push(<path key="yh2" d={arrowHeadTriangle({ x: yAxisX, y: f.y0 + f.h + ext + 4 }, { x: 0, y: 1 }, 18)} fill={c.axisCol} opacity={o} />);
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------ cartesian

function Cartesian({ c, progress }: { c: Common; progress: number }): React.ReactNode {
  const { ev, ctx, font, prefix, axisCol, labelFs } = c;
  const f = makeFrame(ev);
  const [xmin, xmax] = ev.xRange;
  const [ymin, ymax] = ev.yRange;
  const xAxisY = ymin <= 0 && ymax >= 0 ? f.Y(0) : f.Y(ymin);
  const yAxisX = xmin <= 0 && xmax >= 0 ? f.X(0) : f.X(xmin);
  const originInside = xmin < 0 && xmax > 0 && ymin < 0 && ymax > 0;
  const stepX = ev.gridStep ?? niceStep(xmax - xmin);
  const stepY = ev.gridStep ?? niceStep(ymax - ymin);

  const weights = [1.1, ev.showTicks ? 0.7 : 0.01, ev.title || ev.xLabel || ev.yLabel ? 0.6 : 0.01];
  ev.functions.forEach(() => weights.push(2.2));
  ev.shade.forEach(() => weights.push(0.6));
  ev.series.forEach(() => weights.push(1.3));
  ev.lines.forEach(() => weights.push(0.6));
  ev.points.forEach(() => weights.push(0.4));
  const st = stages(weights);
  const sp = (i: number) => sub(progress, st[i].start, st[i].end);
  let k = 3;
  const clipId = `${prefix}-plot`;
  const out: React.ReactNode[] = [];
  const back: React.ReactNode[] = [];

  // grid
  const axesP = sp(0);
  if (ev.grid && axesP > 0) {
    const gx = ticksFor(xmin, xmax, stepX);
    const gy = ticksFor(ymin, ymax, stepY);
    const pe = penEase(axesP);
    back.push(
      <g key="grid" stroke={axisCol} strokeOpacity={0.18} strokeWidth={1.5}>
        {gx.map((x, i) => (
          <line key={`gx${i}`} x1={f.X(x)} x2={f.X(x)} y1={f.y0 + f.h} y2={f.y0 + f.h - f.h * pe} />
        ))}
        {gy.map((y, i) => (
          <line key={`gy${i}`} y1={f.Y(y)} y2={f.Y(y)} x1={f.x0} x2={f.x0 + f.w * pe} />
        ))}
      </g>,
    );
  }
  out.push(...axes(c, f, axesP, xAxisY, yAxisX, { bothEnds: originInside, yAxis: true }));

  // ticks + labels
  const tickP = sp(1);
  if (ev.showTicks && tickP > 0) {
    const xs = ticksFor(xmin, xmax, stepX).filter((x) => Math.abs(x) > 1e-12 || !originInside);
    const ys = ticksFor(ymin, ymax, stepY).filter((y) => Math.abs(y) > 1e-12 || !originInside);
    const everyX = xs.length > 14 ? 2 : 1;
    const everyY = ys.length > 14 ? 2 : 1;
    const all = xs.length + ys.length;
    xs.forEach((x, i) => {
      const lp = sub(tickP, (i / all) * 0.7, (i / all) * 0.7 + 0.3);
      if (lp <= 0) return;
      const px = f.X(x);
      out.push(<line key={`tx${i}`} x1={px} x2={px} y1={xAxisY - 7} y2={xAxisY + 7} stroke={axisCol} strokeWidth={2.5} opacity={Math.min(1, lp * 3)} />);
      if (i % everyX === 0)
        out.push(
          <HandLabel key={`lx${i}`} font={font} text={formatNum(x)} x={px} y={xAxisY + 12} anchor="top" fontSize={labelFs} color={axisCol} progress={lp} idPrefix={`${prefix}-lx${i}`} />,
        );
    });
    ys.forEach((y, j) => {
      const i = xs.length + j;
      const lp = sub(tickP, (i / all) * 0.7, (i / all) * 0.7 + 0.3);
      if (lp <= 0) return;
      const py = f.Y(y);
      out.push(<line key={`ty${j}`} x1={yAxisX - 7} x2={yAxisX + 7} y1={py} y2={py} stroke={axisCol} strokeWidth={2.5} opacity={Math.min(1, lp * 3)} />);
      if (j % everyY === 0)
        out.push(
          <HandLabel key={`ly${j}`} font={font} text={formatNum(y)} x={yAxisX - 12} y={py} align="right" anchor="middle" fontSize={labelFs} color={axisCol} progress={lp} idPrefix={`${prefix}-ly${j}`} />,
        );
    });
    if (originInside) {
      out.push(
        <HandLabel key="l0" font={font} text="0" x={yAxisX - 12} y={xAxisY + 12} align="right" anchor="top" fontSize={labelFs} color={axisCol} progress={tickP} idPrefix={`${prefix}-l0`} />,
      );
    }
  }

  // axis labels + title
  const lblP = sp(2);
  if (lblP > 0) {
    const big = labelFs * 1.35;
    if (ev.xLabel)
      out.push(
        <HandLabel key="xl" font={font} text={ev.xLabel} x={f.x0 + f.w + 34} y={xAxisY} align="left" anchor="middle" fontSize={big} color={axisCol} progress={lblP} idPrefix={`${prefix}-xl`} />,
      );
    if (ev.yLabel)
      out.push(
        <HandLabel key="yl" font={font} text={ev.yLabel} x={yAxisX + 20} y={f.y0 - 22} align="left" anchor="middle" fontSize={big} color={axisCol} progress={lblP} idPrefix={`${prefix}-yl`} />,
      );
    if (ev.title)
      out.push(
        <HandLabel key="title" font={font} text={ev.title} x={f.x0 + f.w / 2} y={f.y0 - 84} align="center" anchor="middle" fontSize={labelFs * 1.6} color={color(ev.color, ctx)} progress={lblP} idPrefix={`${prefix}-title`} />,
      );
  }

  // label spots: reserved boxes (points, title area) + greedy placement of function labels
  const spanY = ymax - ymin;
  const reserved: Box[] = ev.points.map((pt) => ({ x: f.X(pt.x) - 14, y: f.Y(pt.y) - 14, width: 28, height: 28 }));
  const fnLabelSpots = ev.functions.map((fn) => {
    if (!fn.label) return null;
    const fx = compileExpr(fn.expr);
    const lfs = labelFs * 1.25;
    const w = fn.label.length * lfs * 0.48;
    const hgt = lfs * 1.1;
    const a = Math.max(xmin, fn.domain ? fn.domain[0] : xmin);
    const b = Math.min(xmax, fn.domain ? fn.domain[1] : xmax);
    const N = 80;
    for (let s = N; s >= 0; s--) {
      const x = a + ((b - a) * s) / N;
      const y = fx(x);
      if (!Number.isFinite(y) || y < ymin + spanY * 0.04 || y > ymax - spanY * 0.12) continue;
      const slope = (fx(x + (b - a) / N) - fx(x - (b - a) / N)) * f.h / spanY;
      const px = f.X(x);
      const py = f.Y(y);
      // rising curve: label up-left of the point; falling: up-right
      const align: 'left' | 'right' = slope >= 0 ? 'right' : 'left';
      const lx = align === 'right' ? px - 14 : px + 14;
      const ly = py - lfs * 0.85;
      const box: Box = { x: align === 'right' ? lx - w : lx, y: ly - hgt / 2, width: w, height: hgt };
      if (box.x < f.x0 || box.x + box.width > f.x0 + f.w + 30 || box.y < f.y0) continue;
      // the label must not cover any curve
      let hitsCurve = false;
      for (const other of ev.functions) {
        const g = compileExpr(other.expr);
        for (let k = 0; k <= 12 && !hitsCurve; k++) {
          const xx = xmin + ((box.x + (box.width * k) / 12 - f.x0) / f.w) * (xmax - xmin);
          const yy = f.Y(g(xx));
          if (Number.isFinite(yy) && yy > box.y - 6 && yy < box.y + box.height + 6) hitsCurve = true;
        }
      }
      if (hitsCurve) continue;
      if (reserved.some((r) => r.x < box.x + box.width && box.x < r.x + r.width && r.y < box.y + box.height && box.y < r.y + r.height)) continue;
      reserved.push(box);
      return { x: lx, y: ly, align };
    }
    return null;
  });

  // functions
  ev.functions.forEach((fn, i) => {
    const p = sp(k++);
    if (p <= 0) return;
    const fx = compileExpr(fn.expr);
    const col = color(fn.color, ctx, '#FFD43B');
    const a = Math.max(xmin, fn.domain ? fn.domain[0] : xmin);
    const b = Math.min(xmax, fn.domain ? fn.domain[1] : xmax);
    if (!(b > a)) return;
    const N = 400;
    const paths: Point[][] = [];
    let cur: Point[] = [];
    let prevY = NaN;
    for (let s = 0; s <= N; s++) {
      const x = a + ((b - a) * s) / N;
      const y = fx(x);
      const bad = !Number.isFinite(y) || y > ymax + spanY * 2 || y < ymin - spanY * 2;
      const jump = Number.isFinite(prevY) && Number.isFinite(y) && Math.abs(y - prevY) > spanY * 0.9 && (y > ymax || y < ymin || prevY > ymax || prevY < ymin);
      if (bad || jump) {
        if (cur.length > 1) paths.push(cur);
        cur = [];
        if (jump && !bad) cur.push({ x: f.X(x), y: f.Y(y) });
      } else {
        cur.push({ x: f.X(x), y: f.Y(y) });
      }
      prevY = y;
    }
    if (cur.length > 1) paths.push(cur);
    const pe = penEase(p);
    const xcur = a + (b - a) * pe;
    const fcid = `${prefix}-f${i}`;
    const sw = fn.strokeWidth ?? 4;
    out.push(
      <g key={`fn${i}`}>
        <defs>
          <clipPath id={fcid}>
            <rect x={f.x0 - 2} y={f.y0 - 2} width={Math.max(0, f.X(xcur) - f.x0 + sw)} height={f.h + 4} />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <path d={paths.map(polyD).join(' ')} fill="none" stroke={col} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" clipPath={`url(#${fcid})`} />
        </g>
      </g>,
    );
    const yc = fx(xcur);
    if (p < 1 && Number.isFinite(yc) && yc >= ymin && yc <= ymax) out.push(<PenTip key={`ft${i}`} x={f.X(xcur)} y={f.Y(yc)} col={col} r={sw * 0.9} />);
    if (fn.label && p > 0.85) {
      const spot = fnLabelSpots[i];
      if (spot)
        out.push(
          <HandLabel key={`fl${i}`} font={font} text={fn.label} x={spot.x} y={spot.y} align={spot.align} anchor="middle" fontSize={labelFs * 1.25} color={col} progress={sub(p, 0.85, 1)} idPrefix={`${prefix}-fl${i}`} />,
        );
    }
  });

  // shaded regions
  ev.shade.forEach((sh, i) => {
    const p = sp(k++);
    if (p <= 0) return;
    const f1 = compileExpr(sh.expr);
    const f2 = sh.expr2 ? compileExpr(sh.expr2) : () => 0;
    const a = Math.max(xmin, Math.min(sh.from, sh.to));
    const b = Math.min(xmax, Math.max(sh.from, sh.to));
    if (!(b > a)) return;
    const N = 160;
    const top: Point[] = [];
    const bot: Point[] = [];
    const cl = (y: number) => Math.max(ymin, Math.min(ymax, Number.isFinite(y) ? y : 0));
    for (let s = 0; s <= N; s++) {
      const x = a + ((b - a) * s) / N;
      top.push({ x: f.X(x), y: f.Y(cl(f1(x))) });
      bot.push({ x: f.X(x), y: f.Y(cl(f2(x))) });
    }
    const d = polyD([...top, ...bot.reverse()]) + ' Z';
    back.push(<path key={`sh${i}`} d={d} fill={color(sh.color, ctx, '#60A5FA')} fillOpacity={(sh.alpha ?? 0.25) * penEase(p)} stroke="none" />);
  });

  // series
  ev.series.forEach((se, i) => {
    const p = sp(k++);
    if (p <= 0) return;
    const col = color(se.color, ctx, '#60A5FA');
    const pts = se.points.map(([x, y]) => ({ x: f.X(x), y: f.Y(y) }));
    const part = partialPolyline(pts, penEase(p));
    const sw = se.strokeWidth ?? 4;
    out.push(
      <path key={`se${i}`} d={polyD(part)} fill="none" stroke={col} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={se.dashed ? `${sw * 3} ${sw * 2.5}` : undefined} />,
    );
    if (se.showPoints !== false) {
      const n = pts.length;
      pts.forEach((pt, j) => {
        const appear = n > 1 ? j / (n - 1) : 0;
        const q = sub(penEase(p), appear - 0.02, appear + 0.12);
        if (q <= 0) return;
        out.push(<circle key={`sp${i}-${j}`} cx={pt.x} cy={pt.y} r={sw * 1.6 * easeOutBack(q)} fill={col} />);
      });
    }
    if (se.label && p > 0.8) {
      const last = pts[pts.length - 1];
      out.push(
        <HandLabel key={`sl${i}`} font={font} text={se.label} x={last.x + 14} y={last.y - labelFs} align="left" anchor="middle" fontSize={labelFs * 1.2} color={col} progress={sub(p, 0.8, 1)} idPrefix={`${prefix}-sl${i}`} />,
      );
    }
  });

  // reference lines
  ev.lines.forEach((ln, i) => {
    const p = sp(k++);
    if (p <= 0) return;
    const col = color(ln.color, ctx, '#9CA3AF');
    let a: Point;
    let b: Point;
    if (ln.x != null) {
      a = { x: f.X(ln.x), y: f.y0 + f.h };
      b = { x: f.X(ln.x), y: f.y0 };
    } else if (ln.y != null) {
      a = { x: f.x0, y: f.Y(ln.y) };
      b = { x: f.x0 + f.w, y: f.Y(ln.y) };
    } else return;
    const pe = penEase(sub(p, 0, 0.75));
    const e = { x: a.x + (b.x - a.x) * pe, y: a.y + (b.y - a.y) * pe };
    out.push(
      <path key={`rl${i}`} d={`M${fmt(a.x)},${fmt(a.y)} L${fmt(e.x)},${fmt(e.y)}`} stroke={col} strokeWidth={3} strokeDasharray={ln.dashed !== false ? '12 9' : undefined} fill="none" />,
    );
    if (ln.label) {
      const lp = sub(p, 0.7, 1);
      const isV = ln.x != null;
      out.push(
        <HandLabel key={`rll${i}`} font={font} text={ln.label} x={isV ? b.x + 10 : b.x - 6} y={isV ? b.y + labelFs * 0.7 : b.y - labelFs * 0.75} align={isV ? 'left' : 'right'} anchor="middle" fontSize={labelFs * 1.15} color={col} progress={lp} idPrefix={`${prefix}-rll${i}`} />,
      );
    }
  });

  // points
  ev.points.forEach((pt, i) => {
    const p = sp(k++);
    if (p <= 0) return;
    const col = color(pt.color, ctx);
    const px = f.X(pt.x);
    const py = f.Y(pt.y);
    const r = 9 * easeOutBack(sub(p, 0, 0.5));
    out.push(<circle key={`pt${i}`} cx={px} cy={py} r={Math.max(0, r)} fill={col} />);
    if (pt.label) {
      // away from the axes: left of the y-axis → label on the left; below the x-axis → label below
      const lfs = labelFs * 1.15;
      let right = px >= yAxisX;
      const estW = pt.label.length * lfs * 0.48;
      if (right && px + 16 + estW > f.x0 + f.w + 40) right = false;
      if (!right && px - 16 - estW < f.x0 - 40) right = true;
      const below = py > xAxisY + 2;
      out.push(
        <HandLabel key={`ptl${i}`} font={font} text={pt.label} x={right ? px + 14 : px - 14} y={below ? py + lfs * 0.85 : py - lfs * 0.85} align={right ? 'left' : 'right'} anchor="middle" fontSize={lfs} color={col} progress={sub(p, 0.35, 1)} idPrefix={`${prefix}-ptl${i}`} />,
      );
    }
  });

  return (
    <>
      <defs>
        <clipPath id={clipId}>
          <rect x={f.x0 - 6} y={f.y0 - 6} width={f.w + 12} height={f.h + 12} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>{back}</g>
      {out}
    </>
  );
}

// ------------------------------------------------------------------------------------ bar chart

function BarChart({ c, progress }: { c: Common; progress: number }): React.ReactNode {
  const { ev, ctx, font, prefix, axisCol, labelFs } = c;
  const f = makeFrame(ev);
  const [ymin, ymax] = ev.yRange;
  const bars = ev.bars ?? [];
  const st = stages([1, ev.showTicks ? 0.6 : 0.01, ...bars.map(() => 1), ev.title || ev.xLabel || ev.yLabel ? 0.5 : 0.01]);
  const sp = (i: number) => sub(progress, st[i].start, st[i].end);
  const baseV = Math.max(ymin, Math.min(ymax, 0));
  const baseY = f.Y(baseV);
  const out: React.ReactNode[] = [];
  out.push(...axes(c, { ...f, w: f.w }, sp(0), baseY, f.x0, { bothEnds: false, yAxis: true }));
  const step = ev.gridStep ?? niceStep(ymax - ymin, 6);
  const tp = sp(1);
  if (ev.showTicks && tp > 0) {
    const ys = ticksFor(ymin, ymax, step);
    ys.forEach((y, i) => {
      const lp = sub(tp, (i / ys.length) * 0.6, (i / ys.length) * 0.6 + 0.4);
      if (lp <= 0) return;
      const py = f.Y(y);
      if (ev.grid && Math.abs(py - baseY) > 1)
        out.push(<line key={`g${i}`} x1={f.x0} x2={f.x0 + f.w} y1={py} y2={py} stroke={axisCol} strokeOpacity={0.15 * lp} strokeWidth={1.5} />);
      out.push(<line key={`t${i}`} x1={f.x0 - 7} x2={f.x0 + 7} y1={py} y2={py} stroke={axisCol} strokeWidth={2.5} opacity={lp} />);
      out.push(<HandLabel key={`l${i}`} font={font} text={formatNum(y)} x={f.x0 - 14} y={py} align="right" anchor="middle" fontSize={labelFs} color={axisCol} progress={lp} idPrefix={`${prefix}-l${i}`} />);
    });
  }
  const n = Math.max(1, bars.length);
  const slot = f.w / n;
  const bw = slot * 0.6;
  bars.forEach((bar, i) => {
    const p = sp(2 + i);
    if (p <= 0) return;
    const col = color(bar.color ?? ev.color, ctx, '#60A5FA');
    const cx = f.x0 + slot * (i + 0.5);
    const v = Math.max(ymin, Math.min(ymax, bar.value));
    const grow = penEase(sub(p, 0, 0.7));
    const topY = baseY + (f.Y(v) - baseY) * grow;
    const y1 = Math.min(baseY, topY);
    const hgt = Math.abs(topY - baseY);
    out.push(<rect key={`b${i}`} x={cx - bw / 2} y={y1} width={bw} height={hgt} fill={col} fillOpacity={0.35} stroke={col} strokeWidth={3.5} strokeLinejoin="round" />);
    out.push(
      <HandLabel key={`bl${i}`} font={font} text={bar.label} x={cx} y={baseY + 14} align="center" anchor="top" fontSize={labelFs * 1.1} color={axisCol} progress={sub(p, 0, 0.5)} idPrefix={`${prefix}-bl${i}`} />,
    );
    const vp = sub(p, 0.7, 1);
    if (vp > 0) {
      const above = bar.value >= baseV;
      out.push(
        <HandLabel key={`bv${i}`} font={font} text={formatNum(bar.value)} x={cx} y={above ? f.Y(v) - labelFs * 0.8 : f.Y(v) + labelFs * 0.8} align="center" anchor="middle" fontSize={labelFs * 1.1} color={col} progress={vp} idPrefix={`${prefix}-bv${i}`} />,
      );
    }
  });
  const lp = sp(2 + bars.length);
  if (lp > 0) {
    if (ev.title)
      out.push(<HandLabel key="title" font={font} text={ev.title} x={f.x0 + f.w / 2} y={f.y0 - 84} align="center" anchor="middle" fontSize={labelFs * 1.6} color={color(ev.color, ctx)} progress={lp} idPrefix={`${prefix}-title`} />);
    if (ev.yLabel)
      out.push(<HandLabel key="yl" font={font} text={ev.yLabel} x={f.x0 + 16} y={f.y0 - 26} align="left" anchor="middle" fontSize={labelFs * 1.25} color={axisCol} progress={lp} idPrefix={`${prefix}-yl`} />);
    if (ev.xLabel)
      out.push(<HandLabel key="xl" font={font} text={ev.xLabel} x={f.x0 + f.w / 2} y={baseY + labelFs * 2.6} align="center" anchor="top" fontSize={labelFs * 1.25} color={axisCol} progress={lp} idPrefix={`${prefix}-xl`} />);
  }
  return <>{out}</>;
}

// ------------------------------------------------------------------------------------ number line

function NumberLine({ c, progress }: { c: Common; progress: number }): React.ReactNode {
  const { ev, ctx, font, prefix, axisCol, labelFs } = c;
  const f = makeFrame(ev);
  const [xmin, xmax] = ev.xRange;
  const y = f.y0 + f.h / 2;
  const st = stages([1, ev.showTicks ? 0.8 : 0.01, ...ev.points.map(() => 0.5), ev.title ? 0.4 : 0.01]);
  const sp = (i: number) => sub(progress, st[i].start, st[i].end);
  const out: React.ReactNode[] = [];
  const ap = sp(0);
  if (ap > 0) {
    const ext = 28;
    const pe = penEase(ap);
    const xl = f.x0 - ext;
    const xr = f.x0 + f.w + ext;
    const mid = (xl + xr) / 2;
    out.push(
      <path key="ax" d={`M${fmt(mid - (mid - xl) * pe)},${fmt(y)} L${fmt(mid + (xr - mid) * pe)},${fmt(y)}`} stroke={axisCol} strokeWidth={3.5} strokeLinecap="round" fill="none" />,
    );
    if (ap > 0.85) {
      const o = sub(ap, 0.85, 1);
      out.push(<path key="h1" d={arrowHeadTriangle({ x: xr + 4, y }, { x: 1, y: 0 }, 20)} fill={axisCol} opacity={o} />);
      out.push(<path key="h2" d={arrowHeadTriangle({ x: xl - 4, y }, { x: -1, y: 0 }, 20)} fill={axisCol} opacity={o} />);
    }
  }
  const tp = sp(1);
  if (ev.showTicks && tp > 0) {
    const xs = ticksFor(xmin, xmax, ev.gridStep ?? niceStep(xmax - xmin, 10));
    const every = xs.length > 16 ? 2 : 1;
    xs.forEach((x, i) => {
      const lp = sub(tp, (i / xs.length) * 0.6, (i / xs.length) * 0.6 + 0.4);
      if (lp <= 0) return;
      const px = f.X(x);
      out.push(<line key={`t${i}`} x1={px} x2={px} y1={y - 12} y2={y + 12} stroke={axisCol} strokeWidth={3} opacity={Math.min(1, lp * 2)} />);
      if (i % every === 0)
        out.push(<HandLabel key={`l${i}`} font={font} text={formatNum(x)} x={px} y={y + 22} align="center" anchor="top" fontSize={labelFs * 1.1} color={axisCol} progress={lp} idPrefix={`${prefix}-l${i}`} />);
    });
  }
  ev.points.forEach((pt, i) => {
    const p = sp(2 + i);
    if (p <= 0) return;
    const col = color(pt.color, ctx, '#FFD43B');
    const px = f.X(pt.x);
    out.push(<circle key={`p${i}`} cx={px} cy={y} r={Math.max(0, 11 * easeOutBack(sub(p, 0, 0.5)))} fill={col} />);
    if (pt.label)
      out.push(<HandLabel key={`pl${i}`} font={font} text={pt.label} x={px} y={y - 30} align="center" anchor="baseline" fontSize={labelFs * 1.6} color={col} progress={sub(p, 0.3, 1)} idPrefix={`${prefix}-pl${i}`} />);
  });
  const lp = sp(2 + ev.points.length);
  if (ev.title && lp > 0)
    out.push(<HandLabel key="title" font={font} text={ev.title} x={f.x0 + f.w / 2} y={f.y0} align="center" anchor="middle" fontSize={labelFs * 1.5} color={color(ev.color, ctx)} progress={lp} idPrefix={`${prefix}-title`} />);
  return <>{out}</>;
}

export const Graph: React.FC<EventProps<GraphEvent>> = ({ ev, progress, ctx }) => {
  const font = useFont(handwritingFont(ctx), ctx.apiBase);
  if (!font) return null;
  const c: Common = {
    ev,
    ctx,
    font,
    prefix: `${ctx.idPrefix}-${sid(ev.id)}`,
    axisCol: color(ev.axisColor, ctx),
    labelFs: ev.kind === 'numberline' ? Math.max(24, Math.min(40, ev.size.width / 32)) : Math.max(20, Math.min(34, Math.min(ev.size.width, ev.size.height) / 20)),
  };
  return (
    <svg width={ctx.canvasWidth} height={ctx.canvasHeight} style={svgLayerStyle}>
      {ev.kind === 'bar' ? <BarChart c={c} progress={progress} /> : ev.kind === 'numberline' ? <NumberLine c={c} progress={progress} /> : <Cartesian c={c} progress={progress} />}
    </svg>
  );
};
