// The "Thumbnail" composition: a bold, colourful YouTube thumbnail (landscape 1280x720, or portrait
// 1080x1920 for Shorts) themed for the lesson's audience (JAMB/WAEC, school, university) with a
// pseudo-3D subject illustration, or the Lesson frozen at `thumbnail.frame`.
import React, { useId, useMemo } from 'react';
import { AbsoluteFill, Freeze, useVideoConfig } from 'remotion';
import type { EquationEvent, LessonEvent, LessonProps, Script } from '../shared/types';
import { retimeScript, totalFrames } from '../shared/timing';
import { normalizeScript } from './normalize';
import { type RenderCtx, sid } from './events/common';
import { EquationView, useKatexFonts } from './events/Equation';
import { measureEquation } from './equationMeasure';
import { useHandwritingFonts } from './events/Write';
import { useFont } from './fonts';
import { layoutText, type TextLayout } from './handwriting';
import { boardTransform, Lesson } from './Lesson';
import { type Audience, Burst, inferAudience, inferSubject, Mark, type Subject, SubjectArt, THEMES } from './thumbArt';

const EXAM_PREFIX = /^(JAMB|WAEC|NECO|UTME|SAT|ACT|AP|GCSE|IGCSE|A[- ]?Level)\b/i;
const HEADLINE_FONT = 'Anton';

/** Short, punchy headline from the lesson title, plus an exam prefix the title carried. */
export function thumbnailHeadline(title: string): { headline: string; prefix: string } {
  const t = title.replace(/\s+/g, ' ').replace(/^(short|preview|short preview|quick tip)\s*[-–—:|]\s*/i, '').trim();
  const m = t.match(/^(.+?)(?:[:|]| [-–—] )\s*(.+)$/);
  if (!m) return { headline: t, prefix: '' };
  const a = m[1].trim();
  const b = m[2].trim();
  if (EXAM_PREFIX.test(a) && a.split(' ').length <= 4) return { headline: b, prefix: a };
  return { headline: a, prefix: '' };
}

function allEquations(script: Script): EquationEvent[] {
  const out: EquationEvent[] = [];
  const walk = (evs: LessonEvent[]) => {
    for (const e of evs) {
      if (e.type === 'equation') out.push(e as EquationEvent);
      else if (e.type === 'group') walk(e.children ?? []);
    }
  };
  for (const s of script.scenes ?? []) walk(s.events ?? []);
  return out;
}

/** A short, meaty equation from the lesson (long or multi-line ones do not read at thumbnail size). */
function pickEquation(script: Script): EquationEvent | null {
  const eqs = allEquations(script).filter((e) => (e.latex || '').trim() && !/\\begin|\\\\/.test(e.latex));
  const size = (e: EquationEvent) => e.latex.replace(/\\[a-zA-Z]+|[{}\s]/g, '').length;
  return eqs.find((e) => size(e) >= 5 && size(e) <= 20) ?? eqs.find((e) => size(e) <= 30) ?? null;
}

/** Glyph outlines with a thick dark outline under the fill (reads on any background). */
const BoldText: React.FC<{ layout: TextLayout; colors: (line: number, segment: number) => string; outline: number; shadow?: boolean }> = ({ layout, colors, outline, shadow = true }) => (
  <g>
    {shadow ? (
      <g transform={`translate(0 ${outline * 0.9})`} opacity={0.55}>
        {layout.glyphs.map((g, i) => (g.d ? <path key={i} d={g.d} fill="#000" stroke="#000" strokeWidth={outline * 2} strokeLinejoin="round" /> : null))}
      </g>
    ) : null}
    {layout.glyphs.map((g, i) => (g.d ? <path key={`o${i}`} d={g.d} fill="#0B0B12" stroke="#0B0B12" strokeWidth={outline * 2} strokeLinejoin="round" /> : null))}
    {layout.glyphs.map((g, i) => (g.d ? <path key={`f${i}`} d={g.d} fill={colors(g.line, g.segment)} /> : null))}
  </g>
);

