// <EffectLayer>: renders one board object with its group offset, move/scale/fade events,
// default erase/transition exits, partial erases and the composed effect stack.
import React from 'react';
import type { LessonEvent } from '../../shared/types';
import { dashReveal, penEase, roundedRectPath, sub } from '../draw';
import type { RenderCtx } from '../events/common';
import { EventView } from '../events/EventView';
import { eventLocalBox } from '../layout';
import type { ItemState, TimedItem } from '../timeline';
import type { ComposedFx } from './compose';
import { recolorEvent } from './compose';
import { holeMask, revealMask } from './masks';
import type { FxCopy } from './registry';

const fmt = (n: number) => (Math.round(n * 1000) / 1000).toString();

function maskStyle(masks: string[]): React.CSSProperties {
  if (!masks.length) return {};
  return {
    maskImage: masks.join(', '),
    maskSize: masks.map(() => '100% 100%').join(', '),
    maskRepeat: masks.map(() => 'no-repeat').join(', '),
    maskPosition: masks.map(() => '0 0').join(', '),
    maskComposite: masks.length > 1 ? masks.map(() => 'intersect').join(', ') : undefined,
  } as React.CSSProperties;
}

export interface EffectLayerProps {
  item: TimedItem;
  /** scene time (s) */
  t: number;
  st: ItemState;
  ctx: RenderCtx;
  fx: ComposedFx;
  /** filter applied by the scene (e.g. another element's focusBlur) */
  sceneFilter?: string;
}

