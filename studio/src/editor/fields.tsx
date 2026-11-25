// Small form controls used by the inspector and panels.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import katex from 'katex';
import type { Point } from '../shared/types';
import { DEFAULT_PALETTE, resolveColor } from '../shared/types';
import { api, type FontInfo } from './api';
import { useResource } from './data';
import { Icon } from './icons';

export function Field({ label, children, hint, wide }: { label: string; children: ReactNode; hint?: string; wide?: boolean }) {
  return (
    <label className={`field${wide ? ' wide' : ''}`} title={hint}>
      <span className="field-label">{label}</span>
      <span className="field-control">{children}</span>
    </label>
  );
}

export function Section({ title, children, defaultOpen = true, right }: { title: string; children: ReactNode; defaultOpen?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`section${open ? ' open' : ''}`}>
      <div className="section-head" onClick={() => setOpen(!open)}>
        <Icon name={open ? 'down' : 'back'} size={12} style={open ? undefined : { transform: 'rotate(180deg)' }} />
        <span>{title}</span>
        <span className="section-right" onClick={(e) => e.stopPropagation()}>{right}</span>
      </div>
      {open && <div className="section-body">{children}</div>}
    </div>
  );
}

/** Numeric input committing live while typing (when the text parses) and on blur. */
export function Num({
  value, onChange, step = 1, min, max, placeholder, nullable, width, disabled,
}: {
  value: number | null | undefined; onChange: (v: number | null) => void; step?: number; min?: number; max?: number;
  placeholder?: string; nullable?: boolean; width?: number; disabled?: boolean;
}) {
  const fmt = (v: number | null | undefined) => (v == null || !isFinite(v) ? '' : String(Math.round(v * 1000) / 1000));
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(fmt(value));
  }, [value]);
  const commit = (t: string, final: boolean) => {
    if (t.trim() === '') {
      if (nullable) onChange(null);
      else if (final) setText(fmt(value));
      return;
    }
    let n = Number(t);
    if (!isFinite(n)) {
      if (final) setText(fmt(value));
      return;
    }
    if (min != null) n = Math.max(min, n);
    if (max != null) n = Math.min(max, n);
    if (n !== value) onChange(n);
    if (final) setText(fmt(n));
  };
  return (
    <input
      className="num"
      type="number"
      value={text}
      step={step}
      min={min}
      max={max}
      placeholder={placeholder ?? (nullable ? 'auto' : '')}
      style={width ? { width } : undefined}
      disabled={disabled}
      onFocus={() => (focused.current = true)}
      onBlur={(e) => {
        focused.current = false;
        commit(e.target.value, true);
      }}
      onChange={(e) => {
        setText(e.target.value);
        commit(e.target.value, false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

/** Text input / textarea committing on every change (callers coalesce undo steps). */
export function Txt({
  value, onChange, multiline, rows = 3, placeholder, mono, nullable, onBlur, autoFocus,
}: {
  value: string | null | undefined; onChange: (v: string | null) => void; multiline?: boolean; rows?: number;
  placeholder?: string; mono?: boolean; nullable?: boolean; onBlur?: () => void; autoFocus?: boolean;
}) {
  const [text, setText] = useState(value ?? '');
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value ?? '');
  }, [value]);
  const props = {
    value: text,
    placeholder,
    autoFocus,
    className: mono ? 'mono' : undefined,
    onFocus: () => (focused.current = true),
    onBlur: () => {
      focused.current = false;
      setText(value ?? '');
      onBlur?.();
    },
    onChange: (e: { target: { value: string } }) => {
      setText(e.target.value);
      onChange(nullable && e.target.value === '' ? null : e.target.value);
    },
  };
  return multiline ? <textarea rows={rows} {...props} /> : <input type="text" {...props} />;
}

export function Sel<T extends string | number>({
  value, options, onChange, disabled,
}: { value: T | null | undefined; options: ([T, string] | T)[]; onChange: (v: T) => void; disabled?: boolean }) {
  const opts = options.map((o) => (Array.isArray(o) ? o : ([o, String(o)] as [T, string])));
  return (
    <select
      value={value == null ? '' : String(value)}
      disabled={disabled}
      onChange={(e) => {
        const found = opts.find(([v]) => String(v) === e.target.value);
        if (found) onChange(found[0]);
      }}
    >
      {value == null && <option value="">—</option>}
      {opts.map(([v, l]) => (
        <option key={String(v)} value={String(v)}>{l}</option>
      ))}
    </select>
  );
}

export function Check({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <span className="check">
      <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
      {label && <span>{label}</span>}
    </span>
  );
}

export function Slider({ value, onChange, min, max, step = 1, suffix = '' }: { value: number; onChange: (v: number) => void; min: number; max: number; step?: number; suffix?: string }) {
  return (
    <span className="slider">
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="slider-val">{Math.round(value * 100) / 100}{suffix}</span>
    </span>
  );
}

export function PointField({ value, onChange }: { value: Point | null | undefined; onChange: (p: Point) => void }) {
  const v = value ?? { x: 0, y: 0 };
  return (
    <span className="pair">
      <span className="pair-l">x</span>
      <Num value={v.x} onChange={(x) => onChange({ ...v, x: x ?? 0 })} />
      <span className="pair-l">y</span>
      <Num value={v.y} onChange={(y) => onChange({ ...v, y: y ?? 0 })} />
    </span>
  );
}

export function RangeField({ value, onChange, step = 1 }: { value: [number, number]; onChange: (v: [number, number]) => void; step?: number }) {
  return (
    <span className="pair">
      <Num value={value[0]} step={step} onChange={(a) => onChange([a ?? 0, value[1]])} />
      <span className="pair-l">to</span>
      <Num value={value[1]} step={step} onChange={(b) => onChange([value[0], b ?? 0])} />
    </span>
  );
}

const NAMED = ['white', 'yellow', 'green', 'blue', 'red', 'purple', 'orange', 'pink', 'cyan', 'gray'];

/** Colour picker: palette name swatches + custom hex. Values are palette names or hex codes. */
export function ColorField({
  value, onChange, palette, allowNull, nullLabel = 'default',
}: { value: string | null | undefined; onChange: (v: string | null) => void; palette: Record<string, string>; allowNull?: boolean; nullLabel?: string }) {
  const names = useMemo(() => {
    const extra = Object.keys(palette).filter((k) => !NAMED.includes(k));
    return [...NAMED, ...extra];
  }, [palette]);
  const hex = resolveColor(value ?? 'white', palette);
  const [hexText, setHexText] = useState(value ?? '');
  useEffect(() => setHexText(value ?? ''), [value]);
  return (
    <span className="colorfield">
      <span className="swatches">
        {allowNull && (
          <button type="button" className={`swatch none${value == null ? ' on' : ''}`} title={nullLabel} onClick={() => onChange(null)}>
            <Icon name="x" size={10} />
          </button>
        )}
        {names.map((n) => (
          <button
            type="button"
            key={n}
            className={`swatch${value === n ? ' on' : ''}`}
            style={{ background: palette[n] ?? DEFAULT_PALETTE[n] }}
            title={n}
            onClick={() => onChange(n)}
          />
        ))}
      </span>
      <span className="colorcustom">
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#ffffff'} onChange={(e) => onChange(e.target.value.toUpperCase())} title="Custom colour" />
        <input
          type="text"
          className="mono"
          value={hexText}
          placeholder={allowNull ? nullLabel : 'name or #hex'}
          onChange={(e) => setHexText(e.target.value)}
          onBlur={() => {
            const t = hexText.trim();
            if (!t) {
              if (allowNull) onChange(null);
              else setHexText(value ?? '');
            } else if (/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t) || /^[a-z][a-z0-9_-]*$/i.test(t)) onChange(t);
            else setHexText(value ?? '');
          }}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      </span>
    </span>
  );
}

