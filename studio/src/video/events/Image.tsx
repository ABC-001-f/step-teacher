// `image` events: pictures on the board (project files or online URLs).
import React, { useState } from 'react';
import { Img } from 'remotion';
import type { ImageEvent } from '../../shared/types';
import { penEase } from '../draw';
import { resolveAsset } from '../layout';
import { type EventProps } from './common';

export const ImageView: React.FC<EventProps<ImageEvent>> = ({ ev, progress, ctx }) => {
  const [failed, setFailed] = useState(false);
  const size = ev.size ?? { width: 480, height: 360 };
  const src = resolveAsset(ev.src, ctx.assetBase);
  const anim = ev.animation ?? 'fade';
  const p = anim === 'none' ? 1 : penEase(progress);
  const style: React.CSSProperties = {
    position: 'absolute',
    left: ev.position.x,
    top: ev.position.y,
    width: size.width,
    height: size.height,
    pointerEvents: 'none',
  };
  if (anim === 'fade') style.opacity = p;
  if (anim === 'wipe' && p < 1) {
    const clip = `inset(0 ${((1 - p) * 100).toFixed(3)}% 0 0)`;
    style.clipPath = clip;
    style.WebkitClipPath = clip;
  }
  if (failed || !ev.src) {
    return (
      <div
        style={{
          ...style,
          border: '3px dashed #F87171',
          color: '#F87171',
          fontFamily: 'sans-serif',
          fontSize: 22,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          padding: 12,
          boxSizing: 'border-box',
        }}
      >
        Image not found: {ev.src}
      </div>
    );
  }
  return (
    <div style={style}>
      <Img
        src={src}
        maxRetries={1}
        onError={() => setFailed(true)}
        style={{ width: '100%', height: '100%', objectFit: ev.fit ?? 'contain', display: 'block' }}
      />
      {ev.credit ? (
        <div
          style={{
            position: 'absolute',
            right: 4,
            bottom: -22,
            fontSize: 14,
            color: 'rgba(255,255,255,0.55)',
            fontFamily: 'sans-serif',
            whiteSpace: 'nowrap',
          }}
        >
          {ev.credit}
        </div>
      ) : null}
    </div>
  );
};
