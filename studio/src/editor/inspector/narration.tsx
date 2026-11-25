// Narration editor for one event: text, voice overrides, offset, generate / play / upload / remove.
import { useState } from 'react';
import type { LessonEvent, Script } from '../../shared/types';
import { narrationLength } from '../../shared/timing';
import { api, fileUrl } from '../api';
import { useResource } from '../data';
import { Btn, Check, Field, Num, Section, Sel, Slider, Txt } from '../fields';
import { editEvent, flushSave, setServerScript, toast, toastError, useStore } from '../store';
import { pickFile } from '../util';
import { narrationStatus } from '../Timeline';

let currentAudio: HTMLAudioElement | null = null;
export function playUrl(url: string): void {
  currentAudio?.pause();
  currentAudio = new Audio(url);
  currentAudio.play().catch(() => toast('Could not play the audio', 'error'));
}
export function stopAudio(): void {
  currentAudio?.pause();
  currentAudio = null;
}

export function useVoices(engine: string | null | undefined) {
  return useResource(engine ? `voices:${engine}` : null, () => api.ttsVoices(engine!));
}

export function NarrationEditor({ ev, script }: { ev: LessonEvent; script: Script }) {
  const project = useStore((s) => s.project)!;
  const n = ev.narration;
  const [busy, setBusy] = useState<string | null>(null);
  const [engines] = useResource('engines', api.ttsEngines);
  const engine = n?.engine ?? script.defaults.engine;
  const [voices] = useVoices(engine);

  const editNar = (key: string, fn: (nar: NonNullable<LessonEvent['narration']>, e: LessonEvent) => void, invalidates = false) =>
    editEvent(ev.id, (e) => {
      if (!e.narration) e.narration = { text: '', offset: 0 };
      fn(e.narration, e);
      if (invalidates && e.narration.audio && !e.narration.imported) e.narration.sourceHash = null; // -> stale
    }, { coalesce: `${ev.id}.nar.${key}` });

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

  if (!n) {
    return (
      <Section title="Narration">
        <div className="muted small">No voice-over on this step.</div>
        <Btn small icon="mic" onClick={() => editEvent(ev.id, (e) => { e.narration = { text: 'Explain this step here.', offset: 0 }; })}>Add narration</Btn>
      </Section>
    );
  }

  const status = narrationStatus(ev);
  const len = narrationLength(ev, script.defaults.rate);
  const generate = () => run('Generate narration', async () => {
    await flushSave();
    const r = await api.generateNarration(project.id, [ev.id], true);
    setServerScript(r.script);
    if (r.failed.length) throw new Error(r.failed.map((f) => f.error).join('; '));
    toast('Narration generated', 'success');
  });
  const play = () => run('Play', async () => {
    if (n.audio) {
      playUrl(fileUrl(project.id, n.audio));
      return;
    }
    const r = await api.ttsPreview({ text: n.text, engine: n.engine ?? script.defaults.engine, voice: n.voice ?? script.defaults.voice, rate: n.rate ?? script.defaults.rate });
    playUrl(r.url);
  });
  const upload = () => run('Upload audio', async () => {
    const f = await pickFile('audio/*');
    if (!f) return;
    await flushSave();
    const r = await api.uploadNarration(project.id, ev.id, f);
    setServerScript(r.script);
    toast('Audio imported', 'success');
  });
  const remove = () => run('Remove audio', async () => {
    await flushSave();
    const r = await api.deleteNarration(project.id, ev.id);
    setServerScript(r.script);
    toast('Audio removed');
  });

  return (
    <Section title="Narration" right={<span className={`status-pill ${status}`}>{status}</span>}>
      <Field label="Spoken text" wide>
        <Txt multiline rows={4} value={n.text} onChange={(t) => editNar('text', (nar) => { nar.text = t ?? ''; }, true)} />
      </Field>
      <div className="nar-meta muted small">
        {n.audio ? <>Audio: <code>{n.audio.split('/').pop()}</code> · {n.audioDuration?.toFixed(2) ?? '?'} s</> : <>No audio yet · estimated {len.toFixed(2)} s</>}
        {status === 'stale' && ' · text/voice changed since generation'}
      </div>
      <div className="btn-row">
        <Btn small kind="primary" icon="mic" busy={busy === 'Generate narration'} onClick={generate}>{n.audio ? 'Regenerate' : 'Generate'}</Btn>
        <Btn small icon="play" busy={busy === 'Play'} onClick={play} title={n.audio ? 'Play the generated audio' : 'Preview with TTS'}>Play</Btn>
        <Btn small kind="ghost" onClick={stopAudio} title="Stop playback">Stop</Btn>
        <Btn small kind="ghost" icon="upload" busy={busy === 'Upload audio'} onClick={upload} title="Use your own recording">Upload</Btn>
        {n.audio && <Btn small kind="ghost" icon="trash" busy={busy === 'Remove audio'} onClick={remove}>Remove audio</Btn>}
      </div>
      <Field label="Offset (s)" hint="Seconds after the event start"><Num value={n.offset ?? 0} min={-30} max={60} step={0.1} onChange={(v) => editNar('offset', (nar) => { nar.offset = v ?? 0; })} /></Field>
      <Field label="Fit visual" hint="Stretch the visual animation to the narration length"><Check value={ev.fitToNarration} onChange={(v) => editEvent(ev.id, (e) => { e.fitToNarration = v; })} /></Field>
      <Field label="Engine">
        <Sel value={n.engine ?? ''} options={[['', `Default (${script.defaults.engine})`], ...(engines ?? []).map((e) => [e.id, `${e.name}${e.available ? '' : ' (unavailable)'}`] as [string, string])]} onChange={(v) => editNar('engine', (nar) => { nar.engine = v || null; nar.voice = null; }, true)} />
      </Field>
      <Field label="Voice">
        <Sel value={n.voice ?? ''} options={[['', `Default (${script.defaults.voice})`], ...(voices ?? []).map((v) => [v.id, `${v.name} · ${v.locale}`] as [string, string]), ...(n.voice && !(voices ?? []).some((v) => v.id === n.voice) ? [[n.voice, n.voice] as [string, string]] : [])]} onChange={(v) => editNar('voice', (nar) => { nar.voice = v || null; }, true)} />
      </Field>
      <Field label="Rate">
        <span className="pair">
          <Check value={n.rate != null} onChange={(on) => editNar('rate', (nar) => { nar.rate = on ? script.defaults.rate : null; }, true)} />
          {n.rate != null ? <Slider value={n.rate} min={-50} max={100} suffix="%" onChange={(v) => editNar('rate', (nar) => { nar.rate = v; }, true)} /> : <span className="muted small">default ({script.defaults.rate}%)</span>}
        </span>
      </Field>
      <Btn small kind="ghost" icon="trash" onClick={() => editEvent(ev.id, (e) => { e.narration = null; })}>Remove narration</Btn>
    </Section>
  );
}
