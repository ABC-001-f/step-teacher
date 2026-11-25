// The "Thumbnail" composition: YouTube-style thumbnail (black board, big handwritten title and
// the lesson's first equation), or the Lesson frozen at `thumbnail.frame`.
import React, { useId, useMemo } from 'react';
import { AbsoluteFill, Freeze, useVideoConfig } from 'remotion';
import type { EquationEvent, LessonEvent, LessonProps, Script, WriteEvent } from '../shared/types';
import { resolveColor } from '../shared/types';
import { retimeScript, totalFrames } from '../shared/timing';
import { normalizeScript } from './normalize';
import { catmullRomPath, jitter } from './draw';
import { type RenderCtx, sid } from './events/common';
import { EquationView } from './events/Equation';
import { HandwrittenText, segmentColors, useHandwritingFonts } from './events/Write';
import { layoutText } from './handwriting';
import { boardTransform, Lesson } from './Lesson';

const W = 1280;
const H = 720;

function firstOf<T extends LessonEvent['type']>(script: Script, type: T): Extract<LessonEvent, { type: T }> | null {
  const walk = (evs: LessonEvent[]): LessonEvent | null => {
    for (const e of evs) {
      if (e.type === type) return e;
      if (e.type === 'group') {
        const r = walk(e.children ?? []);
        if (r) return r;
      }
    }
    return null;
  };
  for (const s of script.scenes ?? []) {
    const r = walk(s.events ?? []);
    if (r) return r as Extract<LessonEvent, { type: T }>;
  }
  return null;
}

const DesignedThumbnail: React.FC<LessonProps> = ({ script: raw, apiBase, assetBase, thumbnail }) => {
  const { width, height, fps } = useVideoConfig();
  const script = useMemo(() => retimeScript(normalizeScript(raw)), [raw]);
  const uid = sid(useId());
  const palette = script.palette ?? {};
  const background = resolveColor(script.canvas?.background, palette, '#000000');
  const title = (thumbnail?.title || script.title || 'Lesson').trim();
  const subtitle = (thumbnail?.subtitle ?? script.topic ?? '').trim();
  const fontName = script.defaults?.font || 'Ink Free';
  const { font, fallback } = useHandwritingFonts(fontName, title + subtitle, apiBase);
  const equation = useMemo(() => firstOf(script, 'equation'), [script]);
  const write = useMemo(() => (equation ? null : firstOf(script, 'write')), [script, equation]);
  const ctx: RenderCtx = {
    script,
    palette,
    apiBase,
    assetBase,
    fps,
    offset: { x: 0, y: 0 },
    idPrefix: `th${uid}`,
    background,
    canvasWidth: W,
    canvasHeight: H,
  };
  const board = boardTransform(W, H, width, height);
  if (!font) return <AbsoluteFill style={{ backgroundColor: background }} />;

  const hasMath = !!(equation || write);
  const titleFs = title.length > 40 ? 84 : title.length > 22 ? 100 : 118;
  const titleLayout = layoutText(font, {
    text: title,
    x: W / 2,
    y: 0,
    fontSize: titleFs,
    lineHeight: 1.08,
    align: 'center',
    maxWidth: 1160,
    fallbacks: [fallback],
  });
  const subFs = 50;
  const subLayout0 = subtitle
    ? layoutText(font, { text: subtitle, x: W / 2, y: 0, fontSize: subFs, lineHeight: 1.1, align: 'center', maxWidth: 1100, fallbacks: [fallback] })
    : null;
  const mathH = hasMath ? 170 : 0;
  const blockH = titleLayout.box.height + 34 + (subLayout0 ? subLayout0.box.height + 20 : 0) + (hasMath ? mathH + 30 : 0);
  const top = Math.max(30, (H - blockH) / 2);
  const tLayout = layoutText(font, { text: title, x: W / 2, y: top, fontSize: titleFs, lineHeight: 1.08, align: 'center', maxWidth: 1160, fallbacks: [fallback] });
  const ulY = tLayout.box.y + tLayout.box.height + 8;
  const ulW = Math.min(1100, tLayout.box.width * 0.9);
  const ul = catmullRomPath(
    [0, 0.25, 0.5, 0.75, 1].map((f, i) => ({ x: W / 2 - ulW / 2 + ulW * f, y: ulY + jitter(`ul${i}`) * 3 + Math.sin(f * Math.PI) * 4 })),
  );
  let y = ulY + 26;
  let subLayout = null;
  if (subtitle) {
    subLayout = layoutText(font, { text: subtitle, x: W / 2, y, fontSize: subFs, lineHeight: 1.1, align: 'center', maxWidth: 1100, fallbacks: [fallback] });
    y = subLayout.box.y + subLayout.box.height + 20;
  }
  const mathY = y + 20;
  const eq: EquationEvent | null = equation
    ? { ...equation, position: { x: W / 2, y: mathY }, align: 'center', fontSize: 76, animation: 'none' }
    : null;
  const wr: WriteEvent | null = write ? { ...write, position: { x: W / 2, y: mathY }, align: 'center', fontSize: 80 } : null;
  const wrLayout = wr ? layoutText(font, { text: wr.content.split('\n')[0], segments: null, x: W / 2, y: mathY, fontSize: 80, lineHeight: 1.2, align: 'center', maxWidth: 1180, fallbacks: [fallback] }) : null;
  const yellow = resolveColor('yellow', palette, '#FFD43B');

  return (
    <AbsoluteFill style={{ backgroundColor: background }}>
      <div
        style={{
          position: 'absolute',
          left: board.left,
          top: board.top,
          width: W,
          height: H,
          transform: `scale(${board.scale})`,
          transformOrigin: '0 0',
          overflow: 'hidden',
          backgroundColor: background,
        }}
      >
        <svg width={W} height={H} style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible' }}>
          <HandwrittenText layout={tLayout} progress={1} colors={[yellow]} strokeWidth={2.4} idPrefix={`${ctx.idPrefix}-t`} />
          <path d={ul} fill="none" stroke={yellow} strokeWidth={6} strokeLinecap="round" opacity={0.9} />
          {subLayout ? (
            <HandwrittenText layout={subLayout} progress={1} colors={['#FFFFFF']} strokeWidth={1.4} idPrefix={`${ctx.idPrefix}-s`} />
          ) : null}
          {wrLayout && wr ? (
            <HandwrittenText layout={wrLayout} progress={1} colors={segmentColors(null, wr.color, ctx)} strokeWidth={1.6} idPrefix={`${ctx.idPrefix}-w`} />
          ) : null}
        </svg>
        {eq ? <EquationView ev={eq} progress={1} ctx={ctx} still /> : null}
      </div>
    </AbsoluteFill>
  );
};

/**
 * Frame 0 of a lesson is always an empty (fading-in) board, so `thumbnail.frame` 0 / null means
 * "designed thumbnail"; a positive frame shows the Lesson frozen at that frame (clamped to its length).
 */
export const Thumbnail: React.FC<LessonProps> = (props) => {
  const frame = props.thumbnail?.frame;
  const total = useMemo(() => totalFrames(retimeScript(normalizeScript(props.script)), props.output?.fps || 30), [props.script, props.output?.fps]);
  if (frame != null && Number.isFinite(frame) && frame > 0) {
    return (
      <Freeze frame={Math.min(Math.floor(frame), total - 1)}>
        <Lesson {...props} selectedIds={undefined} />
      </Freeze>
    );
  }
  return <DesignedThumbnail {...props} />;
};