/** Compact colour control (palette dropdown + custom picker) for list rows. */
export function MiniColor({ value, onChange, palette, allowNull }: { value: string | null | undefined; onChange: (v: string | null) => void; palette: Record<string, string>; allowNull?: boolean }) {
  const names = Object.keys({ ...DEFAULT_PALETTE, ...palette });
  const hex = resolveColor(value ?? 'white', palette);
  const isCustom = !!value && !names.includes(value);
  return (
    <span className="minicolor">
      <span className="mini-dot" style={{ background: value ? hex : 'transparent' }} />
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}>
        {allowNull && <option value="">default</option>}
        {!allowNull && !value && <option value="">—</option>}
        {names.map((n) => <option key={n} value={n}>{n}</option>)}
        {isCustom && <option value={value!}>{value}</option>}
      </select>
      <input type="color" value={/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#ffffff'} onChange={(e) => onChange(e.target.value.toUpperCase())} title="Custom colour" />
    </span>
  );
}

export function useFonts(): FontInfo[] {
  const [fonts] = useResource('fonts', api.fonts);
  return useMemo(() => {
    const list = fonts ?? [];
    return [...list].sort((a, b) => (a.handwriting === b.handwriting ? a.name.localeCompare(b.name) : a.handwriting ? -1 : 1));
  }, [fonts]);
}

