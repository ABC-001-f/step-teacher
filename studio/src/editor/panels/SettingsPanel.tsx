// Settings: board canvas, colour palette, defaults (fonts, sizes, writing speed, voice),
// saving/loading personal defaults (/api/settings), version history restore.
import { useState } from 'react';
import type { Defaults, Script } from '../../shared/types';
import { DEFAULT_PALETTE, iterEvents } from '../../shared/types';
import { api, type HistoryEntry } from '../api';
import { useResource } from '../data';
import { Btn, ColorField, Field, FontSelect, Num, Section, Sel, Txt } from '../fields';
import { Icon } from '../icons';
import { applyEdit, flushSave, setServerScript, toast, toastError, useStore } from '../store';
import { fmtDate, r3, toMillis } from '../util';
import { useVoices } from '../inspector/narration';

export function SettingsPanel() {
  const script = useStore((s) => s.script) as Script;
  const setDef = <K extends keyof Defaults>(k: K, v: Defaults[K]) => applyEdit((d) => { d.defaults[k] = v; }, { coalesce: `defaults.${String(k)}` });
  const setCanvas = (patch: Partial<Script['canvas']>) => applyEdit((d) => { Object.assign(d.canvas, patch); }, { coalesce: `canvas.${Object.keys(patch).join()}` });
  const [engines] = useResource('engines', api.ttsEngines);
  const [voices] = useVoices(script.defaults.engine);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      toastError(e, label);
    } finally {
      setBusy(null);
    }
  };

  const saveMine = () => run('Save defaults', async () => {
    await api.saveSettings({ palette: script.palette, defaults: { ...script.defaults } });
    toast('Saved as your defaults for new lessons', 'success');
  });
  const loadMine = () => run('Load defaults', async () => {
    const s = await api.settings();
    applyEdit((d) => {
      if (s.palette) d.palette = { ...d.palette, ...s.palette };
      if (s.defaults) d.defaults = { ...d.defaults, ...(s.defaults as Partial<Defaults>) };
    });
    toast('Your saved defaults were applied to this lesson', 'success');
  });

  const applySpeed = () => {
    applyEdit((d) => {
      for (const sc of d.scenes) for (const ev of iterEvents(sc.events)) {
        if (ev.type === 'write' && !ev.fitToNarration) {
          ev.duration = r3(Math.max(0.6, ev.content.replace(/\s/g, '').length * d.defaults.writeSecondsPerChar));
        }
      }
    });
    toast('Handwriting durations updated from the writing speed', 'success');
  };

  return (
    <div className="panel">
      <Section title="Board">
        <Field label="Size">
          <Sel
            value={`${script.canvas.width}x${script.canvas.height}`}
            options={[
              ['1920x1080', '1920 × 1080 (16:9)'], ['1280x720', '1280 × 720 (16:9)'], ['1080x1920', '1080 × 1920 (9:16 Shorts)'], ['1080x1080', '1080 × 1080 (1:1)'],
              ...(['1920x1080', '1280x720', '1080x1920', '1080x1080'].includes(`${script.canvas.width}x${script.canvas.height}`) ? [] : [[`${script.canvas.width}x${script.canvas.height}`, `${script.canvas.width} × ${script.canvas.height}`] as [string, string]]),
            ]}
            onChange={(v) => {
              const [w, h] = v.split('x').map(Number);
              setCanvas({ width: w, height: h });
            }}
          />
        </Field>
        <Field label="Frame rate"><Sel value={script.canvas.fps} options={[[24, '24 fps'], [25, '25 fps'], [30, '30 fps'], [60, '60 fps']]} onChange={(v) => setCanvas({ fps: v })} /></Field>
        <Field label="Board colour" wide><ColorField value={script.canvas.background} palette={script.palette} onChange={(v) => v && setCanvas({ background: v })} /></Field>
        <div className="muted small">Object coordinates are in board pixels; changing the size does not move objects.</div>
      </Section>

      <PaletteEditor script={script} />

      <Section title="Defaults for this lesson">
        <Field label="Handwriting font"><FontSelect value={script.defaults.font} onChange={(v) => v && setDef('font', v)} /></Field>
        <Field label="Text font"><FontSelect value={script.defaults.textFont} onChange={(v) => v && setDef('textFont', v)} /></Field>
        <Field label="Handwriting size"><Num value={script.defaults.fontSize} min={6} max={600} onChange={(v) => setDef('fontSize', v ?? 72)} /></Field>
        <Field label="Equation size"><Num value={script.defaults.equationFontSize} min={6} max={600} onChange={(v) => setDef('equationFontSize', v ?? 64)} /></Field>
        <Field label="Writing speed" hint="Seconds per character of handwriting"><Num value={script.defaults.writeSecondsPerChar} min={0.01} max={2} step={0.01} onChange={(v) => setDef('writeSecondsPerChar', v ?? 0.09)} /></Field>
        <Btn small kind="ghost" onClick={applySpeed}>Apply writing speed to all handwriting</Btn>
        <Field label="Voice engine"><Sel value={script.defaults.engine} options={(engines ?? [{ id: script.defaults.engine, name: script.defaults.engine }]).map((e) => [e.id, e.name] as [string, string])} onChange={(v) => setDef('engine', v)} /></Field>
        <Field label="Voice">
          <Sel value={script.defaults.voice} options={[...(voices ?? []).map((v) => [v.id, `${v.name} · ${v.locale}`] as [string, string]), ...(!(voices ?? []).some((v) => v.id === script.defaults.voice) ? [[script.defaults.voice, script.defaults.voice] as [string, string]] : [])]} onChange={(v) => setDef('voice', v)} />
        </Field>
        <Field label="Speech rate (%)"><Num value={script.defaults.rate} min={-50} max={100} onChange={(v) => setDef('rate', Math.round(v ?? 0))} /></Field>
        <div className="btn-row">
          <Btn small kind="primary" icon="save" busy={busy === 'Save defaults'} onClick={saveMine}>Save as my defaults</Btn>
          <Btn small kind="ghost" icon="download" busy={busy === 'Load defaults'} onClick={loadMine}>Load my defaults</Btn>
        </div>
        <div className="muted small">"My defaults" (palette, fonts, sizes, voice) are stored on this computer and used for new lessons.</div>
      </Section>

      <HistorySection />
    </div>
  );
}

