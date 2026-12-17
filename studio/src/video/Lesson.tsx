// The "Lesson" composition: blackboard video of a whole lesson script.
import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { AbsoluteFill, Audio, Sequence, useCurrentFrame, useVideoConfig } from 'remotion';
import type { AudioTrack, LessonEvent, LessonProps, Scene, Script } from '../shared/types';
import { resolveColor } from '../shared/types';
import { retimeScript } from '../shared/timing';
import { normalizeScript } from './normalize';
import { penEase } from './draw';
import { type RenderCtx, sid } from './events/common';
import { useKatexFonts } from './events/Equation';
import { SYMBOL_FALLBACK_FONTS, useFont } from './fonts';
import { eventLocalBox, getEventBox, locateEvent, resolveAsset } from './layout';
import { type ComposedFx, composeEffects, emptyFx } from './effects/compose';
import { EffectLayer } from './effects/EffectLayer';
import { buildSceneTimeline, clamp01, itemState, type ItemState, type TimedItem } from './timeline';
import { SubscribeCta } from './SubscribeCta';
import { PromoRibbon } from './PromoRibbon';

/** Frame ranges of every scene (from, durationInFrames) for a retimed script. */
export function sceneFrames(script: Script, fps: number): { scene: Scene; from: number; durationInFrames: number; offset: number }[] {
  const out: { scene: Scene; from: number; durationInFrames: number; offset: number }[] = [];
  let t = 0;
  for (const scene of script.scenes ?? []) {
    const from = Math.round(t * fps);
    const to = Math.round((t + scene.duration) * fps);
    out.push({ scene, from, durationInFrames: Math.max(1, to - from), offset: t });
    t += scene.duration;
  }
  return out;
}

/** Board geometry: canvas scaled to "contain" in the output and centred. */
export function boardTransform(canvasW: number, canvasH: number, outW: number, outH: number) {
  const scale = Math.min(outW / canvasW, outH / canvasH);
  return { scale, left: (outW - canvasW * scale) / 2, top: (outH - canvasH * scale) / 2 };
}

/** Wraps one board object (offset, transforms, exits, effect stack) — see effects/EffectLayer. */
const ItemView: React.FC<{ item: TimedItem; t: number; st: ItemState; fx: ComposedFx; ctx: RenderCtx; selected: boolean; sceneFilter?: string }> = ({ item, t, st, fx, ctx, selected, sceneFilter }) => (
  <>
    <EffectLayer item={item} t={t} st={st} ctx={ctx} fx={fx} sceneFilter={sceneFilter} />
    {selected ? <SelectionBox ev={item.ev} ctx={ctx} dx={st.dx} dy={st.dy} /> : null}
  </>
);

const SelectionBox: React.FC<{ ev: LessonEvent; ctx: RenderCtx; dx: number; dy: number }> = ({ ev, ctx, dx, dy }) => {
  const b = getEventBox(ev, ctx.script);
  if (!b) return null;
  return (
    <svg width={ctx.canvasWidth} height={ctx.canvasHeight} style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }}>
      <rect
        x={b.x - 6 + dx}
        y={b.y - 6 + dy}
        width={b.width + 12}
        height={b.height + 12}
        fill="none"
        stroke="#22D3EE"
        strokeWidth={2}
        strokeDasharray="8 6"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
};

