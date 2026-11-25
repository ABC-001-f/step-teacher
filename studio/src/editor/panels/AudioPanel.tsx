// Audio & Narration: TTS engine/voice/rate, voice preview, batch generation, per-segment list,
// pronunciation dictionary, background music & sound effects.
import { useEffect, useState } from 'react';
import type { LessonEvent, Script } from '../../shared/types';
import { iterEvents } from '../../shared/types';
import { narrationLength, sceneOffsets } from '../../shared/timing';
import { api, fileUrl, type NarrationResult } from '../api';
import { useResource } from '../data';
import { Btn, Field, Section, Sel, Slider } from '../fields';
import { Icon } from '../icons';
import { applyEdit, flushSave, player, select, selectAudio, setServerScript, toast, toastError, useStore } from '../store';
import { narrationStatus } from '../Timeline';
import { playUrl, stopAudio, useVoices } from '../inspector/narration';
import { fmtTime, pickFile } from '../util';
import { addAudioTrack } from './AssetsPanel';

export function AudioPanel() {
  const script = useStore((s) => s.script) as Script;
  const project = useStore((s) => s.project)!;
  const [engines, enginesErr, reloadEngines] = useResource('engines', api.ttsEngines);
  const engine = script.defaults.engine;
  const [voices, voicesErr] = useVoices(engine);
  const [sample, setSample] = useState("Hi! Let's solve this equation step by step.");
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<NarrationResult | null>(null);
  const [localeFilter, setLocaleFilter] = useState('en');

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

  const setDefault = (patch: Partial<Script['defaults']>) =>
    applyEdit((d) => {
      Object.assign(d.defaults, patch);
      // narration using the defaults is now out of date
      for (const sc of d.scenes) for (const ev of iterEvents(sc.events)) {
        const n = ev.narration;
        if (n?.audio && !n.imported && ((patch.engine && !n.engine) || (patch.voice && !n.voice) || (patch.rate != null && n.rate == null))) n.sourceHash = null;
      }
    }, { coalesce: `defaults.${Object.keys(patch).join()}` });

  const segments: { ev: LessonEvent; sceneTitle: string; abs: number }[] = [];
  const offs = sceneOffsets(script);
  for (const sc of script.scenes) for (const ev of iterEvents(sc.events)) if (ev.narration?.text.trim()) segments.push({ ev, sceneTitle: sc.title, abs: offs[sc.id] + ev.start });
  const counts = { missing: 0, stale: 0, ready: 0, imported: 0 };
  for (const s of segments) counts[narrationStatus(s.ev)]++;

  const generate = (force: boolean, ids: string[] | null = null) => run(force ? 'Regenerate all' : ids ? `gen-${ids[0]}` : 'Generate', async () => {
    await flushSave();
    if (!ids) toast(`Generating narration for ${force ? segments.length : counts.missing + counts.stale} segment(s)… this can take a while`, 'info', 4000);
    const r = await api.generateNarration(project.id, ids, force);
    setServerScript(r.script);
    if (!ids) setResult(r);
    if (r.failed.length) toast(`${r.failed.length} segment(s) failed: ${r.failed[0].error}`, 'error');
    else toast(`Narration: ${r.generated} generated, ${r.skipped} up to date`, 'success');
  });

  const preview = () => run('Preview', async () => {
    const r = await api.ttsPreview({ text: sample, engine, voice: script.defaults.voice, rate: script.defaults.rate });
    playUrl(r.url);
  });

  const uploadFor = (id: string) => run(`up-${id}`, async () => {
    const f = await pickFile('audio/*');
    if (!f) return;
    await flushSave();
    const r = await api.uploadNarration(project.id, id, f);
    setServerScript(r.script);
    toast('Audio imported', 'success');
  });

  const uploadTrack = (kind: 'music' | 'sfx') => run(`track-${kind}`, async () => {
    const f = await pickFile('audio/*');
    if (!f) return;
    const r = await api.uploadAsset(project.id, f);
    addAudioTrack(r.path, kind);
  });

  const filteredVoices = (voices ?? []).filter((v) => !localeFilter || v.locale.toLowerCase().startsWith(localeFilter.toLowerCase()) || v.id === script.defaults.voice);
  const locales = [...new Set((voices ?? []).map((v) => v.locale.split('-')[0]))].sort();

  return (
    <div className="panel">
      <Section title="Voice">
        <Field label="Engine">
          <Sel
            value={engine}
            options={(engines ?? [{ id: engine, name: engine, available: true, offline: false }]).map((e) => [e.id, `${e.name}${e.offline ? ' (offline)' : ' (online)'}${e.available ? '' : ' - unavailable'}`] as [string, string])}
            onChange={(v) => setDefault({ engine: v })}
          />
        </Field>
        {enginesErr && <div className="error-box small">{enginesErr} <button className="link" onClick={reloadEngines}>retry</button></div>}
        {engines?.find((e) => e.id === engine)?.note && <div className="muted small">{engines.find((e) => e.id === engine)!.note}</div>}
        <Field label="Language">
          <select value={localeFilter} onChange={(e) => setLocaleFilter(e.target.value)}>
            <option value="">All</option>
            {locales.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </Field>
        <Field label="Voice">
          <Sel
            value={script.defaults.voice}
            options={[
              ...filteredVoices.map((v) => [v.id, `${v.name} · ${v.locale}${v.gender ? ' · ' + v.gender : ''}`] as [string, string]),
              ...(!(voices ?? []).some((v) => v.id === script.defaults.voice) ? [[script.defaults.voice, script.defaults.voice] as [string, string]] : []),
            ]}
            onChange={(v) => setDefault({ voice: v })}
          />
        </Field>
        {voicesErr && <div className="error-box small">{voicesErr}</div>}
        <Field label="Speed"><Slider value={script.defaults.rate} min={-50} max={100} suffix="%" onChange={(v) => setDefault({ rate: v })} /></Field>
        <Field label="Sample" wide><input type="text" value={sample} onChange={(e) => setSample(e.target.value)} /></Field>
        <div className="btn-row">
          <Btn small icon="play" busy={busy === 'Preview'} onClick={preview}>Preview voice</Btn>
          <Btn small kind="ghost" onClick={stopAudio}>Stop</Btn>
        </div>
      </Section>

      <Section title={`Narration (${segments.length} segments)`}>
        <div className="status-row">
          <span className="status-pill missing">{counts.missing} missing</span>
          <span className="status-pill stale">{counts.stale} stale</span>
          <span className="status-pill ready">{counts.ready} ready</span>
          <span className="status-pill imported">{counts.imported} imported</span>
        </div>
        <div className="btn-row">
          <Btn kind="primary" icon="mic" busy={busy === 'Generate'} onClick={() => void generate(false)} title="Only missing or out-of-date segments">Generate missing &amp; stale</Btn>
          <Btn kind="ghost" icon="refresh" busy={busy === 'Regenerate all'} onClick={() => confirm('Regenerate the audio of every segment (except imported recordings)?') && void generate(true)}>Regenerate all</Btn>
        </div>
        {result && (
          <div className={`report ${result.failed.length ? 'bad' : 'ok'}`}>
            {result.generated} generated · {result.skipped} skipped · {result.failed.length} failed
            {result.failed.length > 0 && <ul className="issues">{result.failed.map((f) => <li key={f.id}><code>{f.id}</code> {f.error}</li>)}</ul>}
          </div>
        )}
        <div className="seg-list">
          {segments.map(({ ev, sceneTitle, abs }) => {
            const st = narrationStatus(ev);
            return (
              <div key={ev.id} className="seg-item" onClick={() => { select([ev.id]); player.seek(abs); }}>
                <div className="seg-top">
                  <span className={`status-pill ${st}`}>{st}</span>
                  <span className="muted small">{fmtTime(abs)} · {sceneTitle} · {narrationLength(ev, script.defaults.rate).toFixed(1)} s</span>
                </div>
                <div className="seg-text">{ev.narration!.text}</div>
                <div className="btn-row" onClick={(e) => e.stopPropagation()}>
                  <Btn small kind="ghost" icon="play" disabled={!ev.narration!.audio} title="Play" onClick={() => playUrl(fileUrl(project.id, ev.narration!.audio!))} />
                  <Btn small kind="ghost" icon="mic" busy={busy === `gen-${ev.id}`} title="Regenerate this segment" onClick={() => void generate(true, [ev.id])} />
                  <Btn small kind="ghost" icon="upload" busy={busy === `up-${ev.id}`} title="Upload your own recording" onClick={() => void uploadFor(ev.id)} />
                </div>
              </div>
            );
          })}
          {!segments.length && <div className="muted small">No narration yet. Add narration to a step in the inspector, or import an AI script.</div>}
        </div>
      </Section>

      <PronunciationEditor />

      <Section title="Background music & sound effects">
        <div className="btn-row">
          <Btn small icon="upload" busy={busy === 'track-music'} onClick={() => void uploadTrack('music')}>Add music…</Btn>
          <Btn small icon="upload" busy={busy === 'track-sfx'} onClick={() => void uploadTrack('sfx')}>Add sound effect at playhead…</Btn>
        </div>
        <div className="track-list">
          {script.audioTracks.map((a) => (
            <div key={a.id} className="track-item" onClick={() => selectAudio(a.id)}>
              <Icon name="speaker" size={14} />
              <span className="grow">{a.src.split('/').pop()} <span className="muted small">({a.kind} · {fmtTime(a.start)} · vol {Math.round(a.volume * 100)}%{a.loop ? ' · loop' : ''})</span></span>
              <button className="icon-btn danger" title="Remove" onClick={(e) => { e.stopPropagation(); applyEdit((d) => { d.audioTracks = d.audioTracks.filter((x) => x.id !== a.id); }); }}><Icon name="x" size={12} /></button>
            </div>
          ))}
          {!script.audioTracks.length && <div className="muted small">No background audio. Keep music quiet (10-20%) under narration.</div>}
        </div>
      </Section>
    </div>
  );
}

function PronunciationEditor() {
  const [rows, setRows] = useState<[string, string][] | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api.settings().then(
      (s) => setRows(Object.entries(s.pronunciations ?? {})),
      (e) => setErr((e as Error).message),
    );
  }, []);
  const save = async () => {
    if (!rows) return;
    setBusy(true);
    try {
      const pron: Record<string, string> = {};
      for (const [w, s] of rows) if (w.trim()) pron[w.trim()] = s;
      const res = await api.saveSettings({ pronunciations: pron });
      setRows(Object.entries(res.pronunciations ?? pron));
      setDirty(false);
      toast('Pronunciations saved - regenerate narration to apply them', 'success');
    } catch (e) {
      toastError(e, 'Save failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Pronunciation dictionary" defaultOpen={false}>
      <div className="muted small">Words the voice should say differently, e.g. <code>NaCl</code> → <code>sodium chloride</code>, <code>x²</code> → <code>x squared</code>.</div>
      {err && <div className="error-box small">{err}</div>}
      {rows && (
        <table className="kv">
          <tbody>
            {rows.map(([w, s], i) => (
              <tr key={i}>
                <td><input type="text" value={w} placeholder="written" onChange={(e) => { setRows(rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r))); setDirty(true); }} /></td>
                <td><input type="text" value={s} placeholder="spoken" onChange={(e) => { setRows(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r))); setDirty(true); }} /></td>
                <td><button className="icon-btn danger" onClick={() => { setRows(rows.filter((_, j) => j !== i)); setDirty(true); }}><Icon name="x" size={12} /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="btn-row">
        <Btn small kind="ghost" icon="plus" onClick={() => { setRows([...(rows ?? []), ['', '']]); setDirty(true); }}>Add word</Btn>
        <Btn small kind="primary" icon="save" disabled={!dirty} busy={busy} onClick={save}>Save dictionary</Btn>
      </div>
    </Section>
  );
}
