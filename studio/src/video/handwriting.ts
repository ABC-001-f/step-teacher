// Handwriting engine: lays text out with opentype.js glyph outlines and schedules the
// stroke-by-stroke writing animation. Rendering lives in events/Write.tsx.
import type { Font, PathCommand } from 'opentype.js';
import type { Align, Box, Segment, WriteEvent } from '../shared/types';
import { getCachedFont, SYMBOL_FALLBACK_FONT } from './fonts';

export interface GlyphShape {
  /** SVG path data of the glyph outline (canvas coordinates). Empty for spaces. */
  d: string;
  char: string;
  /** Index of the character in the full content string. */
  index: number;
  segment: number;
  line: number;
  /** Pen x position (left of the advance box) and advance width. */
  x: number;
  advance: number;
  baseline: number;
  /** Ink bounding box (advance box for empty glyphs). */
  bbox: Box;
  /** Outline length in px (approximate). */
  length: number;
  isSpace: boolean;
}

export interface TextLayout {
  glyphs: GlyphShape[];
  /** Whole text box: x/width from the line advance boxes, y = top, height covers all lines. */
  box: Box;
  /** Box per segment (null when the segment has no visible glyph). */
  segmentBoxes: (Box | null)[];
  lineBoxes: Box[];
  fontSize: number;
  segmentCount: number;
}

export interface LayoutOptions {
  text: string;
  segments?: Segment[] | null;
  x: number;
  y: number;
  fontSize: number;
  lineHeight: number;
  align: Align;
  maxWidth?: number | null;
  /** Fonts tried (in order) for characters that the main font lacks. */
  fallbacks?: (Font | null | undefined)[];
}

const layoutCache = new WeakMap<Font, Map<string, TextLayout>>();
const fontIds = new WeakMap<Font, number>();
let fontIdCounter = 0;
const fontId = (f: Font | null | undefined) => {
  if (!f) return 0;
  let id = fontIds.get(f);
  if (!id) {
    id = ++fontIdCounter;
    fontIds.set(f, id);
  }
  return id;
};

function commandsLength(cmds: PathCommand[]): number {
  let len = 0;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  for (const c of cmds) {
    if (c.type === 'M') {
      cx = sx = c.x ?? 0;
      cy = sy = c.y ?? 0;
    } else if (c.type === 'L') {
      len += Math.hypot((c.x ?? 0) - cx, (c.y ?? 0) - cy);
      cx = c.x ?? 0;
      cy = c.y ?? 0;
    } else if (c.type === 'Q' || c.type === 'C') {
      const steps = 8;
      let px = cx;
      let py = cy;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const mt = 1 - t;
        let x: number;
        let y: number;
        if (c.type === 'Q') {
          x = mt * mt * cx + 2 * mt * t * (c.x1 ?? 0) + t * t * (c.x ?? 0);
          y = mt * mt * cy + 2 * mt * t * (c.y1 ?? 0) + t * t * (c.y ?? 0);
        } else {
          x = mt * mt * mt * cx + 3 * mt * mt * t * (c.x1 ?? 0) + 3 * mt * t * t * (c.x2 ?? 0) + t * t * t * (c.x ?? 0);
          y = mt * mt * mt * cy + 3 * mt * mt * t * (c.y1 ?? 0) + 3 * mt * t * t * (c.y2 ?? 0) + t * t * t * (c.y ?? 0);
        }
        len += Math.hypot(x - px, y - py);
        px = x;
        py = y;
      }
      cx = c.x ?? 0;
      cy = c.y ?? 0;
    } else if (c.type === 'Z') {
      len += Math.hypot(sx - cx, sy - cy);
      cx = sx;
      cy = sy;
    }
  }
  return len;
}

const isBlank = (ch: string) => /\s/.test(ch);

interface CharInfo {
  ch: string;
  index: number;
  segment: number;
}

