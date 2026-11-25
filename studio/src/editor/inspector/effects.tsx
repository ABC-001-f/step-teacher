// Effects inspector: ordered effect stack per element, searchable preset picker, per-effect editor,
// multi-selection apply, copy/paste, one-click combos, preview.
import { useMemo, useState } from 'react';
import type { Direction, Easing, Effect, EffectType, Trigger } from '../../shared/effects';
import { EFFECT_PRESETS, PRIORITY_EFFECTS } from '../../shared/effects';
import type { LessonEvent, Scene, Script } from '../../shared/types';
import { sceneOffsets } from '../../shared/timing';
import { Btn, Check, Field, MiniColor, Num, PointField, Section, Sel, Slider } from '../fields';
import { Icon } from '../icons';
import { editEvents, getState, player, setState, toast, useStore } from '../store';
import { locateEvent } from '../util';
import {
  ALL_EFFECTS, COMBOS, EFFECT_DESCRIPTIONS, PHASES, PHASE_COLORS, copyEffects, effectLabel, effectPhase, effectStart,
  effectTrigger, getEffectsClipboard, makeEffect, usesColor, usesDirection, usesTarget,
} from '../effectsUtil';
import { ListEditor, TargetPicker } from './common';

const EASINGS: Easing[] = ['linear', 'ease', 'easeIn', 'easeOut', 'easeInOut', 'back', 'bounce', 'elastic', 'spring'];
const DIRECTIONS: Direction[] = ['left', 'right', 'up', 'down', 'in', 'out', 'clockwise', 'counterclockwise'];
const TRIGGERS: [Trigger, string][] = [
  ['start', 'When the element starts'], ['afterDraw', 'After it is drawn'], ['narration', 'With its narration'],
  ['time', 'At a scene time…'], ['exit', 'When it leaves (exit)'],
];

export function PhaseBadge({ type, phase }: { type: EffectType; phase?: Effect['phase'] }) {
  const p = effectPhase({ type, phase });
  return <span className="phase-badge" style={{ ['--ph' as string]: PHASE_COLORS[p] }}>{p}</span>;
}

/** Effects section for one or more selected events. */
export function EffectsSection({ ids, script }: { ids: string[]; script: Script }) {
  const evs = ids.map((id) => locateEvent(script, id)).filter((l): l is NonNullable<typeof l> => !!l);
  const [picker, setPicker] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  if (!evs.length) return null;
  const single = evs.length === 1 ? evs[0] : null;
  const stack = single?.ev.effects ?? [];

  const editFx = (fn: (fx: Effect[], ev: LessonEvent, scene: Scene) => Effect[] | void, key?: string) =>
    editEvents(evs.map((l) => l.ev.id), (ev, scene) => {
      const cur = ev.effects ?? [];
      const next = fn(cur, ev, scene);
      ev.effects = next ?? cur;
    }, key ? { coalesce: key } : {});

  const add = (type: EffectType) => {
    editFx((fx) => [...fx, makeEffect(type)]);
    setPicker(false);
    if (single) setOpen(stack.length);
    toast(`${effectLabel(type)} added${evs.length > 1 ? ` to ${evs.length} elements` : ''}`, 'success', 1500);
  };

  const applyCombo = (c: (typeof COMBOS)[number]) => {
    editEvents(evs.map((l) => l.ev.id), (ev, scene) => {
      const r = c.make(ev, scene);
      ev.effects = [...(ev.effects ?? []), ...r.effects];
      if (r.exitAt != null) ev.exitAt = r.exitAt;
    });
    toast(`${c.label} applied`, 'success', 1500);
  };

  const paste = () => {
    const clip = getEffectsClipboard();
    if (!clip.length) return toast('No copied effects - use "Copy effects" on another element first', 'info');
    editFx((fx) => [...fx, ...clip.map((f) => ({ ...structuredClone(f), id: makeEffect(f.type).id }))]);
    toast(`Pasted ${clip.length} effect${clip.length > 1 ? 's' : ''}`, 'success', 1500);
  };

  return (
    <Section title={`Effects${single ? ` (${stack.length})` : ` · ${evs.length} selected`}`}>
      {single && stack.length === 0 && <div className="muted small">No effects: the element uses its default animation.</div>}
      {single && stack.map((fx, i) => (
        <EffectRow
          key={fx.id ?? i}
          fx={fx}
          index={i}
          count={stack.length}
          ev={single.ev}
          scene={single.scene}
          script={script}
          open={open === i}
          onToggleOpen={() => setOpen(open === i ? null : i)}
        />
      ))}
      {!single && (
        <ul className="child-list">
          {evs.map((l) => <li key={l.ev.id}>{l.ev.id} <span className="muted">· {(l.ev.effects ?? []).length} effects</span></li>)}
        </ul>
      )}
      <div className="btn-row">
        <Btn small kind="primary" icon="plus" onClick={() => setPicker(!picker)}>{evs.length > 1 ? 'Add to all selected' : 'Add effect'}</Btn>
        {single && <Btn small kind="ghost" icon="copy" disabled={!stack.length} onClick={() => { copyEffects(stack); toast(`Copied ${stack.length} effect(s)`, 'info', 1500); }}>Copy effects</Btn>}
        <Btn small kind="ghost" icon="clip" onClick={paste}>Paste effects</Btn>
        {evs.some((l) => (l.ev.effects ?? []).length) && (
          <Btn small kind="ghost" icon="trash" onClick={() => editFx(() => [])}>Clear</Btn>
        )}
      </div>
      {picker && <EffectPicker onPick={add} onClose={() => setPicker(false)} />}
      <div className="subhead">One-click combos</div>
      <div className="chips">
        {COMBOS.map((c) => <button key={c.key} className="chip action" onClick={() => applyCombo(c)}>{c.label}</button>)}
      </div>
    </Section>
  );
}

