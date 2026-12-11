// "Like" + "Subscribe" call-to-action overlay, shown at the bottom-centre of the video.
//
// Timing (see ctaStartTimes): every 3 minutes (3:00, 6:00, ...) for videos of 3 minutes or
// longer; shorter videos show it twice — in the middle and at the very end. Portrait videos (Shorts)
// show it only at the end, so it never interrupts the teaching.
import React from 'react';
import { AbsoluteFill, Easing, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

/** Length of one appearance, in seconds. */
export const CTA_SECONDS = 6;
/** Interval between appearances for long videos, in seconds. */
export const CTA_INTERVAL = 180;

/** Start times (seconds) of every appearance for a video of `duration` seconds. */
export function ctaStartTimes(duration: number, show = CTA_SECONDS, interval = CTA_INTERVAL): number[] {
  if (!(duration > 0)) return [];
  const len = Math.min(show, duration);
  const out: number[] = [];
  if (duration < interval) {
    out.push(Math.max(0, duration / 2 - len / 2)); // middle
    out.push(Math.max(0, duration - len)); // end
  } else {
    for (let t = interval; t < duration; t += interval) out.push(Math.min(t, Math.max(0, duration - len)));
  }
  // drop appearances that would overlap the previous one (very short videos)
  const dedup: number[] = [];
  for (const t of out) if (!dedup.length || t - dedup[dedup.length - 1] >= len) dedup.push(t);
  return dedup;
}

const RED = '#E62117';
const BLUE = '#3EA6FF';

const ThumbIcon: React.FC<{ size: number; color: string; filled: boolean }> = ({ size, color, filled }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" style={{ display: 'block' }}>
    <path
      d="M2 21h4V9H2v12zm20-11c0-1.1-.9-2-2-2h-6.3l1-4.6v-.3c0-.4-.2-.8-.4-1.1L13.2 1 6.6 7.6C6.2 8 6 8.5 6 9v10c0 1.1.9 2 2 2h9c.8 0 1.5-.5 1.8-1.2l3-7.1c.1-.2.2-.5.2-.7v-2z"
      fill={filled ? color : 'none'}
      stroke={color}
      strokeWidth={filled ? 0 : 1.8}
      strokeLinejoin="round"
    />
  </svg>
);

const BellIcon: React.FC<{ size: number; color: string; angle: number }> = ({ size, color, angle }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" style={{ display: 'block', transform: `rotate(${angle}deg)`, transformOrigin: '50% 10%' }}>
    <path
      d="M12 22c1.1 0 2-.9 2-2h-4c0 1.1.9 2 2 2zm6-6v-5c0-3.1-1.6-5.6-4.5-6.3V4c0-.8-.7-1.5-1.5-1.5s-1.5.7-1.5 1.5v.7C7.6 5.4 6 7.9 6 11v5l-2 2v1h16v-1l-2-2z"
      fill={color}
    />
  </svg>
);

const Pointer: React.FC<{ size: number; press: number }> = ({ size, press }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" style={{ display: 'block', transform: `scale(${1 - 0.18 * press})`, transformOrigin: '20% 10%' }}>
    <path d="M5 2l14 10.5-6.2 1.1 3.9 7.4-2.9 1.5-3.9-7.4L5 19.6z" fill="#FFFFFF" stroke="#111111" strokeWidth={1.4} strokeLinejoin="round" />
  </svg>
);

/** One appearance; local frame 0 = start of the appearance. */
const CtaCard: React.FC<{ len: number }> = ({ len }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = frame / fps;
  const s = Math.min(width, height) / 1080;

  // enter / exit
  const enter = spring({ frame, fps, config: { damping: 14, stiffness: 160, mass: 0.7 } });
  const exit = interpolate(t, [len - 0.5, len], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.in(Easing.cubic) });
  const shown = enter * (1 - exit);
  const rise = (1 - shown) * 140 * s;

  // timeline of the fake clicks (scaled down for short appearances)
  const k = len / CTA_SECONDS;
  const likeAt = 1.5 * k;
  const subAt = 3.0 * k;
  const liked = t >= likeAt;
  const subscribed = t >= subAt;
  const pop = (at: number) => (t >= at ? spring({ frame: frame - Math.round(at * fps), fps, config: { damping: 8, stiffness: 220, mass: 0.5 } }) : 0);
  const likePop = pop(likeAt);
  const subPop = pop(subAt);
  const press = (at: number) => interpolate(t, [at - 0.12, at, at + 0.15], [0, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  // geometry (px, already scaled)
  const H = 104 * s;
  const gap = 22 * s;
  const likeW = 210 * s;
  const subW = 330 * s;
  const pad = 18 * s;
  const cardW = pad * 2 + likeW + gap + subW;
  const likeCx = pad + likeW / 2;
  const subCx = pad + likeW + gap + subW / 2;

  // pointer path: off to the right -> Like -> Subscribe -> away
  const px = interpolate(
    t,
    [0.5 * k, likeAt - 0.1 * k, likeAt + 0.4 * k, subAt - 0.1 * k, subAt + 0.6 * k, subAt + 1.2 * k],
    [cardW + 120 * s, likeCx, likeCx, subCx, subCx, cardW + 160 * s],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic) },
  );
  const py = interpolate(t, [0.5 * k, likeAt - 0.1 * k, subAt + 0.6 * k, subAt + 1.2 * k], [H + 60 * s, H * 0.55, H * 0.55, H + 80 * s], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.cubic),
  });
  const pointerOpacity = interpolate(t, [0.5 * k, 0.8 * k, subAt + 0.9 * k, subAt + 1.2 * k], [0, 1, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  // bell wiggle after subscribing
  const ring = t > subAt + 0.15 * k ? Math.sin((t - subAt) * 26) * 22 * Math.exp(-(t - subAt) * 1.6) : 0;

  // ripple rings at each click
  const ripple = (at: number, cx: number, color: string) => {
    const p = interpolate(t, [at, at + 0.6], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
    if (t < at || p >= 1) return null;
    const r = (30 + 90 * p) * s;
    return (
      <div
        style={{
          position: 'absolute',
          left: cx - r,
          top: pad + H / 2 - r,
          width: r * 2,
          height: r * 2,
          borderRadius: '50%',
          border: `${4 * s}px solid ${color}`,
          opacity: 1 - p,
          pointerEvents: 'none',
        }}
      />
    );
  };

  const font = `600 ${Math.round(38 * s)}px "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
  const btn: React.CSSProperties = {
    height: H,
    borderRadius: H / 2,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14 * s,
    font,
    letterSpacing: 0.3 * s,
    boxSizing: 'border-box',
  };

  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <div
        style={{
          position: 'absolute',
          left: (width - cardW) / 2,
          // portrait (Shorts): stay above YouTube's title and buttons, which cover the bottom of the screen
          bottom: height > width ? height * 0.245 : 34 * s, // Shorts: in the strip below the board (y 1300-1450)
          width: cardW,
          height: H + pad * 2,
          transform: `translateY(${rise}px) scale(${0.85 + 0.15 * shown})`,
          transformOrigin: '50% 100%',
          opacity: shown,
        }}
      >
        <div
          style={{
            position: 'absolute',
            inset: 0,
            borderRadius: (H + pad * 2) / 2,
            background: 'rgba(18,18,20,0.88)',
            boxShadow: `0 ${10 * s}px ${40 * s}px rgba(0,0,0,0.55), inset 0 0 0 ${2 * s}px rgba(255,255,255,0.12)`,
          }}
        />
        <div style={{ position: 'absolute', left: pad, top: pad, display: 'flex', gap }}>
          {/* Like */}
          <div
            style={{
              ...btn,
              width: likeW,
              color: liked ? '#0F0F0F' : '#FFFFFF',
              background: liked ? BLUE : 'rgba(255,255,255,0.10)',
              border: liked ? 'none' : `${3 * s}px solid rgba(255,255,255,0.85)`,
              transform: `scale(${1 + 0.12 * likePop * (1 - Math.min(1, (t - likeAt) * 1.2))})`,
            }}
          >
            <div style={{ transform: `scale(${1 + 0.35 * likePop * Math.max(0, 1 - (t - likeAt) * 1.5)}) rotate(${-14 * likePop * Math.max(0, 1 - (t - likeAt) * 1.5)}deg)` }}>
              <ThumbIcon size={46 * s} color={liked ? '#0F0F0F' : '#FFFFFF'} filled={liked} />
            </div>
            <span>{liked ? 'Liked' : 'Like'}</span>
          </div>
          {/* Subscribe */}
          <div
            style={{
              ...btn,
              width: subW,
              color: subscribed ? '#F1F1F1' : '#FFFFFF',
              background: subscribed ? '#3F3F46' : RED,
              transform: `scale(${1 + 0.1 * subPop * (1 - Math.min(1, (t - subAt) * 1.2))})`,
              boxShadow: subscribed ? 'none' : `0 0 ${24 * s}px rgba(230,33,23,${0.35 + 0.25 * Math.sin(t * 6) ** 2})`,
            }}
          >
            {subscribed ? <BellIcon size={42 * s} color="#F1F1F1" angle={ring} /> : null}
            <span>{subscribed ? 'Subscribed' : 'Subscribe'}</span>
          </div>
        </div>
        {ripple(likeAt, likeCx, BLUE)}
        {ripple(subAt, subCx, RED)}
        <div style={{ position: 'absolute', left: px - 8 * s, top: pad + py - 6 * s, opacity: pointerOpacity }}>
          <Pointer size={58 * s} press={Math.max(press(likeAt), press(subAt))} />
        </div>
      </div>
    </AbsoluteFill>
  );
};

/** All appearances of the call-to-action over the whole video. */
export const SubscribeCta: React.FC<{ durationInFrames: number }> = ({ durationInFrames }) => {
  const { fps, width, height } = useVideoConfig();
  const duration = durationInFrames / fps;
  const len = Math.min(CTA_SECONDS, duration);
  const starts = height > width ? (duration > 0 ? [Math.max(0, duration - len)] : []) : ctaStartTimes(duration);
  return (
    <>
      {starts.map((t) => {
        const from = Math.round(t * fps);
        const frames = Math.max(1, Math.min(Math.round(len * fps), durationInFrames - from));
        return (
          <Sequence key={`cta-${from}`} from={from} durationInFrames={frames} name="Like & Subscribe" layout="none">
            <CtaCard len={frames / fps} />
          </Sequence>
        );
      })}
    </>
  );
};
