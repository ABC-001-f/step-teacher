// Font loading for the video engine.
// Handwriting fonts are fetched from the backend (`${apiBase}/fonts/file/<name>`), parsed with
// opentype.js (for glyph outlines) and also registered as CSS FontFaces (for `text` events / labels).
import { parse, type Font } from 'opentype.js';
import { useEffect, useRef, useState } from 'react';
import { useDelayRender } from 'remotion';

const fontCache = new Map<string, Font>();
const fontPromises = new Map<string, Promise<Font>>();
const cssPromises = new Map<string, Promise<void>>();
const cssReady = new Set<string>();
const failedFonts = new Set<string>();

export const DEFAULT_HANDWRITING_FONT = 'Ink Free';

export function fontUrl(name: string, apiBase: string): string {
  const base = (apiBase || '').replace(/\/+$/, '');
  return `${base}/fonts/file/${encodeURIComponent(name)}`;
}

/** Synchronously returns a font that was already loaded (by any apiBase), or null. */
export function getCachedFont(name: string | null | undefined): Font | null {
  if (!name) return null;
  return fontCache.get(name) ?? null;
}

/** Loads (once) and parses a font by family name. */
export function loadFont(name: string, apiBase: string): Promise<Font> {
  const cached = fontCache.get(name);
  if (cached) return Promise.resolve(cached);
  const pending = fontPromises.get(name);
  if (pending) return pending;
  const url = fontUrl(name, apiBase);
  const p = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.arrayBuffer();
    })
    .then((buf) => {
      const font = parse(buf);
      fontCache.set(name, font);
      failedFonts.delete(name);
      return font;
    })
    .catch((err: unknown) => {
      fontPromises.delete(name);
      failedFonts.add(name);
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Could not load font "${name}" from ${url}: ${msg}`);
    });
  fontPromises.set(name, p);
  return p;
}

/** Registers the font file as a CSS FontFace (family = `name`). Never rejects. */
export function loadCssFont(name: string, apiBase: string): Promise<void> {
  const pending = cssPromises.get(name);
  if (pending) return pending;
  const p = (async () => {
    if (typeof document === 'undefined' || typeof FontFace === 'undefined') return;
    try {
      const face = new FontFace(name, `url("${fontUrl(name, apiBase)}")`);
      await face.load();
      document.fonts.add(face);
    } catch {
      // The family may still be installed locally; CSS falls back gracefully.
    }
    cssReady.add(name);
  })();
  cssPromises.set(name, p);
  return p;
}

/**
 * React hook: returns the parsed font (null while loading). Blocks rendering with
 * delayRender until the font is available. When `required` (default) a load failure cancels
 * the render with a clear error; otherwise the hook just returns null.
 */
export function useFont(name: string | null | undefined, apiBase: string, required = true): Font | null {
  const { delayRender, continueRender, cancelRender } = useDelayRender();
  const [, setVersion] = useState(0);
  const skip = (n: string | null | undefined) => !n || !!getCachedFont(n) || (!required && failedFonts.has(n));
  const [initialHandle] = useState<number | null>(() => (skip(name) ? null : delayRender(`Loading font ${name}`)));
  const first = useRef(true);
  useEffect(() => {
    let handle = first.current ? initialHandle : null;
    first.current = false;
    if (skip(name)) {
      if (handle !== null) continueRender(handle);
      setVersion((v) => v + 1);
      return;
    }
    if (handle === null) handle = delayRender(`Loading font ${name}`);
    const h = handle;
    let alive = true;
    loadFont(name as string, apiBase)
      .then(() => {
        if (alive) setVersion((v) => v + 1);
        continueRender(h);
      })
      .catch((err: Error) => {
        if (required) {
          cancelRender(err);
        } else {
          if (alive) setVersion((v) => v + 1);
          continueRender(h);
        }
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, apiBase, required]);
  return getCachedFont(name);
}

/** React hook: waits (delayRender) until the CSS FontFace for `name` is registered. */
export function useCssFont(name: string, apiBase: string): void {
  const { delayRender, continueRender } = useDelayRender();
  const [initialHandle] = useState<number | null>(() => (cssReady.has(name) ? null : delayRender(`Loading CSS font ${name}`)));
  const first = useRef(true);
  useEffect(() => {
    let handle = first.current ? initialHandle : null;
    first.current = false;
    if (cssReady.has(name)) {
      if (handle !== null) continueRender(handle);
      return;
    }
    if (handle === null) handle = delayRender(`Loading CSS font ${name}`);
    const h = handle;
    loadCssFont(name, apiBase).then(() => continueRender(h));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, apiBase]);
}

/** Loads several fonts up-front, ignoring failures. */
export async function preloadFonts(names: string[], apiBase: string): Promise<void> {
  await Promise.all(names.map((n) => loadFont(n, apiBase).catch(() => undefined)));
}

/**
 * Fallback fonts, tried in order, for symbols missing from handwriting fonts (loaded only when
 * needed, optional). Segoe UI Symbol (Noto Sans Symbols 2 on the Linux build server) has ticks,
 * crosses and pictographs; Noto Sans Math has logic and set operators (∧ ∨ → ↔ ≡ ∀ ∃ ∈ ∪ ...),
 * arrows and Greek, which neither Kalam nor Noto Sans Symbols 2 contain.
 */
export const SYMBOL_FALLBACK_FONTS = ['Segoe UI Symbol', 'Noto Sans Math'] as const;
export const SYMBOL_FALLBACK_FONT = SYMBOL_FALLBACK_FONTS[0];

/** The symbol fallback fonts that are loaded (missing ones are null). */
export function getSymbolFallbacks(): (Font | null)[] {
  return SYMBOL_FALLBACK_FONTS.map((n) => getCachedFont(n));
}