export const EffectLayer: React.FC<EffectLayerProps> = ({ item, t, st, ctx, fx, sceneFilter }) => {
  let ev: LessonEvent = item.ev;
  const cw = ctx.canvasWidth;
  const ch = ctx.canvasHeight;
  const box = eventLocalBox(ev, ctx.script) ?? { x: 0, y: 0, width: cw, height: ch };
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  // ---- outer wrapper: group offset + move/scale/fade events + base transform
  const scale = (ev.scale ?? 1) * st.scale;
  const rot = ev.rotation ?? 0;
  const tx = item.offset.x + st.dx;
  const ty = item.offset.y + st.dy;
  let opacity = (ev.opacity ?? 1) * st.opacity;
  const outer: React.CSSProperties = { position: 'absolute', left: 0, top: 0, width: cw, height: ch, transformOrigin: '0 0', pointerEvents: 'none' };
  const tr: string[] = [];
  if (tx || ty) tr.push(`translate(${fmt(tx)}px, ${fmt(ty)}px)`);
  if (scale !== 1 || rot) tr.push(`translate(${fmt(cx)}px, ${fmt(cy)}px) rotate(${fmt(rot)}deg) scale(${fmt(scale)}) translate(${fmt(-cx)}px, ${fmt(-cy)}px)`);
  if (tr.length) outer.transform = tr.join(' ');
  if (sceneFilter) outer.filter = sceneFilter;

  // ---- masks: default exit (erase / transition), partial erases, effects
  // board-scope exits (transition) mask the outer wrapper; object-scope exits and partial erases
  // mask the effect container (so they follow effect motion and also cover overlays);
  // preset masks apply to the main element (and copies unless they opt out).
  const outerMasks: string[] = [];
  const masks: string[] = [];
  if (st.exit && st.exitProgress > 0) {
    const p = st.exitProgress;
    if (st.exit.style === 'fade') opacity *= 1 - p;
    else if (st.exit.style === 'wipe') {
      const feather = 60;
      const pe = penEase(p);
      const L = st.exit.scope === 'board' ? -tx - feather + (cw + 2 * feather) * pe : box.x - feather - 10 + (box.width + 2 * feather + 20) * pe;
      (st.exit.scope === 'board' ? outerMasks : masks).push(`linear-gradient(90deg, transparent ${L.toFixed(1)}px, black ${(L + feather).toFixed(1)}px)`);
    }
  }
  const partMasks: string[] = [];
  for (const pe of item.partErases) {
    if (t < pe.at) continue;
    const p = pe.duration <= 0 ? 1 : Math.min(1, (t - pe.at) / pe.duration);
    const pb = eventLocalBox(ev, ctx.script, pe.part);
    if (pb) partMasks.push(holeMask(cw, ch, pb, pe.style === 'wipe' ? penEase(p) : p, pe.style));
  }
  masks.push(...fx.exitMasks);
  const mainMasks: string[] = [...partMasks, ...fx.masks];

  // ---- reveal entrances on elements that don't draw themselves
  let progress = st.progress;
  const revealOverlays: React.ReactNode[] = [];
  if (fx.reveal) {
    const rp = fx.reveal.p;
    if (ev.type === 'text') {
      // keep the text's own font while it is traced / typed
      ev = { ...ev, animation: fx.reveal.kind === 'typewriter' ? 'typewriter' : 'handwriting', font: ev.font || ctx.script.defaults?.textFont || 'Segoe UI' };
      progress = Math.min(progress, rp);
    } else if (ev.type === 'equation') {
      ev = { ...ev, animation: 'write' };
      progress = Math.min(progress, rp);
    } else if (ev.type === 'image') {
      if (fx.reveal.kind === 'strokeDraw') {
        const outline = penEase(sub(rp, 0, 0.55));
        const fill = sub(rp, 0.4, 1);
        mainMasks.push(revealMask(cw, ch, box, penEase(fill), 'right', 40));
        if (outline > 0 && rp < 1)
          revealOverlays.push(
            <path key="sd" d={roundedRectPath(box.x, box.y, box.width, box.height, 6)} fill="none" stroke="#FFFFFF" strokeWidth={4} opacity={1 - fill} {...dashReveal(outline)} />,
          );
      } else {
        mainMasks.push(revealMask(cw, ch, box, penEase(rp), 'right', 50));
      }
    }
  }
  if (fx.recolor.length) ev = recolorEvent(ev, fx.recolor, ctx.palette);

  const child = <EventView ev={ev} progress={progress} local={t - item.start} ctx={ctx} />;

  // ---- effect transform (about the element centre)
  const fxT: string[] = [];
  if (fx.tx || fx.ty) fxT.push(`translate(${fmt(fx.tx)}px, ${fmt(fx.ty)}px)`);
  const has3d = !!(fx.rotateX || fx.rotateY);
  const sX = fx.scale * fx.scaleX;
  const sY = fx.scale * fx.scaleY;
  if (has3d || fx.rotate || fx.skewX || fx.skewY || sX !== 1 || sY !== 1) {
    const parts = [`translate(${fmt(cx)}px, ${fmt(cy)}px)`];
    if (has3d) parts.push(`perspective(${fmt(Math.max(600, Math.max(box.width, box.height) * 2.5))}px)`, `rotateX(${fmt(fx.rotateX)}deg)`, `rotateY(${fmt(fx.rotateY)}deg)`);
    if (fx.rotate) parts.push(`rotate(${fmt(fx.rotate)}deg)`);
    if (fx.skewX || fx.skewY) parts.push(`skew(${fmt(fx.skewX)}deg, ${fmt(fx.skewY)}deg)`);
    if (sX !== 1 || sY !== 1) parts.push(`scale(${fmt(sX)}, ${fmt(sY)})`);
    parts.push(`translate(${fmt(-cx)}px, ${fmt(-cy)}px)`);
    fxT.push(parts.join(' '));
  }
  opacity *= fx.opacity;
  if (opacity <= 0.001) return null;
  if (opacity < 1) outer.opacity = opacity;

  const layer: React.CSSProperties = { position: 'absolute', left: 0, top: 0, width: cw, height: ch };
  const fxStyle: React.CSSProperties = { ...layer, transformOrigin: '0 0', ...maskStyle(masks) };
  if (fxT.length) fxStyle.transform = fxT.join(' ');
  if (has3d) fxStyle.backfaceVisibility = 'visible';

  const mainStyle: React.CSSProperties = { ...layer, ...maskStyle(mainMasks) };
  if (fx.filters.length) mainStyle.filter = fx.filters.join(' ');

  const copyNode = (c: FxCopy, i: number) => {
    const s: React.CSSProperties = { ...layer, ...maskStyle([...(c.noInherit ? [] : mainMasks), ...(c.masks ?? [])]) };
    const ox = c.origin?.x ?? cx;
    const oy = c.origin?.y ?? cy;
    const t2: string[] = [];
    if (c.dx || c.dy) t2.push(`translate(${fmt(c.dx ?? 0)}px, ${fmt(c.dy ?? 0)}px)`);
    if (c.rotate || (c.scale !== undefined && c.scale !== 1))
      t2.push(`translate(${fmt(ox)}px, ${fmt(oy)}px) rotate(${fmt(c.rotate ?? 0)}deg) scale(${fmt(c.scale ?? 1)}) translate(${fmt(-ox)}px, ${fmt(-oy)}px)`);
    if (t2.length) {
      s.transform = t2.join(' ');
      s.transformOrigin = '0 0';
    }
    if (c.opacity !== undefined && c.opacity < 1) s.opacity = Math.max(0, c.opacity);
    if (c.filter) s.filter = c.filter;
    if (c.blend) s.mixBlendMode = c.blend;
    return (
      <div key={`copy${i}`} style={s}>
        {child}
      </div>
    );
  };
  const below = fx.copies.filter((c) => c.above === false);
  const above = fx.copies.filter((c) => c.above !== false);
  const overlays = [...revealOverlays, ...fx.overlays];

  return (
    <div style={{ ...outer, ...maskStyle(outerMasks) }} data-event-id={item.ev.id}>
      <div style={fxStyle}>
        {below.map(copyNode)}
        {fx.hideMain ? null : <div style={mainStyle}>{child}</div>}
        {above.map((c, i) => copyNode(c, i + below.length))}
        {overlays.length ? (
          <svg width={cw} height={ch} style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }}>
            {overlays}
          </svg>
        ) : null}
      </div>
    </div>
  );
};