function EffectPicker({ onPick, onClose }: { onPick: (t: EffectType) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const match = (t: EffectType) => {
    const s = q.trim().toLowerCase();
    return !s || t.toLowerCase().includes(s) || effectLabel(t).toLowerCase().includes(s) || EFFECT_DESCRIPTIONS[t].toLowerCase().includes(s) || EFFECT_PRESETS[t].includes(s);
  };
  const groups = useMemo(() => {
    const out: [string, EffectType[]][] = [];
    const rec = PRIORITY_EFFECTS.filter(match);
    if (rec.length) out.push(['Recommended', rec]);
    for (const p of PHASES) {
      const list = ALL_EFFECTS.filter((t) => EFFECT_PRESETS[t] === p && match(t));
      if (list.length) out.push([p, list]);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  return (
    <div className="fx-picker">
      <div className="fx-picker-head">
        <input autoFocus type="search" placeholder="Search effects… (e.g. glow, slide, exit)" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onClose()} />
        <button className="icon-btn" onClick={onClose} title="Close"><Icon name="x" size={12} /></button>
      </div>
      <div className="fx-picker-list">
        {groups.map(([g, list]) => (
          <div key={g}>
            <div className="fx-group" style={g !== 'Recommended' ? { color: PHASE_COLORS[g as keyof typeof PHASE_COLORS] } : undefined}>{g}</div>
            {list.map((t) => (
              <button key={g + t} className="fx-option" onClick={() => onPick(t)}>
                <span className="fx-dot" style={{ background: PHASE_COLORS[EFFECT_PRESETS[t]] }} />
                <span className="fx-name">{effectLabel(t)}</span>
                <span className="fx-desc">{EFFECT_DESCRIPTIONS[t]}</span>
              </button>
            ))}
          </div>
        ))}
        {!groups.length && <div className="muted small" style={{ padding: 8 }}>No effect matches "{q}".</div>}
      </div>
    </div>
  );
}

function EffectRow({ fx, index, count, ev, scene, script, open, onToggleOpen }: {
  fx: Effect; index: number; count: number; ev: LessonEvent; scene: Scene; script: Script; open: boolean; onToggleOpen: () => void;
}) {
  const capture = useStore((s) => s.pathCapture);
  const key = `${ev.id}.fx.${fx.id ?? index}`;
  const mutStack = (fn: (fx: Effect[]) => Effect[]) => editEvents([ev.id], (e) => { e.effects = fn(e.effects ?? []); });
  const set = <K extends keyof Effect>(k: K, v: Effect[K]) =>
    editEvents([ev.id], (e) => {
      const list = e.effects ?? [];
      if (list[index]) list[index] = { ...list[index], [k]: v };
      e.effects = list;
    }, { coalesce: `${key}.${String(k)}` });
  const move = (d: number) => mutStack((l) => {
    const n = l.slice();
    const j = index + d;
    if (j < 0 || j >= n.length) return n;
    [n[index], n[j]] = [n[j], n[index]];
    return n;
  });
  const trig = effectTrigger(fx);
  const startAbs = (sceneOffsets(script)[scene.id] ?? 0) + effectStart(fx, ev, scene);
  const preview = () => player.playRange(Math.max(0, startAbs - 0.3), startAbs + 2);
  const capturing = capture?.eventId === ev.id && capture.index === index;

  return (
    <div className={`fx-row${fx.enabled === false ? ' disabled' : ''}${open ? ' open' : ''}`}>
      <div className="fx-row-head">
        <button className="icon-btn" onClick={onToggleOpen} title={open ? 'Collapse' : 'Edit'}>
          <Icon name={open ? 'down' : 'back'} size={11} style={open ? undefined : { transform: 'rotate(180deg)' }} />
        </button>
        <PhaseBadge type={fx.type} phase={fx.phase} />
        <span className="fx-label" onClick={onToggleOpen} title={EFFECT_DESCRIPTIONS[fx.type]}>{effectLabel(fx.type)}</span>
        <span className="muted small">{startAbs.toFixed(1)}s</span>
        <input type="checkbox" checked={fx.enabled !== false} title="Enabled" onChange={(e) => set('enabled', e.target.checked)} />
        <button className="icon-btn" title="Preview effect" onClick={preview}><Icon name="play" size={11} /></button>
        <button className="icon-btn" title="Move up" disabled={index === 0} onClick={() => move(-1)}><Icon name="up" size={11} /></button>
        <button className="icon-btn" title="Move down" disabled={index === count - 1} onClick={() => move(1)}><Icon name="down" size={11} /></button>
        <button className="icon-btn danger" title="Delete effect" onClick={() => mutStack((l) => l.filter((_, j) => j !== index))}><Icon name="x" size={11} /></button>
      </div>
      {open && (
        <div className="fx-body">
          <div className="muted small">{EFFECT_DESCRIPTIONS[fx.type]}</div>
          <Field label="Effect">
            <Sel value={fx.type} options={ALL_EFFECTS.map((t) => [t, `${effectLabel(t)} (${EFFECT_PRESETS[t]})`] as [EffectType, string])} onChange={(v) => set('type', v)} />
          </Field>
          <Field label="Trigger"><Sel value={trig} options={TRIGGERS} onChange={(v) => set('trigger', v)} /></Field>
          {trig === 'time' && <Field label="At (s)" hint="Scene time"><Num value={fx.at ?? 0} min={0} step={0.1} onChange={(v) => set('at', v ?? 0)} /></Field>}
          {trig === 'exit' && ev.exitAt == null && <div className="muted small">Exit time: {effectStart({ ...fx, delay: 0 }, ev, scene).toFixed(2)}s + duration (set "Exit at" in Timing to control it).</div>}
          <Field label="Delay (s)"><Num value={fx.delay} min={0} step={0.1} onChange={(v) => set('delay', v ?? 0)} /></Field>
          <Field label="Duration (s)"><Num value={fx.duration} min={0.05} max={60} step={0.1} onChange={(v) => set('duration', v ?? 0.6)} /></Field>
          <Field label="Easing"><Sel value={fx.easing} options={EASINGS} onChange={(v) => set('easing', v)} /></Field>
          <Field label="Intensity"><Slider value={fx.intensity} min={0} max={3} step={0.05} onChange={(v) => set('intensity', v)} /></Field>
          {usesDirection(fx.type) && (
            <Field label="Direction"><Sel value={fx.direction ?? null} options={[...DIRECTIONS]} onChange={(v) => set('direction', v)} /></Field>
          )}
          <Field label="Distance (px)"><Num value={fx.distance} nullable min={0} step={10} onChange={(v) => set('distance', v)} /></Field>
          <Field label="Repeat">
            <span className="pair">
              <Check label="until exit" value={fx.repeat === -1} onChange={(on) => set('repeat', on ? -1 : 0)} />
              {fx.repeat !== -1 && <Num value={fx.repeat} min={0} max={100} onChange={(v) => set('repeat', Math.round(v ?? 0))} />}
            </span>
          </Field>
          <Field label="Repeat gap (s)"><Num value={fx.repeatDelay} min={0} step={0.1} onChange={(v) => set('repeatDelay', v ?? 0)} /></Field>
          <Field label="From / to" hint="Start and end values (scale, opacity, angle… depending on the effect); empty = preset default">
            <span className="pair">
              <Num value={fx.fromValue} nullable step={0.1} onChange={(v) => set('fromValue', v)} />
              <Num value={fx.toValue} nullable step={0.1} onChange={(v) => set('toValue', v)} />
            </span>
          </Field>
          {usesColor(fx.type) && (
            <Field label="Colour"><MiniColor allowNull value={fx.color} palette={script.palette} onChange={(v) => set('color', v)} /></Field>
          )}
          {fx.type === 'move' && (
            <Field label="Move to"><PointField value={fx.to ?? ev.position} onChange={(p) => set('to', p)} /></Field>
          )}
          {usesTarget(fx.type) && (
            <Field label="Target" wide><TargetPicker allowNull value={fx.target} scene={scene} selfId={ev.id} onChange={(v) => set('target', v)} /></Field>
          )}
          {fx.type === 'followPath' && (
            <div className="fx-path">
              <div className="btn-row">
                <Btn small kind={capturing ? 'accent' : 'primary'} icon="pen" onClick={() => setState({ pathCapture: capturing ? null : { eventId: ev.id, index }, tool: 'pen' })}>
                  {capturing ? 'Drawing… (click to cancel)' : 'Draw path on canvas'}
                </Btn>
                <span className="muted small">{fx.path?.length ?? 0} points</span>
              </div>
              <ListEditor<{ x: number; y: number }>
                items={fx.path ?? []}
                onChange={(pts) => set('path', pts.length ? pts : null)}
                make={() => {
                  const last = fx.path?.[fx.path.length - 1] ?? ev.position;
                  return { x: last.x + 100, y: last.y };
                }}
                addLabel="Add point"
                render={(p, up) => <PointField value={p} onChange={(v) => up(v)} />}
              />
            </div>
          )}
          <Btn small icon="play" onClick={preview}>Preview effect</Btn>
        </div>
      )}
    </div>
  );
}

/** Used by the canvas: store a drawn path into the captured effect. */
export function finishPathCapture(points: { x: number; y: number }[]): boolean {
  const cap = getState().pathCapture;
  if (!cap) return false;
  setState({ pathCapture: null, tool: 'select' });
  if (points.length < 2) return true;
  // thin out dense pen input
  const out: { x: number; y: number }[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= 12) out.push({ x: Math.round(p.x), y: Math.round(p.y) });
  }
  const end = points[points.length - 1];
  if (out.length < 2) out.push({ x: Math.round(end.x), y: Math.round(end.y) });
  editEvents([cap.eventId], (e) => {
    const list = e.effects ?? [];
    if (list[cap.index]) list[cap.index] = { ...list[cap.index], path: out };
    e.effects = list;
  });
  toast(`Path with ${out.length} points saved`, 'success', 1500);
  return true;
}
