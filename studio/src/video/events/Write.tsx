// `write` events: handwritten text drawn glyph by glyph (outline traced with a pen stroke,
// ink fill revealed by a wipe that trails just behind the pen).
import type { Font } from 'opentype.js';
import React, { useMemo } from 'react';
import type { Segment, WriteEvent } from '../../shared/types';
import { SYMBOL_FALLBACK_FONTS, useFont } from '../fonts';
import { glyphProgress, layoutText, layoutWrite, missingChars, type TextLayout, writingSchedule } from '../handwriting';
import { fmt, penEase, sub } from '../draw';
import { color, handwritingFont, type EventProps, type RenderCtx, sid, svgLayerStyle } from './common';

export interface HandwrittenTextProps {
  layout: TextLayout;
  /** 0..1 overall writing progress */
  progress: number;
  /** colour per segment */
  colors: string[];
  strokeWidth: number;
  idPrefix: string;
}

/** SVG <g> rendering a laid-out text at a given writing progress. Deterministic per frame. */
export const HandwrittenText: React.FC<HandwrittenTextProps> = ({ layout, progress, colors, strokeWidth, idPrefix }) => {
  const slots = writingSchedule(layout);
  const defs: React.ReactNode[] = [];
  const body: React.ReactNode[] = [];
  const sw = Math.max(0, strokeWidth);
  layout.glyphs.forEach((g, i) => {
    if (g.isSpace) return;
    const p = glyphProgress(slots[i], progress);
    if (p <= 0) return;
    const col = colors[g.segment] ?? colors[0] ?? '#FFFFFF';
    if (p >= 1) {
      body.push(
        <path key={i} d={g.d} fill={col} stroke={sw > 0 ? col : 'none'} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round" />,
      );
      return;
    }
    const strokeP = penEase(sub(p, 0, 0.78));
    const fillP = sub(p, 0.2, 1);
    const pad = sw + 3;
    const b = g.bbox;
    const slant = b.height * 0.18;
    const x0 = b.x - pad - slant;
    const top = b.y - pad;
    const bottom = b.y + b.height + pad;
    const xe = x0 + (b.width + 2 * pad + 2 * slant) * fillP;
    const clipId = `${idPrefix}-g${i}`;
    if (fillP > 0) {
      defs.push(
        <clipPath key={clipId} id={clipId}>
          <polygon points={`${fmt(x0)},${fmt(top)} ${fmt(xe + slant)},${fmt(top)} ${fmt(xe - slant)},${fmt(bottom)} ${fmt(x0)},${fmt(bottom)}`} />
        </clipPath>,
      );
      body.push(<path key={`f${i}`} d={g.d} fill={col} clipPath={`url(#${clipId})`} />);
    }
    if (strokeP > 0) {
      body.push(
        <path
          key={`s${i}`}
          d={g.d}
          fill="none"
          stroke={col}
          strokeWidth={Math.max(sw, 1.2) * 1.15}
          strokeLinejoin="round"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray={`${strokeP >= 1 ? 2 : strokeP} 2`}
        />,
      );
    }
  });
  return (
    <g>
      {defs.length ? <defs>{defs}</defs> : null}
      {body}
    </g>
  );
};

/** Hook: the handwriting font (+ the symbol fallback fonts, in order, when the text needs them). */
export function useHandwritingFonts(fontName: string, text: string, apiBase: string): { font: Font | null; fallbacks: (Font | null)[] } {
  const font = useFont(fontName, apiBase);
  const needsFallback = useMemo(() => (font ? missingChars(font, text).length > 0 : false), [font, text]);
  const want = (n: string) => (needsFallback && fontName !== n ? n : null);
  // one hook per fallback font (the list is a constant, so the hook order never changes)
  const f0 = useFont(want(SYMBOL_FALLBACK_FONTS[0]), apiBase, false);
  const f1 = useFont(want(SYMBOL_FALLBACK_FONTS[1]), apiBase, false);
  const fallbacks = useMemo(() => [f0, f1], [f0, f1]);
  return { font, fallbacks };
}

export function segmentColors(segments: Segment[] | null | undefined, base: string, ctx: RenderCtx): string[] {
  const def = color(base, ctx);
  if (!segments || !segments.length) return [def];
  return segments.map((s) => (s.color ? color(s.color, ctx, def) : def));
}

export const Write: React.FC<EventProps<WriteEvent>> = ({ ev, progress, ctx }) => {
  const { font, fallbacks } = useHandwritingFonts(handwritingFont(ctx, ev.font), ev.content, ctx.apiBase);
  const layout = useMemo(() => (font ? layoutWrite(ev, font, fallbacks) : null), [ev, font, fallbacks]);
  if (!layout) return null;
  const colors = segmentColors(ev.segments, ev.color, ctx);
  return (
    <svg width={ctx.canvasWidth} height={ctx.canvasHeight} style={svgLayerStyle}>
      <HandwrittenText
        layout={layout}
        progress={progress}
        colors={colors}
        strokeWidth={ev.strokeWidth ?? 1.5}
        idPrefix={`${ctx.idPrefix}-${sid(ev.id)}`}
      />
    </svg>
  );
};

/** Handwritten label helper used by graphs/diagrams/arrows (single colour). */
export const HandLabel: React.FC<{
  font: Font | null;
  text: string;
  x: number;
  y: number;
  fontSize: number;
  align?: 'left' | 'center' | 'right';
  /** vertical anchor: 'top' (y = top) or 'middle' (y = vertical centre) or 'baseline' */
  anchor?: 'top' | 'middle' | 'baseline';
  color: string;
  progress: number;
  idPrefix: string;
  strokeWidth?: number;
  fallback?: Font | null;
}> = ({ font, text, x, y, fontSize, align = 'center', anchor = 'middle', color: col, progress, idPrefix, strokeWidth, fallback }) => {
  if (!font || !text || progress <= 0) return null;
  const scale = fontSize / font.unitsPerEm;
  const ascent = font.ascender * scale;
  const descent = -font.descender * scale;
  const lines = text.split('\n').length;
  const lineH = fontSize * 1.15;
  let top = y;
  if (anchor === 'middle') {
    // centre the x-height region (visually centred) of the text block on y
    const blockH = (lines - 1) * lineH + ascent + descent;
    top = y - blockH / 2 + (ascent - descent) * 0.08;
  } else if (anchor === 'baseline') top = y - ascent;
  const layout = layoutText(font, { text, x, y: top, fontSize, lineHeight: 1.15, align, fallbacks: fallback ? [fallback] : [] });
  return (
    <HandwrittenText
      layout={layout}
      progress={progress}
      colors={[col]}
      strokeWidth={strokeWidth ?? Math.max(0.8, fontSize / 48)}
      idPrefix={idPrefix}
    />
  );
};
