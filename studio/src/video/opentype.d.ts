// Minimal type declarations for opentype.js 1.3.4 (the package ships no types).
declare module 'opentype.js' {
  export interface BoundingBox {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }
  export interface PathCommand {
    type: 'M' | 'L' | 'C' | 'Q' | 'Z';
    x?: number;
    y?: number;
    x1?: number;
    y1?: number;
    x2?: number;
    y2?: number;
  }
  export class Path {
    commands: PathCommand[];
    fill: string | null;
    stroke: string | null;
    strokeWidth: number;
    toPathData(decimalPlaces?: number): string;
    getBoundingBox(): BoundingBox;
  }
  export class Glyph {
    name: string | null;
    index: number;
    unicode?: number;
    unicodes: number[];
    advanceWidth?: number;
    leftSideBearing?: number;
    getPath(x?: number, y?: number, fontSize?: number, options?: unknown, font?: Font): Path;
    getBoundingBox(): BoundingBox;
  }
  export class Font {
    unitsPerEm: number;
    ascender: number;
    descender: number;
    names: Record<string, unknown>;
    tables: Record<string, any>;
    charToGlyph(c: string): Glyph;
    stringToGlyphs(s: string, options?: unknown): Glyph[];
    getKerningValue(left: Glyph | number, right: Glyph | number): number;
    getAdvanceWidth(text: string, fontSize?: number, options?: unknown): number;
    getPath(text: string, x?: number, y?: number, fontSize?: number, options?: unknown): Path;
  }
  export function parse(buffer: ArrayBuffer, options?: unknown): Font;
  const opentype: { parse: typeof parse; Font: typeof Font; Path: typeof Path; Glyph: typeof Glyph };
  export default opentype;
}
