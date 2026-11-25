// Type-specific content editors for every event type in types.ts.
import { useEffect, useState } from 'react';
import type {
  ArrowEvent, CircleEvent, EquationEvent, EraseEvent, FadeEvent, FreehandEvent, GroupEvent, HighlightEvent, ImageEvent,
  LineEvent, MoveEvent, RectangleEvent, ScaleEvent, Segment, TextEvent, TransitionEvent, UnderlineEvent, WriteEvent,
} from '../../shared/types';
import { resolveColor } from '../../shared/types';
import { api, fileUrl, type AssetInfo } from '../api';
import { Btn, Check, ColorField, Field, FontSelect, LatexPreview, MiniColor, Num, PointField, Sel, Section, Txt } from '../fields';
import { applyEdit, select, toastError, useStore } from '../store';
import { eventTitle, imageSize, pickFile } from '../util';
import { ListEditor, TargetPicker, TargetsEditor, mutFor, setterFor, type EditorProps } from './common';

const ALIGN: ['left' | 'center' | 'right', string][] = [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']];

/* ------------------------------------------------------------------ write */

export function WriteEditor({ ev, script }: EditorProps<WriteEvent>) {
  const set = setterFor(ev);
  const mut = mutFor(ev);
  const segs = ev.segments ?? null;
  const setSegs = (s: Segment[]) =>
    mut('segments', (e) => {
      e.segments = s;
      e.content = s.map((x) => x.text).join('');
    });
  return (
    <Section title="Handwriting">
      {segs ? (
        <>
          <div className="muted small">Coloured segments (written one after another; their text forms the content):</div>
          <ListEditor
            items={segs}
            onChange={(s) => (s.length ? setSegs(s) : mut('segments', (e) => { e.segments = null; }))}
            make={() => ({ text: ' more', color: 'yellow' })}
            addLabel="Add segment"
            render={(s, up, i) => (
              <div className="seg-row">
                <span className="seg-idx">#{i}</span>
                <Txt value={s.text} onChange={(t) => up({ text: t ?? '' })} />
                <MiniColor value={s.color} allowNull palette={script.palette} onChange={(c) => up({ color: c })} />
              </div>
            )}
          />
          <Btn small kind="ghost" onClick={() => mut('segments', (e) => { e.segments = null; })}>Use plain text (one colour)</Btn>
        </>
      ) : (
        <>
          <Field label="Content" wide>
            <Txt multiline rows={3} value={ev.content} onChange={(t) => t && set('content', t)} />
          </Field>
          <Btn small kind="ghost" icon="plus" onClick={() => setSegs(splitWords(ev.content, ev.color))} title="Split into words so each can have its own colour">Colour individual words</Btn>
        </>
      )}
      <Field label="Font"><FontSelect value={ev.font} allowNull defaultLabel={`Default (${script.defaults.font})`} onChange={(v) => set('font', v)} /></Field>
      <Field label="Font size"><Num value={ev.fontSize} min={6} max={600} onChange={(v) => set('fontSize', v ?? 72)} /></Field>
      <Field label="Stroke width" hint="Pen thickness of the handwriting outline"><Num value={ev.strokeWidth} min={0} max={20} step={0.1} onChange={(v) => set('strokeWidth', v ?? 1.5)} /></Field>
      <Field label="Align"><Sel value={ev.align} options={ALIGN} onChange={(v) => set('align', v)} /></Field>
      <Field label="Line height"><Num value={ev.lineHeight} min={0.5} max={4} step={0.05} onChange={(v) => set('lineHeight', v ?? 1.3)} /></Field>
      <Btn small kind="ghost" onClick={() => mut('duration', (e) => { e.duration = Math.round(Math.max(0.6, e.content.replace(/\s/g, '').length * script.defaults.writeSecondsPerChar) * 100) / 100; e.fitToNarration = false; })} title="Duration from the writing speed in Settings">
        Set duration from writing speed
      </Btn>
    </Section>
  );
}

function splitWords(text: string, color: string): Segment[] {
  const parts = text.match(/\S+\s*/g) ?? [text];
  const lead = text.match(/^\s*/)?.[0] ?? '';
  return parts.map((p, i) => ({ text: i === 0 ? lead + p : p, color }));
}

/* ------------------------------------------------------------------ text */

export function TextEditor({ ev, script }: EditorProps<TextEvent>) {
  const set = setterFor(ev);
  return (
    <Section title="Text">
      <Field label="Content" wide><Txt multiline rows={3} value={ev.content} onChange={(t) => t && set('content', t)} /></Field>
      <Field label="Font"><FontSelect value={ev.font} allowNull defaultLabel={`Default (${script.defaults.textFont})`} onChange={(v) => set('font', v)} /></Field>
      <Field label="Font size"><Num value={ev.fontSize} min={6} max={600} onChange={(v) => set('fontSize', v ?? 48)} /></Field>
      <Field label="Bold"><Check value={ev.bold} onChange={(v) => set('bold', v)} /></Field>
      <Field label="Align"><Sel value={ev.align} options={ALIGN} onChange={(v) => set('align', v)} /></Field>
      <Field label="Max width" hint="Wrap width in px (empty = no wrapping)"><Num value={ev.maxWidth} nullable min={1} onChange={(v) => set('maxWidth', v)} /></Field>
      <Field label="Animation"><Sel value={ev.animation} options={['fade', 'typewriter', 'handwriting', 'wipe', 'none']} onChange={(v) => set('animation', v)} /></Field>
    </Section>
  );
}

/* ------------------------------------------------------------------ equation */

export function EquationEditor({ ev, script }: EditorProps<EquationEvent>) {
  const set = setterFor(ev);
  const mut = mutFor(ev);
  const parts = ev.parts ?? null;
  const setParts = (p: { latex: string; color?: string | null }[]) =>
    mut('parts', (e) => {
      e.parts = p.length ? p : null;
      if (p.length) e.latex = p.map((x) => x.latex).join(' ');
    });
  const colorOf = (c: string | null | undefined) => resolveColor(c ?? ev.color, script.palette);
  return (
    <Section title="Equation (LaTeX)">
      {parts ? (
        <>
          <div className="muted small">Parts are written one after another, each in its own colour. Targets can point at a part (<code>{ev.id}#N</code>).</div>
          <ListEditor
            items={parts}
            onChange={setParts}
            make={() => ({ latex: '+ 1', color: null })}
            addLabel="Add part"
            render={(p, up, i) => (
              <div className="part-row">
                <div className="seg-row">
                  <span className="seg-idx">#{i}</span>
                  <Txt mono value={p.latex} onChange={(t) => up({ latex: t ?? '' })} />
                  <MiniColor value={p.color} allowNull palette={script.palette} onChange={(c) => up({ color: c })} />
                </div>
                <LatexPreview latex={p.latex} color={colorOf(p.color)} />
              </div>
            )}
          />
          <Btn small kind="ghost" onClick={() => mut('parts', (e) => { e.parts = null; })}>Use a single LaTeX string</Btn>
        </>
      ) : (
        <>
          <Field label="LaTeX" wide><Txt mono multiline rows={3} value={ev.latex} onChange={(t) => t != null && t.trim() && set('latex', t)} /></Field>
          <Btn small kind="ghost" icon="plus" onClick={() => setParts(splitLatex(ev.latex))} title="Split at = signs so each side can be coloured and written separately">Split into coloured parts</Btn>
        </>
      )}
      <div className="latex-box"><LatexPreview latex={ev.latex} color={colorOf(null)} /></div>
      <Field label="Font size"><Num value={ev.fontSize} min={6} max={600} onChange={(v) => set('fontSize', v ?? 64)} /></Field>
      <Field label="Align"><Sel value={ev.align} options={ALIGN} onChange={(v) => set('align', v)} /></Field>
      <Field label="Animation"><Sel value={ev.animation} options={['write', 'fade', 'none']} onChange={(v) => set('animation', v)} /></Field>
    </Section>
  );
}

function splitLatex(latex: string): { latex: string; color: string | null }[] {
  const out: string[] = [];
  let depth = 0, cur = '';
  for (let i = 0; i < latex.length; i++) {
    const ch = latex[i];
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    if (ch === '=' && depth === 0 && cur.trim()) {
      out.push(cur.trim());
      cur = '=';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.map((l) => ({ latex: l, color: null }));
}

/* ------------------------------------------------------------------ targeting / decorations */

export function EraseEditor({ ev, scene }: EditorProps<EraseEvent>) {
  const set = setterFor(ev);
  return (
    <Section title="Erase">
      <Field label="Targets" wide><TargetsEditor value={ev.targets} scene={scene} selfId={ev.id} onChange={(v) => set('targets', v)} /></Field>
      <Field label="Style"><Sel value={ev.style} options={['wipe', 'fade']} onChange={(v) => set('style', v)} /></Field>
    </Section>
  );
}

export function HighlightEditor({ ev, scene }: EditorProps<HighlightEvent>) {
  const set = setterFor(ev);
  const mut = mutFor(ev);
  return (
    <Section title="Highlight">
      <Field label="Target" wide><TargetPicker allowNull value={ev.target} scene={scene} selfId={ev.id} onChange={(v) => mut('target', (e) => { e.target = v; if (!v && !e.box) e.box = { x: e.position.x, y: e.position.y, width: 400, height: 100 }; })} /></Field>
      {!ev.target && (
        <>
          <Field label="Box x / y"><PointField value={ev.box ? { x: ev.box.x, y: ev.box.y } : ev.position} onChange={(p) => mut('box', (e) => { e.box = { width: 400, height: 100, ...(e.box ?? {}), x: p.x, y: p.y }; })} /></Field>
          <Field label="Box w / h">
            <span className="pair">
              <Num value={ev.box?.width ?? 400} min={1} onChange={(w) => mut('box', (e) => { e.box = { x: e.position.x, y: e.position.y, height: 100, ...(e.box ?? {}), width: w ?? 400 }; })} />
              <Num value={ev.box?.height ?? 100} min={1} onChange={(h) => mut('box', (e) => { e.box = { x: e.position.x, y: e.position.y, width: 400, ...(e.box ?? {}), height: h ?? 100 }; })} />
            </span>
          </Field>
        </>
      )}
      <Field label="Padding"><Num value={ev.padding} onChange={(v) => set('padding', v ?? 12)} /></Field>
      <Field label="Alpha" hint="Marker transparency"><Num value={ev.alpha} min={0} max={1} step={0.05} onChange={(v) => set('alpha', v ?? 0.3)} /></Field>
    </Section>
  );
}

export function UnderlineEditor({ ev, scene }: EditorProps<UnderlineEvent>) {
  const set = setterFor(ev);
  return (
    <Section title="Underline">
      <Field label="Target" wide><TargetPicker allowNull value={ev.target} scene={scene} selfId={ev.id} onChange={(v) => set('target', v)} /></Field>
      {!ev.target && <Field label="Width" hint="Used when there is no target"><Num value={ev.width} min={1} onChange={(v) => set('width', v ?? 300)} /></Field>}
      <Field label="Stroke width"><Num value={ev.strokeWidth} min={0.5} max={60} onChange={(v) => set('strokeWidth', v ?? 5)} /></Field>
      <Field label="Style"><Sel value={ev.style} options={['straight', 'wavy', 'double']} onChange={(v) => set('style', v)} /></Field>
    </Section>
  );
}

export function CircleEditor({ ev, scene }: EditorProps<CircleEvent>) {
  const set = setterFor(ev);
  return (
    <Section title="Circle / ellipse">
      <Field label="Target" wide><TargetPicker allowNull value={ev.target} scene={scene} selfId={ev.id} onChange={(v) => set('target', v)} /></Field>
      <Field label="Radius" hint="Circle around the position (no target)"><Num value={ev.radius} nullable min={1} onChange={(v) => set('radius', v)} /></Field>
      <Field label="rx / ry" hint="Ellipse radii (override radius)">
        <span className="pair">
          <Num value={ev.rx} nullable min={1} onChange={(v) => set('rx', v)} />
          <Num value={ev.ry} nullable min={1} onChange={(v) => set('ry', v)} />
        </span>
      </Field>
      <Field label="Padding" hint="Space around the target"><Num value={ev.padding} onChange={(v) => set('padding', v ?? 18)} /></Field>
      <Field label="Stroke width"><Num value={ev.strokeWidth} min={0.5} max={60} onChange={(v) => set('strokeWidth', v ?? 5)} /></Field>
    </Section>
  );
}

/* ------------------------------------------------------------------ strokes */

export function ArrowEditor({ ev, script }: EditorProps<ArrowEvent>) {
  const set = setterFor(ev);
  return (
    <Section title="Arrow">
      <Field label="From"><PointField value={ev.from} onChange={(p) => set('from', p)} /></Field>
      <Field label="To"><PointField value={ev.to} onChange={(p) => set('to', p)} /></Field>
      <Field label="Curve" hint="Bend in px (positive bends left)"><Num value={ev.curve} step={5} onChange={(v) => set('curve', v ?? 0)} /></Field>
      <Field label="Stroke width"><Num value={ev.strokeWidth} min={0.5} max={60} onChange={(v) => set('strokeWidth', v ?? 5)} /></Field>
      <Field label="Head size"><Num value={ev.headSize} min={0} max={200} onChange={(v) => set('headSize', v ?? 22)} /></Field>
      <Field label="Double head"><Check value={ev.doubleHead} onChange={(v) => set('doubleHead', v)} /></Field>
      <Field label="Dashed"><Check value={ev.dashed} onChange={(v) => set('dashed', v)} /></Field>
      <Field label="Label"><Txt nullable value={ev.label} placeholder="e.g. F = 10 N" onChange={(v) => set('label', v)} /></Field>
      <Field label="Label colour" wide><ColorField allowNull value={ev.labelColor} palette={script.palette} nullLabel="same as arrow" onChange={(v) => set('labelColor', v)} /></Field>
    </Section>
  );
}

export function LineEditor({ ev }: EditorProps<LineEvent>) {
  const set = setterFor(ev);
  return (
    <Section title="Line">
      <Field label="From"><PointField value={ev.from} onChange={(p) => set('from', p)} /></Field>
      <Field label="To"><PointField value={ev.to} onChange={(p) => set('to', p)} /></Field>
      <Field label="Stroke width"><Num value={ev.strokeWidth} min={0.5} max={60} onChange={(v) => set('strokeWidth', v ?? 4)} /></Field>
      <Field label="Dashed"><Check value={ev.dashed} onChange={(v) => set('dashed', v)} /></Field>
    </Section>
  );
}

export function RectangleEditor({ ev, script }: EditorProps<RectangleEvent>) {
  const set = setterFor(ev);
  return (
    <Section title="Rectangle">
      <Field label="Width / height">
        <span className="pair">
          <Num value={ev.size.width} min={1} onChange={(w) => set('size', { ...ev.size, width: w ?? 300 })} />
          <Num value={ev.size.height} min={1} onChange={(h) => set('size', { ...ev.size, height: h ?? 160 })} />
        </span>
      </Field>
      <Field label="Stroke width"><Num value={ev.strokeWidth} min={0} max={60} onChange={(v) => set('strokeWidth', v ?? 4)} /></Field>
      <Field label="Corner radius"><Num value={ev.cornerRadius} min={0} onChange={(v) => set('cornerRadius', v ?? 8)} /></Field>
      <Field label="Fill" wide><ColorField allowNull nullLabel="no fill" value={ev.fill} palette={script.palette} onChange={(v) => set('fill', v)} /></Field>
    </Section>
  );
}

export function FreehandEditor({ ev }: EditorProps<FreehandEvent>) {
  const set = setterFor(ev);
  const mut = mutFor(ev);
  return (
    <Section title="Freehand stroke">
      <Field label="Points"><span className="muted">{ev.points.length} points</span></Field>
      <Field label="Stroke width"><Num value={ev.strokeWidth} min={0.5} max={60} onChange={(v) => set('strokeWidth', v ?? 5)} /></Field>
      <Field label="Closed"><Check value={ev.closed} onChange={(v) => set('closed', v)} /></Field>
      <Btn small kind="ghost" disabled={ev.points.length < 6} onClick={() => mut('points', (e) => {
        e.points = e.points.filter((_, i) => i % 2 === 0 || i === e.points.length - 1);
      })} title="Remove every second point (smoother, lighter)">Simplify</Btn>
      <Btn small kind="ghost" onClick={() => mut('points', (e) => { e.points = [...e.points].reverse(); })}>Reverse direction</Btn>
    </Section>
  );
}

/* ------------------------------------------------------------------ image */

export function ImageEditor({ ev }: EditorProps<ImageEvent>) {
  const set = setterFor(ev);
  const project = useStore((s) => s.project)!;
  const [assets, setAssets] = useState<AssetInfo[]>([]);
  useEffect(() => {
    api.assets(project.id).then((a) => setAssets(a.filter((x) => x.kind === 'image')), () => undefined);
  }, [project.id]);
  const url = fileUrl(project.id, ev.src);
  const upload = async () => {
    const f = await pickFile('image/*');
    if (!f) return;
    try {
      const r = await api.uploadAsset(project.id, f);
      set('src', r.path);
      setAssets((a) => [...a, { path: r.path, url: r.url, kind: 'image', size: f.size }]);
    } catch (e) {
      toastError(e, 'Upload failed');
    }
  };
  const naturalSize = async () => {
    const s = await imageSize(url);
    if (s) {
      const k = Math.min(1, 900 / s.width, 700 / s.height);
      set('size', { width: Math.round(s.width * k), height: Math.round(s.height * k) });
    }
  };
  return (
    <Section title="Image">
      <div className="img-preview"><img src={url} alt="" /></div>
      <Field label="Source" wide><Txt mono value={ev.src} onChange={(v) => v && set('src', v)} /></Field>
      <Field label="From assets">
        <select value="" onChange={(e) => e.target.value && set('src', e.target.value)}>
          <option value="">Pick a project image…</option>
          {assets.map((a) => <option key={a.path} value={a.path}>{a.path}</option>)}
        </select>
      </Field>
      <Btn small kind="ghost" icon="upload" onClick={upload}>Upload image…</Btn>
      <Field label="Size (w / h)">
        <span className="pair">
          <Num value={ev.size?.width} nullable min={1} onChange={(w) => set('size', w == null ? null : { width: w, height: ev.size?.height ?? w })} />
          <Num value={ev.size?.height} nullable min={1} onChange={(h) => set('size', h == null ? null : { width: ev.size?.width ?? h, height: h })} />
        </span>
      </Field>
      <Btn small kind="ghost" onClick={naturalSize}>Fit natural aspect</Btn>
      <Field label="Fit"><Sel value={ev.fit} options={['contain', 'cover', 'fill']} onChange={(v) => set('fit', v)} /></Field>
      <Field label="Animation"><Sel value={ev.animation} options={['fade', 'wipe', 'none']} onChange={(v) => set('animation', v)} /></Field>
      <Field label="Credit"><Txt nullable value={ev.credit} placeholder="Attribution" onChange={(v) => set('credit', v)} /></Field>
      <Field label="Source URL"><Txt nullable mono value={ev.sourceUrl} onChange={(v) => set('sourceUrl', v)} /></Field>
    </Section>
  );
}

/* ------------------------------------------------------------------ effects */

export function TransitionEditor({ ev }: EditorProps<TransitionEvent>) {
  const set = setterFor(ev);
  return (
    <Section title="Clear board">
      <div className="muted small">Removes everything written earlier in this scene.</div>
      <Field label="Style"><Sel value={ev.style} options={['clear', 'fade']} onChange={(v) => set('style', v)} /></Field>
    </Section>
  );
}

export function MoveEditor({ ev, scene }: EditorProps<MoveEvent>) {
  const set = setterFor(ev);
  return (
    <Section title="Move">
      <Field label="Targets" wide><TargetsEditor value={ev.targets} scene={scene} selfId={ev.id} onChange={(v) => set('targets', v)} /></Field>
      <Field label="Move to" hint="New position of the first target"><Check value={!!ev.to} onChange={(on) => set('to', on ? { x: 960, y: 540 } : null)} /></Field>
      {ev.to && <Field label="To"><PointField value={ev.to} onChange={(p) => set('to', p)} /></Field>}
      <Field label="Move by" hint="Relative offset"><Check value={!!ev.by} onChange={(on) => set('by', on ? { x: 200, y: 0 } : null)} /></Field>
      {ev.by && <Field label="By"><PointField value={ev.by} onChange={(p) => set('by', p)} /></Field>}
      <Field label="Easing"><Sel value={ev.easing} options={['linear', 'ease', 'spring']} onChange={(v) => set('easing', v)} /></Field>
    </Section>
  );
}

export function ScaleEditor({ ev, scene }: EditorProps<ScaleEvent>) {
  const set = setterFor(ev);
  return (
    <Section title="Scale">
      <Field label="Targets" wide><TargetsEditor value={ev.targets} scene={scene} selfId={ev.id} onChange={(v) => set('targets', v)} /></Field>
      <Field label="Scale to"><Num value={ev.to} min={0.01} max={20} step={0.05} onChange={(v) => set('to', v ?? 1.2)} /></Field>
    </Section>
  );
}

export function FadeEditor({ ev, scene }: EditorProps<FadeEvent>) {
  const set = setterFor(ev);
  return (
    <Section title="Fade">
      <Field label="Targets" wide><TargetsEditor value={ev.targets} scene={scene} selfId={ev.id} onChange={(v) => set('targets', v)} /></Field>
      <Field label="Opacity to"><Num value={ev.to} min={0} max={1} step={0.05} onChange={(v) => set('to', v ?? 0.3)} /></Field>
    </Section>
  );
}

export function GroupEditor({ ev }: EditorProps<GroupEvent>) {
  const ungroup = () => {
    applyEdit((d) => {
      for (const sc of d.scenes) {
        const i = sc.events.findIndex((x) => x.id === ev.id);
        if (i < 0) continue;
        const g = sc.events[i];
        if (g.type !== 'group') return;
        const kids = g.children.map((c) => ({
          ...c,
          start: Math.round((g.start + c.start) * 1000) / 1000,
          sync: 'manual' as const,
          position: { x: c.position.x + g.position.x, y: c.position.y + g.position.y },
          edited: true,
        }));
        sc.events.splice(i, 1, ...kids);
      }
    });
    select(ev.children.map((c) => c.id));
  };
  return (
    <Section title={`Group (${ev.children.length} children)`}>
      <div className="muted small">Children are positioned relative to the group and timed relative to its start.</div>
      <ul className="child-list">
        {ev.children.map((c) => (
          <li key={c.id}><button className="link" onClick={() => select([c.id])}>{c.id}</button> <span className="muted">{c.type} · {eventTitle(c).slice(0, 30)}</span></li>
        ))}
      </ul>
      <Btn small kind="ghost" onClick={ungroup}>Ungroup</Btn>
    </Section>
  );
}
