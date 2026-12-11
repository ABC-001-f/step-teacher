// App ribbon at the very bottom of the video: icon + app name + "Free on Google Play" and a
// scrolling (marquee) line of messages. It slides up, stays `show` seconds, and slides away.
// With position "top" (Shorts: the "Full lesson" ribbon) it is bigger and slides down from the top;
// with atEnd it appears only once, over the last `show` seconds.
//
// Timing (see promoStartTimes): first at `start`, then every `every` seconds; an appearance
// that would overlap the Like & Subscribe card (SubscribeCta) is moved after it, or dropped.
import React from 'react';
import { AbsoluteFill, Easing, Img, Sequence, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import type { Promo } from '../shared/types';
import { CTA_SECONDS, ctaStartTimes } from './SubscribeCta';

const YELLOW = '#FFD43B';

export function promoStartTimes(duration: number, promo: Promo): number[] {
  const show = Math.min(promo.show ?? 12, duration);
  if (promo.atEnd) return duration > 0 ? [Math.max(0, duration - show)] : []; // once, over the last `show` seconds
  const every = Math.max(20, promo.every ?? 150);
  // a ribbon at the top never covers the Like & Subscribe card (bottom), so it needs no room for it
  const cta = promo.position === 'top' ? [] : ctaStartTimes(duration).map((t) => [t - 0.5, t + CTA_SECONDS + 0.5] as const);
  const out: number[] = [];
  for (let t = Math.max(0, promo.start ?? 20); t + show <= duration; t += every) {
    let s = t;
    for (const [a, b] of cta) if (s < b && s + show > a) s = b; // move after the card
    if (s + show <= duration && !cta.some(([a, b]) => s < b && s + show > a)) {
      if (!out.length || s - out[out.length - 1] >= show) out.push(s);
    }
  }
  return out;
}

const Ribbon: React.FC<{ promo: Promo; len: number; assetBase: string }> = ({ promo, len, assetBase }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = frame / fps;
  const s = Math.min(width, height) / 1080;
  const top = promo.position === 'top';
  const h = (top ? 110 : 84) * s; // bigger on Shorts, read on a phone
  // top ribbon: below YouTube's search/camera icons in the Shorts player
  const topY = top ? Math.max(0, Math.min(height * 0.085, 170 * s)) : 0;

  const enter = interpolate(t, [0, 0.5], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
  const exit = interpolate(t, [len - 0.5, len], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.in(Easing.cubic) });
  const shown = enter * (1 - exit);
  const hide = (1 - shown) * (h + topY + 8 * s);

  const icon = promo.icon ? (/^(data:|https?:)/.test(promo.icon) ? promo.icon : assetBase + promo.icon) : null;
  const text = (promo.messages ?? []).filter(Boolean).join('     •     ');
  // marquee: the text enters from the right edge and scrolls left at a steady speed
  const speed = 150 * s; // px per second
  const offset = width - (t - 0.3) * speed;

  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          ...(top ? { top: topY } : { bottom: 0 }),
          height: h,
          transform: `translateY(${top ? -hide : hide}px)`,
          background: 'rgba(12,12,16,0.94)',
          ...(top ? { borderTop: `${4 * s}px solid ${YELLOW}`, borderBottom: `${4 * s}px solid ${YELLOW}` } : { borderTop: `${3 * s}px solid ${YELLOW}` }),
          display: 'flex',
          alignItems: 'center',
          overflow: 'hidden',
          fontFamily: 'Segoe UI, Roboto, Helvetica, Arial, sans-serif',
        }}
      >
        <div style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, overflow: 'hidden' }}>
          {text ? (
            <div
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                display: 'flex',
                alignItems: 'center',
                whiteSpace: 'nowrap',
                transform: `translateX(${offset}px)`,
                color: '#F2F2F2',
                fontSize: (top ? 40 : 30) * s,
                fontWeight: top ? 700 : 400,
              }}
            >
              {text}
            </div>
          ) : null}
        </div>
        {/* fixed brand block on the left, over the scrolling text */}
        <div
          style={{
            position: 'relative',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 14 * s,
            padding: `0 ${(top ? 70 : 26) * s}px 0 ${18 * s}px`,
            background: top
              ? `linear-gradient(90deg, rgba(12,12,16,1) calc(100% - ${50 * s}px), rgba(12,12,16,0))` // solid under the name
              : 'linear-gradient(90deg, rgba(12,12,16,1) 85%, rgba(12,12,16,0))',
          }}
        >
          {icon ? <Img src={icon} style={{ width: (top ? 80 : 60) * s, height: (top ? 80 : 60) * s, borderRadius: 14 * s }} /> : null}
          <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.1 }}>
            <span style={{ color: '#FFFFFF', fontWeight: 800, fontSize: (top ? 44 : 32) * s }}>{promo.name}</span>
            {promo.subtitle ? <span style={{ color: YELLOW, fontWeight: 600, fontSize: (top ? 28 : 21) * s }}>{promo.subtitle}</span> : null}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const PromoRibbon: React.FC<{ promo: Promo; durationInFrames: number; assetBase: string }> = ({ promo, durationInFrames, assetBase }) => {
  const { fps } = useVideoConfig();
  const duration = durationInFrames / fps;
  const len = Math.min(promo.show ?? 12, duration);
  return (
    <>
      {promoStartTimes(duration, promo).map((t) => (
        <Sequence key={t} from={Math.round(t * fps)} durationInFrames={Math.max(1, Math.round(len * fps))} name="App ribbon">
          <Ribbon promo={promo} len={len} assetBase={assetBase} />
        </Sequence>
      ))}
    </>
  );
};
