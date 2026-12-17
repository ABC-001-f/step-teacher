// `text` events: typeset text with fade / typewriter / wipe / handwriting animations.
import React, { useMemo } from 'react';
import type { TextEvent } from '../../shared/types';
import { SYMBOL_FALLBACK_FONTS, useCssFont } from '../fonts';
import { layoutText } from '../handwriting';
import { color, type EventProps, sid, svgLayerStyle } from './common';
import { HandwrittenText, useHandwritingFonts } from './Write';

const LINE_HEIGHT = 1.25;

const HandwritingText: React.FC<EventProps<TextEvent>> = ({ ev, progress, ctx }) => {
  // handwriting animation: the given font, else the lesson's handwriting font
  const fontName = ev.font || ctx.script.defaults?.font || 'Ink Free';
  const { font, fallbacks } = useHandwritingFonts(fontName, ev.content, ctx.apiBase);
  const layout = useMemo(
    () =>
      font
        ? layoutText(font, {
            text: ev.content,
            x: ev.position.x,
            y: ev.position.y,
            fontSize: ev.fontSize,
            lineHeight: LINE_HEIGHT,
            align: ev.align,
            maxWidth: ev.maxWidth,
            fallbacks,
          })
        : null,
    [font, fallbacks, ev.content, ev.position.x, ev.position.y, ev.fontSize, ev.align, ev.maxWidth],
  );
  if (!layout) return null;
  return (
    <svg width={ctx.canvasWidth} height={ctx.canvasHeight} style={svgLayerStyle}>
      <HandwrittenText
        layout={layout}
        progress={progress}
        colors={[color(ev.color, ctx)]}
        strokeWidth={ev.bold ? Math.max(1.5, ev.fontSize * 0.035) : Math.max(0.8, ev.fontSize / 60)}
        idPrefix={`${ctx.idPrefix}-${sid(ev.id)}`}
      />
    </svg>
  );
};

const CssText: React.FC<EventProps<TextEvent>> = ({ ev, progress, ctx }) => {
  const fontName = ev.font || ctx.script.defaults?.textFont || 'Segoe UI';
  useCssFont(fontName, ctx.apiBase);
  // symbols the text font lacks (∧ ∨ → ≡ ∀ ...) fall back to these instead of showing as boxes
  useCssFont(SYMBOL_FALLBACK_FONTS[0], ctx.apiBase);
  useCssFont(SYMBOL_FALLBACK_FONTS[1], ctx.apiBase);
  const anim = ev.animation ?? 'fade';
  const translateX = ev.align === 'center' ? '-50%' : ev.align === 'right' ? '-100%' : '0';
  const style: React.CSSProperties = {
    position: 'absolute',
    left: ev.position.x,
    top: ev.position.y,
    transform: `translateX(${translateX})`,
    fontFamily: `"${fontName}", "Segoe UI", ${SYMBOL_FALLBACK_FONTS.map((n) => `"${n}"`).join(", ")}, sans-serif`,
    fontSize: ev.fontSize,
    fontWeight: ev.bold ? 700 : 400,
    lineHeight: LINE_HEIGHT,
    color: color(ev.color, ctx),
    textAlign: ev.align,
    whiteSpace: ev.maxWidth ? 'pre-wrap' : 'pre',
    width: ev.maxWidth ?? undefined,
    pointerEvents: 'none',
  };
  if (anim === 'fade') style.opacity = progress;
  if (anim === 'wipe' && progress < 1) {
    const clip = `inset(-10% ${((1 - progress) * 100).toFixed(3)}% -10% -2%)`;
    style.clipPath = clip;
    style.WebkitClipPath = clip;
  }
  if (anim === 'typewriter' && progress < 1) {
    const chars = Array.from(ev.content);
    const n = Math.floor(chars.length * progress + 1e-9);
    return (
      <div style={style}>
        <span>{chars.slice(0, n).join('')}</span>
        <span style={{ visibility: 'hidden' }}>{chars.slice(n).join('')}</span>
      </div>
    );
  }
  return <div style={style}>{ev.content}</div>;
};

export const Text: React.FC<EventProps<TextEvent>> = (props) =>
  props.ev.animation === 'handwriting' ? <HandwritingText {...props} /> : <CssText {...props} />;
