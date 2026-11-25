// `equation` events: KaTeX maths, revealed part by part with a left-to-right wipe and a
// soft glowing pen tip at the wipe edge.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useDelayRender } from 'remotion';
import type { EquationEvent } from '../../shared/types';
import { lighten, sub } from '../draw';
import { ensureKatexFonts, EQUATION_LINE_HEIGHT, EQUATION_PART_GAP_EM, equationParts, KATEX_SCALE, katexFontsReady, renderLatex } from '../equationMeasure';
import { color, type EventProps, type RenderCtx } from './common';

/** Hook: delays rendering until KaTeX fonts are loaded; returns true once they are. */
export function useKatexFonts(enabled = true): boolean {
  const { delayRender, continueRender } = useDelayRender();
  const [ready, setReady] = useState(() => katexFontsReady());
  const [handle] = useState<number | null>(() => (!enabled || katexFontsReady() ? null : delayRender('Loading KaTeX fonts')));
  const done = useRef(false);
  useEffect(() => {
    if (!enabled && handle === null) return;
    if (katexFontsReady()) {
      setReady(true);
      if (handle !== null && !done.current) {
        done.current = true;
        continueRender(handle);
      }
      return;
    }
    ensureKatexFonts().then(() => {
      setReady(true);
      // one extra frame so layout with the loaded fonts settles
      requestAnimationFrame(() => {
        if (handle !== null && !done.current) {
          done.current = true;
          continueRender(handle);
        }
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  return ready;
}

export { ensureKatexFonts, renderLatex };

/** Slot of each part ∝ (cleaned) latex length. */
export function partSlots(latexes: string[]): { start: number; end: number }[] {
  const weights = latexes.map((l) => Math.max(1, l.replace(/\\[a-zA-Z]+/g, 'x').replace(/[{}\s^_]/g, '').length));
  const pause = 0.6;
  const total = weights.reduce((a, b) => a + b, 0) + pause * Math.max(0, weights.length - 1);
  let t = 0;
  return weights.map((w, i) => {
    const s = t / total;
    t += w;
    const e = t / total;
    if (i < weights.length - 1) t += pause;
    return { start: s, end: e };
  });
}

const PenTip: React.FC<{ colour: string; size: number }> = ({ colour, size }) => (
  <span
    style={{
      position: 'absolute',
      top: '50%',
      width: size,
      height: size,
      marginLeft: -size / 2,
      marginTop: -size / 2,
      borderRadius: '50%',
      background: `radial-gradient(circle, #ffffff 0%, ${lighten(colour, 0.5)} 35%, rgba(255,255,255,0) 70%)`,
      boxShadow: `0 0 ${size}px ${size / 3}px ${lighten(colour, 0.3)}`,
      opacity: 0.85,
      pointerEvents: 'none',
    }}
  />
);

export interface EquationViewProps {
  ev: EquationEvent;
  progress: number;
  ctx: RenderCtx;
  /** Render fully (no animation), e.g. thumbnails. */
  still?: boolean;
}

export const EquationView: React.FC<EquationViewProps> = ({ ev, progress, ctx, still }) => {
  useKatexFonts();
  const parts = equationParts(ev);
  const rendered = useMemo(() => parts.map((p) => renderLatex(p.latex)), [parts]);
  const slots = useMemo(() => partSlots(parts.map((p) => p.latex)), [parts]);
  const base = color(ev.color, ctx);
  const anim = still ? 'none' : ev.animation ?? 'write';
  const fs = ev.fontSize;
  const translateX = ev.align === 'center' ? '-50%' : ev.align === 'right' ? '-100%' : '0';
  const containerOpacity = anim === 'fade' ? progress : 1;
  return (
    <div
      style={{
        position: 'absolute',
        left: ev.position.x,
        top: ev.position.y,
        transform: `translateX(${translateX})`,
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'baseline',
        gap: `${EQUATION_PART_GAP_EM * fs}px`,
        whiteSpace: 'nowrap',
        fontSize: fs / KATEX_SCALE,
        lineHeight: EQUATION_LINE_HEIGHT,
        color: base,
        opacity: containerOpacity,
        pointerEvents: 'none',
      }}
    >
      {parts.map((part, i) => {
        const col = part.color ? color(part.color, ctx, base) : base;
        const p = anim === 'write' ? sub(progress, slots[i].start, slots[i].end) : 1;
        const r = rendered[i];
        if (anim === 'write' && p <= 0) {
          // keep the layout stable: invisible placeholder
          return (
            <span key={i} style={{ visibility: 'hidden', display: 'inline-block' }} dangerouslySetInnerHTML={{ __html: r.html }} />
          );
        }
        const clip = p < 1 ? `inset(-0.6em ${((1 - p) * 100).toFixed(3)}% -0.6em -0.3em)` : undefined;
        return (
          <span key={i} style={{ position: 'relative', display: 'inline-block', color: col }}>
            {r.error ? (
              <span style={{ color: '#F87171', fontFamily: 'monospace', fontSize: '0.6em' }}>{part.latex} ⚠ {r.error}</span>
            ) : (
              <span style={{ display: 'inline-block', clipPath: clip, WebkitClipPath: clip }} dangerouslySetInnerHTML={{ __html: r.html }} />
            )}
            {p > 0 && p < 1 ? (
              <span style={{ position: 'absolute', left: `${p * 100}%`, top: 0, bottom: 0 }}>
                <PenTip colour={col} size={Math.max(10, fs * 0.28)} />
              </span>
            ) : null}
          </span>
        );
      })}
    </div>
  );
};

export const Equation: React.FC<EventProps<EquationEvent>> = ({ ev, progress, ctx }) => (
  <EquationView ev={ev} progress={progress} ctx={ctx} />
);