/** Split into lines (by \n) and optionally word-wrap them to maxWidth. */
function buildLines(chars: CharInfo[], measure: (s: CharInfo[]) => number, maxWidth?: number | null): CharInfo[][] {
  const hard: CharInfo[][] = [[]];
  for (const c of chars) {
    if (c.ch === '\n') hard.push([]);
    else if (c.ch !== '\r') hard[hard.length - 1].push(c);
  }
  if (!maxWidth || maxWidth <= 0) return hard;
  const out: CharInfo[][] = [];
  for (const line of hard) {
    const words: CharInfo[][] = [];
    let cur: CharInfo[] = [];
    for (let i = 0; i < line.length; i++) {
      cur.push(line[i]);
      if (isBlank(line[i].ch) && (i + 1 >= line.length || !isBlank(line[i + 1].ch))) {
        words.push(cur);
        cur = [];
      }
    }
    if (cur.length) words.push(cur);
    let acc: CharInfo[] = [];
    for (const w of words) {
      const trial = [...acc, ...w];
      const trimmed = trial.slice();
      while (trimmed.length && isBlank(trimmed[trimmed.length - 1].ch)) trimmed.pop();
      if (acc.length && measure(trimmed) > maxWidth) {
        out.push(acc);
        acc = [...w];
      } else {
        acc = trial;
      }
    }
    out.push(acc);
  }
  return out;
}

/** Look-alike substitutes for characters that handwriting fonts often lack. */
const SUBSTITUTES: Record<string, string> = {
  '−': '-', // minus sign
  '–': '-',
  '—': '-',
  '‐': '-',
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
  '·': '.',
  '⋅': '.',
  '′': "'",
  ' ': ' ',
};

const hasGlyph = (f: Font | null | undefined, ch: string) => {
  if (!f) return false;
  const g = f.charToGlyph(ch);
  return !!g && g.index !== 0;
};

/** Font + character actually used to draw a char: main font, look-alike in the main font, fallbacks, symbol font. */
function pickGlyph(main: Font, ch: string, fallbacks: (Font | null | undefined)[]): { f: Font; ch: string } {
  if (hasGlyph(main, ch)) return { f: main, ch };
  const sub = SUBSTITUTES[ch];
  if (sub && hasGlyph(main, sub)) return { f: main, ch: sub };
  for (const f of [...fallbacks, getCachedFont(SYMBOL_FALLBACK_FONT)]) {
    if (f && hasGlyph(f, ch)) return { f, ch };
  }
  return { f: main, ch };
}

/** Characters of `text` missing from `font` (ignoring whitespace). */
export function missingChars(font: Font, text: string): string[] {
  const out = new Set<string>();
  for (const ch of Array.from(text)) {
    if (isBlank(ch)) continue;
    if (!hasGlyph(font, ch) && !hasGlyph(font, SUBSTITUTES[ch] ?? '')) out.add(ch);
  }
  return [...out];
}