function PaletteEditor({ script }: { script: Script }) {
  const [newName, setNewName] = useState('');
  const setColor = (name: string, hex: string) => applyEdit((d) => { d.palette[name] = hex; }, { coalesce: `palette.${name}` });
  const remove = (name: string) => applyEdit((d) => { delete d.palette[name]; });
  const add = () => {
    const n = newName.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]*$/.test(n)) {
      toast('Colour names use letters, digits, - or _ (start with a letter)', 'error');
      return;
    }
    applyEdit((d) => { d.palette[n] = d.palette[n] ?? '#A3E635'; });
    setNewName('');
  };
  return (
    <Section title="Colour palette">
      <div className="muted small">Named colours used by the lesson (white = normal writing, yellow = important, green = answers, blue = explanations, red = warnings, purple = definitions).</div>
      <div className="palette-list">
        {Object.entries(script.palette).map(([name, hex]) => (
          <div key={name} className="palette-row">
            <input type="color" value={/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#ffffff'} onChange={(e) => setColor(name, e.target.value.toUpperCase())} />
            <span className="grow">{name}</span>
            <Txt mono value={hex} onChange={(v) => v && /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) && setColor(name, v)} />
            {name in DEFAULT_PALETTE ? (
              <button className="icon-btn" title="Reset to default" disabled={DEFAULT_PALETTE[name] === hex} onClick={() => setColor(name, DEFAULT_PALETTE[name])}><Icon name="refresh" size={12} /></button>
            ) : (
              <button className="icon-btn danger" title="Remove" onClick={() => remove(name)}><Icon name="x" size={12} /></button>
            )}
          </div>
        ))}
      </div>
      <div className="btn-row">
        <input type="text" placeholder="new colour name" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <Btn small icon="plus" onClick={add}>Add</Btn>
      </div>
    </Section>
  );
}

function HistorySection() {
  const project = useStore((s) => s.project)!;
  const [items, setItems] = useState<HistoryEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    try {
      await flushSave().catch(() => undefined);
      setItems(await api.history(project.id));
    } catch (e) {
      toastError(e, 'History');
    } finally {
      setBusy(false);
    }
  };
  const restore = async (h: HistoryEntry) => {
    if (!confirm(`Restore the version from ${fmtDate(h.time)}? (You can undo.)`)) return;
    try {
      const d = await api.restoreHistory(project.id, h.file);
      setServerScript(d.script);
      toast('Version restored', 'success');
    } catch (e) {
      toastError(e, 'Restore failed');
    }
  };
  return (
    <Section title="Version history" defaultOpen={false}>
      <div className="muted small">Autosave snapshots of this project (crash recovery).</div>
      <Btn small kind="ghost" icon="history" busy={busy} onClick={load}>{items ? 'Reload' : 'Show versions'}</Btn>
      {items && !items.length && <div className="muted small">No snapshots yet.</div>}
      {items && (
        <ul className="history-list">
          {items.slice(0, 60).map((h) => (
            <li key={h.file}>
              <span className="grow">{toMillis(h.time) ? new Date(toMillis(h.time)).toLocaleString() : String(h.time)}</span>
              <span className="muted small">{fmtDate(h.time)}</span>
              <Btn small kind="ghost" onClick={() => void restore(h)}>Restore</Btn>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