const SceneView: React.FC<{ scene: Scene; ctx: RenderCtx; selectedIds?: string[] }> = ({ scene, ctx, selectedIds }) => {
  const frame = useCurrentFrame();
  const t = frame / ctx.fps;
  const tl = useMemo(() => buildSceneTimeline(scene), [scene]);
  const bg = scene.background ? resolveColor(scene.background, ctx.palette, ctx.background) : ctx.background;
  const sceneCtx = useMemo<RenderCtx>(() => ({ ...ctx, background: bg, idPrefix: `${ctx.idPrefix}-${sid(scene.id)}` }), [ctx, bg, scene.id]);
  const selected = useMemo(() => new Set(selectedIds ?? []), [selectedIds]);
  const tr = scene.transition ?? { type: 'none', duration: 0 };
  const style: React.CSSProperties = { backgroundColor: bg, overflow: 'hidden' };
  if (tr.type !== 'none' && tr.duration > 0 && t < tr.duration) {
    const p = clamp01(t / tr.duration);
    if (tr.type === 'fade') style.opacity = penEase(p);
    else {
      const feather = 80;
      const R = -feather + (ctx.canvasWidth + 2 * feather) * penEase(p);
      const mask = `linear-gradient(90deg, black ${(R - feather).toFixed(1)}px, transparent ${R.toFixed(1)}px)`;
      style.WebkitMaskImage = mask;
      style.maskImage = mask;
    }
  }
  // per-item state + composed effects (board overlays such as spotlight are drawn above everything)
  const byId = new Map(tl.items.map((it) => [it.ev.id, it]));
  const computed: { item: TimedItem; st: ItemState; fx: ComposedFx }[] = [];
  const boardOverlays: React.ReactNode[] = [];
  for (const item of tl.items) {
    const st = itemState(item, t);
    if (!st.visible) continue;
    const box = eventLocalBox(item.ev, sceneCtx.script) ?? { x: 0, y: 0, width: ctx.canvasWidth, height: ctx.canvasHeight };
    const fx = item.effects.length
      ? composeEffects(item, t, {
          cw: ctx.canvasWidth,
          ch: ctx.canvasHeight,
          fps: ctx.fps,
          palette: ctx.palette,
          idPrefix: `${sceneCtx.idPrefix}-${sid(item.ev.id)}`,
          box,
          targetBox: (id, tt) => {
            const other = byId.get(id);
            const loc = other ? null : locateEvent(sceneCtx.script, id);
            const oev = other?.ev ?? loc?.ev;
            if (!oev) return null;
            const ob = eventLocalBox(oev, sceneCtx.script);
            if (!ob) return null;
            const off = other?.offset ?? loc?.offset ?? { x: 0, y: 0 };
            const ost = other ? itemState(other, tt) : null;
            const mine = itemState(item, tt);
            return {
              x: ob.x + off.x + (ost?.dx ?? 0) - item.offset.x - mine.dx,
              y: ob.y + off.y + (ost?.dy ?? 0) - item.offset.y - mine.dy,
              width: ob.width,
              height: ob.height,
            };
          },
        })
      : emptyFx();
    if (fx.boardOverlays.length) {
      boardOverlays.push(
        <div key={`bo-${item.ev.id}`} style={{ position: 'absolute', left: 0, top: 0, width: ctx.canvasWidth, height: ctx.canvasHeight, transform: `translate(${item.offset.x + st.dx}px, ${item.offset.y + st.dy}px)`, pointerEvents: 'none' }}>
          {fx.boardOverlays}
        </div>,
      );
    }
    computed.push({ item, st, fx });
  }
  // focusBlur: the strongest focused element stays sharp, everything else is blurred and dimmed
  let focusId: string | null = null;
  let focus = 0;
  for (const c of computed) {
    if (c.fx.focus > focus) {
      focus = c.fx.focus;
      focusId = c.item.ev.id;
    }
  }
  const sceneFilter = focus > 0.01 ? `blur(${(5 * focus).toFixed(2)}px) brightness(${(1 - 0.45 * focus).toFixed(3)})` : undefined;
  const rendered = computed.map(({ item, st, fx }) => (
    <ItemView key={item.ev.id} item={item} t={t} st={st} fx={fx} ctx={sceneCtx} selected={selected.has(item.ev.id)} sceneFilter={item.ev.id === focusId ? undefined : sceneFilter} />
  ));
  return (
    <AbsoluteFill style={style}>
      {rendered}
      {boardOverlays}
    </AbsoluteFill>
  );
};

/** Loads a font (delayRender) and notifies the Lesson once it is available, so geometry that
 * depends on it (target boxes, segment / part boxes for effects) is recomputed with exact metrics. */