export function FontSelect({ value, onChange, allowNull, defaultLabel }: { value: string | null | undefined; onChange: (v: string | null) => void; allowNull?: boolean; defaultLabel?: string }) {
  const fonts = useFonts();
  const known = fonts.some((f) => f.name === value);
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}>
      {allowNull && <option value="">{defaultLabel ?? 'Default'}</option>}
      {value && !known && <option value={value}>{value}</option>}
      {fonts.some((f) => f.handwriting) && (
        <optgroup label="Handwriting">
          {fonts.filter((f) => f.handwriting).map((f) => <option key={f.name} value={f.name}>{f.name}</option>)}
        </optgroup>
      )}
      <optgroup label="Other fonts">
        {fonts.filter((f) => !f.handwriting).map((f) => <option key={f.name} value={f.name}>{f.name}</option>)}
      </optgroup>
    </select>
  );
}

export function LatexPreview({ latex, color }: { latex: string; color?: string }) {
  const html = useMemo(() => {
    try {
      return katex.renderToString(latex || '\\;', { throwOnError: true, displayMode: true, strict: 'ignore' });
    } catch (e) {
      return `<span class="latex-error">${String((e as Error).message).replace(/</g, '&lt;')}</span>`;
    }
  }, [latex]);
  return <div className="latex-preview" style={color ? { color } : undefined} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Btn({
  icon, children, onClick, kind, title, disabled, small, busy, type,
}: {
  icon?: string; children?: ReactNode; onClick?: () => void; kind?: 'primary' | 'danger' | 'ghost' | 'accent';
  title?: string; disabled?: boolean; small?: boolean; busy?: boolean; type?: 'button' | 'submit';
}) {
  return (
    <button
      type={type ?? 'button'}
      className={`btn${kind ? ' ' + kind : ''}${small ? ' small' : ''}${busy ? ' busy' : ''}`}
      onClick={onClick}
      title={title}
      disabled={disabled || busy}
    >
      {busy ? <span className="spinner" /> : icon ? <Icon name={icon} size={small ? 13 : 15} /> : null}
      {children && <span>{children}</span>}
    </button>
  );
}

/** Runs an async action, tracking a busy flag. */
export function useBusy(): [boolean, <T>(fn: () => Promise<T>) => Promise<T | undefined>] {
  const [busy, setBusy] = useState(false);
  const run = async <T,>(fn: () => Promise<T>) => {
    setBusy(true);
    try {
      return await fn();
    } finally {
      setBusy(false);
    }
  };
  return [busy, run];
}