const DesignedThumbnail: React.FC<LessonProps> = ({ script: raw, apiBase, assetBase, thumbnail }) => {
  const { width, height, fps } = useVideoConfig();
  const portrait = height > width;
  const W = portrait ? 1080 : 1280;
  const H = portrait ? 1920 : 720;
  const script = useMemo(() => retimeScript(normalizeScript(raw)), [raw]);
  const uid = sid(useId());
  const rawTitle = (thumbnail?.title || script.title || 'Lesson').trim();
  const { headline, prefix } = thumbnailHeadline(rawTitle);
  const about = `${rawTitle} ${script.topic ?? ''} ${thumbnail?.badge ?? ''} ${thumbnail?.subtitle ?? ''}`;
  const audience: Audience = (thumbnail?.audience as Audience) || inferAudience(about);
  const subject: Subject = (thumbnail?.subject as Subject) || inferSubject(about);
  const theme = THEMES[audience];
  const badge = (thumbnail?.badge || prefix || '').trim().toUpperCase().slice(0, 30);
  const tagline = theme.tagline;
  const brand = 'Step Teacher';
  const display = useFont(HEADLINE_FONT, apiBase, false);
  const hand = useHandwritingFonts(script.defaults?.font || 'Ink Free', tagline + brand, apiBase);
  const katexReady = useKatexFonts();
  const equation = useMemo(() => pickEquation(script), [script]);
  const board = boardTransform(W, H, width, height);
  const font = display ?? hand.font;
  if (!font || !hand.font || !katexReady) return <AbsoluteFill style={{ background: theme.bg }} />;
  const fb = hand.fallbacks;
  const ctx: RenderCtx = {
    script, palette: script.palette ?? {}, apiBase, assetBase, fps,
    offset: { x: 0, y: 0 }, idPrefix: `th${uid}`, background: '#000', canvasWidth: W, canvasHeight: H,
  };

  // ---- geometry. Landscape: text column on the left, art on the right. Portrait: stacked, centred.
  // The biggest headline / equation (and, in portrait, art) that still fits above `limit` wins.
  const L = portrait
    ? { x: W / 2, align: 'center' as const, textW: 960, sizes: [180, 160, 140, 122, 106, 92, 80, 70], maxLines: 4, top: 290, eqMax: 96, eqW: 900, gap: 44, limit: H - 210 }
    : { x: 60, align: 'left' as const, textW: 720, sizes: [140, 124, 110, 98, 88, 78, 68, 60], maxLines: 3, top: 108, eqMax: 66, eqW: 640, gap: 24, limit: H - 22 };
  const text = headline.toUpperCase();
  const tagFs = portrait ? 64 : 44;
  const lay = (fs: number, y: number) =>
    layoutText(font, { text, x: L.x, y, fontSize: fs, lineHeight: 1.0, align: L.align, maxWidth: L.textW, fallbacks: fb });
  const eqCard = (y: number, max: number) => {
    if (!equation) return null;
    const padX = portrait ? 40 : 28;
    const padY = portrait ? 24 : 14;
    for (let efs = max; efs >= 34; efs -= 4) {
      const probe: EquationEvent = { ...equation, color: '#111827', parts: null, fontSize: efs, align: 'left', animation: 'none', position: { x: 0, y: 0 } };
      const m = measureEquation(probe);
      if (!m) return null;
      const w = m.box.width + padX * 2;
      if (w <= L.eqW || efs - 4 < 34) {
        const cx = portrait ? (W - w) / 2 : L.x;
        return { card: { x: cx, y, w, h: m.box.height + padY * 2 }, eq: { ...probe, position: { x: cx + padX, y: y + padY } } };
      }
    }
    return null;
  };
  const plan = (fs: number, eqMax: number, artSize: number) => {
    const head = lay(fs, L.top);
    let y = head.box.y + head.box.height + L.gap;
    const art = portrait ? { x: (W - artSize) / 2, y } : { x: W - artSize - 30, y: (H - artSize) / 2 + 10 };
    if (portrait) y += artSize + 20;
    const ec = eqCard(y, eqMax);
    if (ec) y = ec.card.y + ec.card.h + L.gap;
    return { head, art, artSize, ec, tagY: y, bottom: y + tagFs * 0.72 * 1.55 };
  };
  const landscapeArt = 470;
  let best: ReturnType<typeof plan> | null = null;
  let fs = L.sizes[L.sizes.length - 1];
  search: for (const s of L.sizes) {
    const probe = lay(s, 0);
    // too many lines, or one word wider than the column (long words never wrap)
    if (probe.lineBoxes.length > L.maxLines || Math.max(...probe.lineBoxes.map((b) => b.width)) > L.textW + 2) continue;
    for (const em of [L.eqMax, L.eqMax - 14]) {
      const sizes = portrait ? [600, 520, 440, 380] : [landscapeArt];
      for (const as of sizes) {
        const p = plan(s, em, as);
        if (p.bottom <= L.limit) { best = p; fs = s; break search; }
      }
    }
  }
  if (!best) best = plan(fs, L.eqMax - 14, portrait ? 340 : landscapeArt);
  const { head, art, artSize, ec } = best;
  const lines = head.lineBoxes.length;
  const card = ec?.card ?? null;
  const eq = ec?.eq ?? null;
  const y = best.tagY;
  // tagline: a solid green pill with bold text and a check mark (survives YouTube's small, compressed copies)
  const tagText = tagline.replace(/\s*✓\s*$/, '').toUpperCase();
  const pillFs = tagFs * 0.72;
  const tag0 = layoutText(font, { text: tagText, x: 0, y: 0, fontSize: pillFs, lineHeight: 1.0, align: 'left', fallbacks: fb });
  const tagPill = (() => {
    const h = pillFs * 1.55;
    const icon = h * 0.62;
    const w = h * 0.3 + icon + h * 0.28 + tag0.box.width + h * 0.45;
    const x = portrait ? (W - w) / 2 : L.x;
    const t = layoutText(font, {
      text: tagText, x: x + h * 0.3 + icon + h * 0.28, y: y + (h - tag0.box.height) / 2 - tag0.box.y,
      fontSize: pillFs, lineHeight: 1.0, align: 'left', fallbacks: fb,
    });
    return { x, y, w, h, icon, t };
  })();

  // badge pill (top)
  const badgeFs = portrait ? 58 : 38;
  const badgeLay0 = badge ? layoutText(font, { text: badge, x: 0, y: 0, fontSize: badgeFs, lineHeight: 1.0, align: 'left', fallbacks: fb }) : null;
  const pill = badgeLay0
    ? (() => {
        const w = badgeLay0.box.width + badgeFs * 1.1;
        const h = badgeFs * 1.5;
        const x = portrait ? (W - w) / 2 : L.x;
        const py = portrait ? 150 : 30;
        const t = layoutText(font, { text: badge, x: x + badgeFs * 0.55, y: py + (h - badgeLay0.box.height) / 2 - badgeLay0.box.y, fontSize: badgeFs, lineHeight: 1.0, align: 'left', fallbacks: fb });
        return { x, y: py, w, h, t };
      })()
    : null;

  // channel name
  const brandFs = portrait ? 60 : 38;
  const markS = portrait ? 84 : 54;
  const brand0 = layoutText(hand.font, { text: brand, x: 0, y: 0, fontSize: brandFs, lineHeight: 1.1, align: 'left', fallbacks: fb });
  const brandW = markS + 14 + brand0.box.width;
  const bx = portrait ? (W - brandW) / 2 : W - brandW - 36;
  const by = portrait ? H - 150 : H - markS - 22;
  const brandLay = layoutText(hand.font, {
    text: brand, x: bx + markS + 14, y: by + (markS - brand0.box.height) / 2 - brand0.box.y, fontSize: brandFs, lineHeight: 1.1, align: 'left',
    segments: [{ text: 'Step ' }, { text: 'Teacher' }], fallbacks: fb,
  });
  const headColor = (line: number) => (lines > 1 && line === lines - 1 ? theme.accent : '#FFFFFF');
  const stickerFs = portrait ? 46 : 30;

  return (
    <AbsoluteFill style={{ background: '#000' }}>
      <div style={{ position: 'absolute', left: board.left, top: board.top, width: W, height: H, transform: `scale(${board.scale})`, transformOrigin: '0 0', overflow: 'hidden', background: theme.bg }}>
        <svg width={W} height={H} style={{ position: 'absolute', left: 0, top: 0 }}>
          <defs>
            <pattern id={`${uid}-grid`} width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M40 0 H0 V40" fill="none" stroke="#7DD3FC" strokeWidth="1" opacity="0.18" />
            </pattern>
            <filter id={`${uid}-card`} x="-10%" y="-30%" width="120%" height="170%">
              <feDropShadow dx="0" dy="10" stdDeviation="8" floodColor="#000" floodOpacity="0.45" />
            </filter>
            <filter id={`${uid}-soft`} x="-10%" y="-10%" width="120%" height="120%">
              <feGaussianBlur stdDeviation="10" />
            </filter>
            <radialGradient id={`${uid}-vig`} cx="0.5" cy="0.5" r="0.75">
              <stop offset="0.6" stopColor="#000" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity="0.55" />
            </radialGradient>
          </defs>
          {theme.grid ? <rect width={W} height={H} fill={`url(#${uid}-grid)`} /> : null}
          <g filter={`url(#${uid}-soft)`}>
            <Burst cx={art.x + artSize / 2} cy={art.y + artSize / 2} r={Math.max(W, H)} color={theme.burst} />
          </g>
          <rect width={W} height={H} fill={`url(#${uid}-vig)`} />
          <SubjectArt subject={subject} x={art.x} y={art.y} size={artSize} id={`${uid}-a`} svg={thumbnail?.art} />
          {theme.sticker ? (() => {
            const sx = portrait ? W - 250 : W - 170;
            const cy = portrait ? art.y + 30 : 62;
            return (
              <g transform={`rotate(${portrait ? -6 : 7} ${sx} ${cy})`}>
                <rect x={sx - stickerFs * 4.3} y={cy - stickerFs * 0.95} width={stickerFs * 8.6} height={stickerFs * 1.9} rx={stickerFs * 0.3}
                  fill="#FACC15" stroke="#0B0B12" strokeWidth={5} />
                <text x={sx} y={cy + stickerFs * 0.36} textAnchor="middle"
                  fontFamily="'Anton', 'Impact', 'DejaVu Sans', sans-serif" fontSize={stickerFs} fill="#0B0B12">{theme.sticker}</text>
              </g>
            );
          })() : null}
          {pill ? (
            <g>
              <rect x={pill.x} y={pill.y + 6} width={pill.w} height={pill.h} rx={pill.h / 2} fill="#000" opacity={0.35} />
              <rect x={pill.x} y={pill.y} width={pill.w} height={pill.h} rx={pill.h / 2} fill={theme.badgeBg} />
              {pill.t.glyphs.map((g, i) => (g.d ? <path key={i} d={g.d} fill={theme.badgeInk} /> : null))}
            </g>
          ) : null}
          <BoldText layout={head} colors={headColor} outline={Math.max(5, fs * 0.06)} />
          {card ? (
            <rect x={card.x} y={card.y} width={card.w} height={card.h} rx={20} fill="#FFFFFF" stroke={theme.accent} strokeWidth={portrait ? 8 : 6}
              filter={`url(#${uid}-card)`} />
          ) : null}
          <rect x={tagPill.x} y={tagPill.y + 5} width={tagPill.w} height={tagPill.h} rx={tagPill.h / 2} fill="#000" opacity={0.3} />
          <rect x={tagPill.x} y={tagPill.y} width={tagPill.w} height={tagPill.h} rx={tagPill.h / 2} fill="#16A34A" />
          <circle cx={tagPill.x + tagPill.h * 0.3 + tagPill.icon / 2} cy={tagPill.y + tagPill.h / 2} r={tagPill.icon / 2} fill="#FFFFFF" />
          <path
            d={`M${tagPill.x + tagPill.h * 0.3 + tagPill.icon * 0.26} ${tagPill.y + tagPill.h / 2} l${tagPill.icon * 0.17} ${tagPill.icon * 0.18} l${tagPill.icon * 0.32} ${-tagPill.icon * 0.34}`}
            fill="none" stroke="#16A34A" strokeWidth={tagPill.icon * 0.14} strokeLinecap="round" strokeLinejoin="round"
          />
          {tagPill.t.glyphs.map((g, i) => (g.d ? <path key={`tp${i}`} d={g.d} fill="#FFFFFF" /> : null))}
          <rect x={bx - 16} y={by - 8} width={brandW + 32} height={markS + 16} rx={(markS + 16) / 2} fill="#000" opacity={0.45} />
          <Mark x={bx} y={by} size={markS} />
          {brandLay.glyphs.map((g, i) => (g.d ? <path key={i} d={g.d} fill={g.segment ? '#FFD43B' : '#FFFFFF'} /> : null))}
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
