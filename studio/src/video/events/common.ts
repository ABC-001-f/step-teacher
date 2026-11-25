import type React from 'react';
import type { Point, Script } from '../../shared/types';
import { resolveColor } from '../../shared/types';

/** Everything an event renderer needs besides the event itself. */
export interface RenderCtx {
  /** Retimed script. */
  script: Script;
  palette: Record<string, string>;
  apiBase: string;
  assetBase: string;
  fps: number;
  /** Group offset already applied by the wrapper (used to convert absolute target boxes to local). */
  offset: Point;
  /** Unique prefix for SVG ids (clipPaths, masks). */
  idPrefix: string;
  background: string;
  canvasWidth: number;
  canvasHeight: number;
}

export interface EventProps<E> {
  ev: E;
  /** Draw progress 0..1 over the event duration. */
  progress: number;
  /** Seconds since the event started. */
  local: number;
  ctx: RenderCtx;
}

export const color = (c: string | null | undefined, ctx: RenderCtx, fallback = '#FFFFFF') => resolveColor(c, ctx.palette, fallback);

export const handwritingFont = (ctx: RenderCtx, font?: string | null) => font || ctx.script.defaults?.font || 'Ink Free';

/** Absolutely positioned full-canvas SVG layer. */
export const svgLayerStyle: React.CSSProperties = {
  position: 'absolute',
  left: 0,
  top: 0,
  overflow: 'visible',
  pointerEvents: 'none',
};

/** Safe SVG id fragment. */
export const sid = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_');