function unionBoxes(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const b of boxes) {
    x1 = Math.min(x1, b.x);
    y1 = Math.min(y1, b.y);
    x2 = Math.max(x2, b.x + b.width);
    y2 = Math.max(y2, b.y + b.height);
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** Lay out (multi-line, multi-colour) text as glyph outlines. Results are cached per font. */
export function layoutText(font: Font, opts: LayoutOptions): TextLayout {
  const segs: Segment[] = opts.segments && opts.segments.length ? opts.segments : [{ text: opts.text }];
  const fallbacks = opts.fallbacks ?? [];
  const key = JSON.stringify([
    segs.map((s) => s.text),
    opts.x,
    opts.y,
    opts.fontSize,
    opts.lineHeight,
    opts.align,
    opts.maxWidth ?? 0,
    [...fallbacks, getCachedFont(SYMBOL_FALLBACK_FONT)].map(fontId),
  ]);
  let perFont = layoutCache.get(font);
  if (!perFont) {
    perFont = new Map();
    layoutCache.set(font, perFont);
  }
  const hit = perFont.get(key);
  if (hit) return hit;

  const chars: CharInfo[] = [];
  let index = 0;
  segs.forEach((s, si) => {
    for (const ch of Array.from(s.text ?? '')) {
      chars.push({ ch, index, segment: si });
      index += ch.length;
    }
  });

  const fs = opts.fontSize;
  const glyphCache = new Map<string, { f: Font; g: ReturnType<Font['charToGlyph']> }>();
  const glyphOf = (c: CharInfo) => {
    const ch = c.ch === '\t' ? ' ' : c.ch;
    let r = glyphCache.get(ch);
    if (!r) {
      const pick = pickGlyph(font, ch, fallbacks);
      r = { f: pick.f, g: pick.f.charToGlyph(pick.ch) };
      glyphCache.set(ch, r);
    }
    return r;
  };
  const advanceOf = (c: CharInfo) => {
    const { f, g } = glyphOf(c);
    const scale = fs / f.unitsPerEm;
    let adv = (g.advanceWidth ?? f.unitsPerEm * 0.5) * scale;
    if (c.ch === '\t') adv *= 4;
    return adv;
  };
  const kern = (prev: CharInfo | null, c: CharInfo) => {
    if (!prev) return 0;
    const a = glyphOf(prev);
    const b = glyphOf(c);
    if (a.f !== b.f) return 0;
    try {
      return a.f.getKerningValue(a.g, b.g) * (fs / a.f.unitsPerEm);
    } catch {
      return 0;
    }
  };
  const measure = (line: CharInfo[]) => {
    let w = 0;
    let prev: CharInfo | null = null;
    for (const c of line) {
      w += kern(prev, c) + advanceOf(c);
      prev = c;
    }
    return w;
  };

  const lines = buildLines(chars, measure, opts.maxWidth);
  const scaleMain = fs / font.unitsPerEm;
  const ascent = font.ascender * scaleMain;
  const descent = -font.descender * scaleMain;
  const lineStep = fs * opts.lineHeight;

  const glyphs: GlyphShape[] = [];
  const lineBoxes: Box[] = [];
  lines.forEach((line, li) => {
    const visible = line.slice();
    while (visible.length && isBlank(visible[visible.length - 1].ch)) visible.pop();
    const width = measure(visible);
    let x = opts.x;
    if (opts.align === 'center') x = opts.x - width / 2;
    else if (opts.align === 'right') x = opts.x - width;
    const baseline = opts.y + ascent + li * lineStep;
    lineBoxes.push({ x, y: baseline - ascent, width, height: ascent + descent });
    let prev: CharInfo | null = null;
    for (const c of line) {
      x += kern(prev, c);
      const { g } = glyphOf(c);
      const adv = advanceOf(c);
      const blank = isBlank(c.ch);
      let d = '';
      let bbox: Box = { x, y: baseline - ascent, width: adv, height: ascent + descent };
      let length = 0;
      if (!blank) {
        const path = g.getPath(x, baseline, fs);
        if (path.commands.length) {
          d = path.toPathData(2);
          const bb = path.getBoundingBox();
          bbox = { x: bb.x1, y: bb.y1, width: Math.max(1, bb.x2 - bb.x1), height: Math.max(1, bb.y2 - bb.y1) };
          length = commandsLength(path.commands);
        }
      }
      glyphs.push({
        d,
        char: c.ch,
        index: c.index,
        segment: c.segment,
        line: li,
        x,
        advance: adv,
        baseline,
        bbox,
        length,
        isSpace: blank || !d,
      });
      x += adv;
      prev = c;
    }
  });

  const nonEmptyLines = lineBoxes.filter((b) => b.width > 0);
  const box = unionBoxes(nonEmptyLines.length ? nonEmptyLines : lineBoxes) ?? {
    x: opts.x,
    y: opts.y,
    width: 0,
    height: ascent + descent,
  };
  box.y = opts.y;
  box.height = (lines.length - 1) * lineStep + ascent + descent;
  const segmentBoxes = segs.map((_, si) => {
    const gs = glyphs.filter((g) => g.segment === si && !g.isSpace);
    if (!gs.length) return null;
    return unionBoxes(gs.map((g) => ({ x: g.x, y: g.baseline - ascent, width: g.advance, height: ascent + descent })));
  });

  const result: TextLayout = { glyphs, box, segmentBoxes, lineBoxes, fontSize: fs, segmentCount: segs.length };
  if (perFont.size > 500) perFont.clear();
  perFont.set(key, result);
  return result;
}

/** Layout of a `write` event at its own position (canvas coordinates, without group offset). */
export function layoutWrite(ev: WriteEvent, font: Font, fallbacks?: (Font | null | undefined)[]): TextLayout {
  return layoutText(font, {
    text: ev.content,
    segments: ev.segments,
    x: ev.position.x,
    y: ev.position.y,
    fontSize: ev.fontSize,
    lineHeight: ev.lineHeight || 1.3,
    align: ev.align ?? 'left',
    fallbacks,
  });
}

export interface GlyphSlot {
  start: number;
  end: number;
}

const scheduleCache = new WeakMap<TextLayout, GlyphSlot[]>();

/**
 * Writing schedule: one normalized time slot [start,end] (0..1) per glyph, proportional to the
 * glyph's outline length / advance. Spaces are short pauses, `=` and line breaks add extra pauses.
 * Consecutive slots overlap slightly so the pen flows from one letter into the next.
 */
export function writingSchedule(layout: TextLayout): GlyphSlot[] {
  const hit = scheduleCache.get(layout);
  if (hit) return hit;
  const fs = layout.fontSize || 1;
  type Item = { glyph: number; weight: number; pauseBefore: number };
  const items: Item[] = [];
  let pending = 0;
  let prevLine = 0;
  let prevChar = '';
  layout.glyphs.forEach((g, i) => {
    if (g.line !== prevLine) {
      pending += 0.9;
      prevLine = g.line;
    }
    if (g.isSpace) {
      pending += 0.32;
      items.push({ glyph: i, weight: 0, pauseBefore: 0 });
      prevChar = g.char;
      return;
    }
    if (prevChar === '=' || (prevChar === ' ' && items.length > 1 && layout.glyphs[i - 2]?.char === '=')) pending += 0.35;
    const w = Math.max(0.35, 0.45 * (g.advance / fs) + 0.55 * Math.min(3.5, g.length / (fs * 2.2)));
    items.push({ glyph: i, weight: w, pauseBefore: pending });
    pending = 0;
    prevChar = g.char;
  });
  const total = items.reduce((a, it) => a + it.weight + it.pauseBefore, 0) || 1;
  const slots: GlyphSlot[] = new Array(layout.glyphs.length);
  let t = 0;
  for (const it of items) {
    t += it.pauseBefore;
    const s = t / total;
    const e = (t + it.weight) / total;
    const spill = (e - s) * 0.25;
    slots[it.glyph] = it.weight === 0 ? { start: s, end: s } : { start: s, end: Math.min(1, e + spill) };
    t += it.weight;
  }
  scheduleCache.set(layout, slots);
  return slots;
}

/** Local progress (0..1) of a glyph at overall progress p. */
export function glyphProgress(slot: GlyphSlot | undefined, p: number): number {
  if (p >= 1) return 1;
  if (!slot) return 0;
  if (slot.end <= slot.start) return p >= slot.start ? 1 : 0;
  return Math.max(0, Math.min(1, (p - slot.start) / (slot.end - slot.start)));
}

/** Rough size estimate of a text box when the font is not loaded yet. */
export function estimateTextBox(
  text: string,
  x: number,
  y: number,
  fontSize: number,
  lineHeight: number,
  align: Align,
  charWidth = 0.5,
): Box {
  const lines = text.split('\n');
  const width = Math.max(1, ...lines.map((l) => l.length)) * fontSize * charWidth;
  const height = (lines.length - 1) * fontSize * lineHeight + fontSize * 1.25;
  let left = x;
  if (align === 'center') left = x - width / 2;
  else if (align === 'right') left = x - width;
  return { x: left, y, width, height };
}
