// Shared inspector helpers: typed setters, list editor, target pickers.
import type { ReactNode } from 'react';
import type { LessonEvent, Scene, Script } from '../../shared/types';
import { iterEvents } from '../../shared/types';
import { editEvent } from '../store';
import { Icon } from '../icons';
import { eventTitle, refId } from '../util';

/** Typed field setter for an event (coalesces rapid edits of the same field into one undo step). */
export function setterFor<T extends LessonEvent>(ev: T) {
  return <K extends keyof T>(k: K, v: T[K]) =>
    editEvent<T>(ev.id, (e) => {
      e[k] = v;
    }, { coalesce: `${ev.id}.${String(k)}` });
}

/** Free-form mutation of an event with an undo-coalescing key. */
export function mutFor<T extends LessonEvent>(ev: T) {
  return (key: string, fn: (e: T) => void) => editEvent<T>(ev.id, fn, { coalesce: `${ev.id}.${key}` });
}

export interface EditorProps<T extends LessonEvent> { ev: T; script: Script; scene: Scene }

export function ListEditor<T>({
  items, onChange, render, make, addLabel = 'Add', empty,
}: {
  items: T[]; onChange: (items: T[]) => void; render: (item: T, update: (patch: Partial<T>) => void, index: number) => ReactNode;
  make: () => T; addLabel?: string; empty?: string;
}) {
  return (
    <div className="list-editor">
      {items.length === 0 && empty && <div className="muted small">{empty}</div>}
      {items.map((it, i) => (
        <div className="list-row" key={i}>
          <div className="list-row-body">
            {render(it, (patch) => onChange(items.map((x, j) => (j === i ? { ...x, ...patch } : x))), i)}
          </div>
          <div className="list-row-tools">
            <button className="icon-btn" title="Move up" disabled={i === 0} onClick={() => {
              const next = items.slice();
              [next[i - 1], next[i]] = [next[i], next[i - 1]];
              onChange(next);
            }}><Icon name="up" size={12} /></button>
            <button className="icon-btn" title="Move down" disabled={i === items.length - 1} onClick={() => {
              const next = items.slice();
              [next[i + 1], next[i]] = [next[i], next[i + 1]];
              onChange(next);
            }}><Icon name="down" size={12} /></button>
            <button className="icon-btn danger" title="Remove" onClick={() => onChange(items.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button>
          </div>
        </div>
      ))}
      <button className="btn small ghost add-row" onClick={() => onChange([...items, make()])}><Icon name="plus" size={12} /> {addLabel}</button>
    </div>
  );
}

/** Events of a scene that can be referenced (all but `selfId`). */
export function refCandidates(scene: Scene, selfId: string): LessonEvent[] {
  return iterEvents(scene.events).filter((e) => e.id !== selfId);
}

function segmentCount(ev: LessonEvent | undefined): number {
  if (!ev) return 0;
  if (ev.type === 'write') return ev.segments?.length ?? 0;
  if (ev.type === 'equation') return ev.parts?.length ?? 0;
  return 0;
}

/** Picker for a target reference "event_id" or "event_id#N". */
export function TargetPicker({ value, onChange, scene, selfId, allowNull }: { value: string | null | undefined; onChange: (v: string | null) => void; scene: Scene; selfId: string; allowNull?: boolean }) {
  const cands = refCandidates(scene, selfId);
  const id = value ? refId(value) : '';
  const seg = value && value.includes('#') ? value.slice(value.indexOf('#') + 1) : '';
  const target = cands.find((c) => c.id === id);
  const n = segmentCount(target);
  return (
    <span className="target-picker">
      <select value={id} onChange={(e) => onChange(e.target.value ? e.target.value : allowNull ? null : value ?? null)}>
        {allowNull && <option value="">— none (use position) —</option>}
        {!allowNull && !id && <option value="">— choose —</option>}
        {id && !target && <option value={id}>{id} (missing)</option>}
        {cands.map((c) => <option key={c.id} value={c.id}>{c.id} · {eventTitle(c).slice(0, 28)}</option>)}
      </select>
      {id && n > 0 && (
        <select value={seg} onChange={(e) => onChange(e.target.value === '' ? id : `${id}#${e.target.value}`)} title="Segment / part">
          <option value="">whole</option>
          {Array.from({ length: n }, (_, i) => <option key={i} value={i}>{target?.type === 'equation' ? 'part' : 'seg'} {i}</option>)}
        </select>
      )}
    </span>
  );
}

export function TargetsEditor({ value, onChange, scene, selfId }: { value: string[]; onChange: (v: string[]) => void; scene: Scene; selfId: string }) {
  return (
    <div className="targets">
      {value.map((t, i) => (
        <div key={i} className="target-row">
          <TargetPicker value={t} scene={scene} selfId={selfId} onChange={(v) => v && onChange(value.map((x, j) => (j === i ? v : x)))} />
          <button className="icon-btn danger" disabled={value.length <= 1} title={value.length <= 1 ? 'At least one target is required' : 'Remove'} onClick={() => onChange(value.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button>
        </div>
      ))}
      <select value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
        <option value="">+ add target…</option>
        {refCandidates(scene, selfId).filter((c) => !value.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.id} · {eventTitle(c).slice(0, 28)}</option>)}
      </select>
    </div>
  );
}

export function DependsEditor({ value, onChange, scene, selfId }: { value: string[]; onChange: (v: string[]) => void; scene: Scene; selfId: string }) {
  return (
    <div className="chips">
      {value.map((d) => (
        <span key={d} className="chip">{d}<button onClick={() => onChange(value.filter((x) => x !== d))} title="Remove"><Icon name="x" size={10} /></button></span>
      ))}
      <select value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
        <option value="">+ depends on…</option>
        {scene.events.filter((c) => c.id !== selfId && !value.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.id} · {eventTitle(c).slice(0, 28)}</option>)}
      </select>
    </div>
  );
}