const FontGate: React.FC<{ name: string; apiBase: string; onReady: () => void }> = ({ name, apiBase, onReady }) => {
  const font = useFont(name, apiBase, false);
  useEffect(() => {
    if (font) onReady();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [font]);
  return null;
};
const KatexGate: React.FC<{ onReady: () => void }> = ({ onReady }) => {
  const ready = useKatexFonts();
  useEffect(() => {
    if (ready) onReady();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
  return null;
};

/** Fonts that the script needs via opentype (handwriting). */
export function scriptFonts(script: Script): string[] {
  const names = new Set<string>([script.defaults?.font || 'Ink Free']);
  // symbol fallback for non-ASCII characters (π, √, →, ...) missing in handwriting fonts
  if (/[^\x00-\xff]/.test(JSON.stringify(script.scenes ?? []))) SYMBOL_FALLBACK_FONTS.forEach((n) => names.add(n));
  const walk = (evs: LessonEvent[]) => {
    for (const ev of evs) {
      if (ev.type === 'write' && ev.font) names.add(ev.font);
      if (ev.type === 'text' && ev.animation === 'handwriting') names.add(ev.font || script.defaults?.font || 'Ink Free');
      if (ev.type === 'group') walk(ev.children ?? []);
    }
  };
  for (const s of script.scenes ?? []) walk(s.events ?? []);
  return [...names];
}

const hasEquation = (script: Script) => {
  const walk = (evs: LessonEvent[]): boolean => evs.some((e) => e.type === 'equation' || (e.type === 'group' && walk(e.children ?? [])));
  return (script.scenes ?? []).some((s) => walk(s.events ?? []));
};

const NarrationAudio: React.FC<{ script: Script; assetBase: string; fps: number }> = ({ script, assetBase, fps }) => {
  const clips = useMemo(() => {
    const out: { key: string; src: string; from: number; trim: number; length?: number }[] = [];
    for (const sf of sceneFrames(script, fps)) {
      const tl = buildSceneTimeline(sf.scene);
      const walk = (evs: LessonEvent[]) => {
        for (const ev of evs) {
          const n = ev.narration;
          if (n?.audio) {
            const t = sf.offset + (tl.starts[ev.id] ?? ev.start) + (n.offset ?? 0);
            const f = Math.round(t * fps);
            const trim = Math.max(0, -f);
            // Mount each clip only while it plays (+0.5 s safety). Unbounded sequences keep every
            // clip mounted until the end, which exhausts the Player's shared audio tags.
            const length = n.audioDuration ? Math.max(1, Math.ceil((n.audioDuration + 0.5) * fps) - trim) : undefined;
            out.push({ key: ev.id, src: resolveAsset(n.audio, assetBase), from: Math.max(0, f), trim, length });
          }
          if (ev.type === 'group') walk(ev.children ?? []);
        }
      };
      walk(sf.scene.events ?? []);
    }
    return out;
  }, [script, assetBase, fps]);
  return (
    <>
      {clips.map((c) => (
        <Sequence key={`nar-${c.key}`} from={c.from} durationInFrames={c.length} layout="none" name={`narration ${c.key}`}>
          <Audio src={c.src} trimBefore={c.trim || undefined} />
        </Sequence>
      ))}
    </>
  );
};

const TrackAudio: React.FC<{ track: AudioTrack; assetBase: string; fps: number; totalFrames: number }> = ({ track, assetBase, fps, totalFrames }) => {
  const from = Math.round((track.start ?? 0) * fps);
  if (from >= totalFrames) return null;
  const dur = track.duration ? Math.max(1, Math.round(track.duration * fps)) : totalFrames - from;
  const length = Math.min(dur, totalFrames - from);
  const vol = track.volume ?? 0.15;
  const fadeIn = (track.fadeIn ?? 0) * fps;
  const fadeOut = (track.fadeOut ?? 0) * fps;
  return (
    <Sequence from={from} durationInFrames={length} layout="none" name={`track ${track.id}`}>
      <Audio
        src={resolveAsset(track.src, assetBase)}
        loop={track.loop}
        volume={(f: number) => {
          let v = vol;
          if (fadeIn > 0) v *= clamp01(f / fadeIn);
          if (fadeOut > 0) v *= clamp01((length - f) / fadeOut);
          return v;
        }}
      />
    </Sequence>
  );
};

export const Lesson: React.FC<LessonProps> = ({ script: rawScript, assetBase, apiBase, selectedIds, subscribeCta }) => {
  const { width, height, fps, durationInFrames } = useVideoConfig();
  const script = useMemo(() => retimeScript(normalizeScript(rawScript)), [rawScript]);
  const uid = sid(useId());
  const canvas = script.canvas ?? { width: 1920, height: 1080, background: '#000000', fps: 30 };
  const palette = script.palette ?? {};
  const background = resolveColor(canvas.background, palette, '#000000');
  const ctx = useMemo<RenderCtx>(
    () => ({
      script,
      palette,
      apiBase,
      assetBase,
      fps,
      offset: { x: 0, y: 0 },
      idPrefix: `st${uid}`,
      background,
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
    }),
    [script, palette, apiBase, assetBase, fps, uid, background, canvas.width, canvas.height],
  );
  const board = boardTransform(canvas.width, canvas.height, width, height);
  const frames = useMemo(() => sceneFrames(script, fps), [script, fps]);
  const fonts = useMemo(() => scriptFonts(script), [script]);
  const needKatex = useMemo(() => hasEquation(script), [script]);
  // re-render (fresh geometry) whenever a font gate finishes loading
  const [fontEpoch, setFontEpoch] = useState(0);
  const bump = useCallback(() => setFontEpoch((n) => n + 1), []);
  return (
    <AbsoluteFill style={{ backgroundColor: background }}>
      {fonts.map((f) => (
        <FontGate key={f} name={f} apiBase={apiBase} onReady={bump} />
      ))}
      {needKatex ? <KatexGate onReady={bump} /> : null}
      <div
        style={{
          position: 'absolute',
          left: board.left,
          top: board.top,
          width: canvas.width,
          height: canvas.height,
          transform: `scale(${board.scale})`,
          transformOrigin: '0 0',
          overflow: 'hidden',
          backgroundColor: background,
        }}
      >
        {frames.map((sf) => (
          <Sequence key={sf.scene.id} from={sf.from} durationInFrames={sf.durationInFrames} name={sf.scene.title || sf.scene.id}>
            <SceneView scene={sf.scene} ctx={ctx} selectedIds={selectedIds} />
          </Sequence>
        ))}
      </div>
      {subscribeCta !== false ? <SubscribeCta durationInFrames={durationInFrames} /> : null}
      {script.promo ? <PromoRibbon promo={script.promo} durationInFrames={durationInFrames} assetBase={assetBase} /> : null}
      <NarrationAudio script={script} assetBase={assetBase} fps={fps} />
      {(script.audioTracks ?? []).map((tr) => (
        <TrackAudio key={tr.id} track={tr} assetBase={assetBase} fps={fps} totalFrames={durationInFrames} />
      ))}
    </AbsoluteFill>
  );
};
