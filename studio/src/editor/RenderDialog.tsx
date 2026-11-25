// Render dialog (MP4 / thumbnail still with progress polling) and export settings dialog.
import { useEffect, useRef, useState } from 'react';
import { api, type RenderJob } from './api';
import { Btn, Field, Sel } from './fields';
import { Modal } from './Editor';
import { applyEdit, flushSave, getState, setExportSettings, setState, toast, toastError, useStore } from './store';
import { fmtDate } from './util';

export const RESOLUTIONS: [string, string][] = [
  ['1920x1080', '1920 × 1080 · Full HD 16:9'],
  ['1280x720', '1280 × 720 · HD 16:9'],
  ['1080x1920', '1080 × 1920 · Shorts / Reels 9:16'],
  ['1080x1080', '1080 × 1080 · Square 1:1'],
];

function ResolutionFields({ w, h, fps, crf, onChange }: { w: number; h: number; fps: number; crf: number; onChange: (p: { width?: number; height?: number; fps?: number; crf?: number }) => void }) {
  const key = `${w}x${h}`;
  return (
    <>
      <Field label="Resolution">
        <Sel value={key} options={[...RESOLUTIONS, ...(RESOLUTIONS.some(([k]) => k === key) ? [] : [[key, `${w} × ${h}`] as [string, string]])]} onChange={(v) => {
          const [width, height] = v.split('x').map(Number);
          onChange({ width, height });
        }} />
      </Field>
      <Field label="Frame rate"><Sel value={fps} options={[[30, '30 fps'], [60, '60 fps']]} onChange={(v) => onChange({ fps: v })} /></Field>
      <Field label="Quality (CRF)" hint="Lower = better quality, bigger file. 18 is visually lossless; 23 is the default.">
        <span className="slider">
          <input type="range" min={12} max={32} value={crf} onChange={(e) => onChange({ crf: Number(e.target.value) })} />
          <span className="slider-val">{crf} {crf <= 16 ? '(very high)' : crf <= 20 ? '(high)' : crf <= 25 ? '(medium)' : '(small file)'}</span>
        </span>
      </Field>
    </>
  );
}

export function ExportDialog() {
  const ex = useStore((s) => s.exportSettings);
  const canvas = useStore((s) => s.script?.canvas);
  const close = () => setState({ exportDialog: false });
  const differs = canvas && (canvas.width / canvas.height).toFixed(3) !== (ex.width / ex.height).toFixed(3);
  return (
    <Modal title="Export settings" icon="settings" onClose={close}>
      <ResolutionFields w={ex.width} h={ex.height} fps={ex.fps} crf={ex.crf} onChange={setExportSettings} />
      {differs && (
        <div className="banner warn small">
          The board is {canvas!.width}×{canvas!.height}; it will be letterboxed into {ex.width}×{ex.height}.
          <Btn small kind="ghost" onClick={() => applyEdit((d) => { d.canvas.width = ex.width; d.canvas.height = ex.height; })}>Make the board {ex.width}×{ex.height}</Btn>
        </div>
      )}
      <div className="modal-foot">
        <Btn kind="ghost" onClick={close}>Close</Btn>
        <Btn kind="primary" icon="render" onClick={() => setState({ exportDialog: false, renderDialog: { open: true } })}>Render…</Btn>
      </div>
    </Modal>
  );
}

const ACTIVE = new Set(['queued', 'bundling', 'rendering']);

export function RenderDialog() {
  const project = useStore((s) => s.project)!;
  const ex = useStore((s) => s.exportSettings);
  const preset = useStore((s) => s.renderDialog.preset);
  const [opts, setOpts] = useState({ width: preset?.width ?? ex.width, height: preset?.height ?? ex.height, fps: preset?.fps ?? ex.fps, crf: preset?.crf ?? ex.crf });
  const [job, setJob] = useState<RenderJob | null>(null);
  const [jobs, setJobs] = useState<RenderJob[]>([]);
  const [starting, setStarting] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [thumbFrame, setThumbFrame] = useState<'playhead' | 'auto'>('playhead');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const logRef = useRef<HTMLPreElement>(null);
  const close = () => setState({ renderDialog: { open: false } });

  const loadJobs = () => api.renderJobs(project.id).then((j) => setJobs(j.slice().reverse()), () => undefined);

  const poll = (id: string) => {
    const tick = async () => {
      try {
        const j = await api.renderJob(id);
        setJob(j);
        if (ACTIVE.has(j.status)) timer.current = setTimeout(tick, 700);
        else {
          void loadJobs();
          if (j.status === 'done') toast(j.kind === 'still' ? 'Thumbnail ready' : 'Video rendered!', 'success');
          if (j.status === 'error') toast(`Render failed: ${j.message ?? 'see log'}`, 'error');
        }
      } catch (e) {
        timer.current = setTimeout(tick, 2000);
        if ((e as { status?: number }).status === 404) {
          if (timer.current) clearTimeout(timer.current);
        }
      }
    };
    void tick();
  };

  const start = async (kind: 'video' | 'still') => {
    setStarting(true);
    try {
      await flushSave();
      const fps = opts.fps;
      const frame = kind === 'still' ? (thumbFrame === 'playhead' ? Math.round(getState().playhead * fps) : undefined) : undefined;
      const r = await api.render(project.id, { kind, width: opts.width, height: opts.height, fps, crf: kind === 'video' ? opts.crf : undefined, frame });
      setWarnings(r.warnings ?? []);
      setJob({ id: r.jobId, projectId: project.id, kind, status: 'queued', progress: 0 });
      if (timer.current) clearTimeout(timer.current);
      poll(r.jobId);
    } catch (e) {
      toastError(e, 'Could not start rendering');
    } finally {
      setStarting(false);
    }
  };

  const cancel = async () => {
    if (!job) return;
    try {
      await api.cancelRender(job.id);
      toast('Render cancelled');
    } catch (e) {
      toastError(e);
    }
  };

  useEffect(() => {
    void loadJobs();
    // resume an active job of this project if there is one
    api.renderJobs(project.id).then((list) => {
      const active = list.find((j) => ACTIVE.has(j.status));
      if (active && !preset?.autoStart) {
        setJob(active);
        poll(active.id);
      } else if (preset?.autoStart) void start(preset.kind ?? 'video');
    }, () => {
      if (preset?.autoStart) void start(preset.kind ?? 'video');
    });
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [job?.log]);

  const logLines = Array.isArray(job?.log) ? job!.log : job?.log ? String(job.log).split('\n') : [];
  const active = job && ACTIVE.has(job.status);
  const pct = Math.round((job?.progress ?? 0) * 100);

  return (
    <Modal title="Render" icon="render" onClose={close} wide>
      <div className="render-grid">
        <div>
          <ResolutionFields w={opts.width} h={opts.height} fps={opts.fps} crf={opts.crf} onChange={(p) => { setOpts({ ...opts, ...p }); setExportSettings(p); }} />
          <div className="btn-row">
            <Btn kind="primary" icon="render" busy={starting} disabled={!!active} onClick={() => void start('video')}>Render MP4</Btn>
            <Btn icon="image" disabled={!!active || starting} onClick={() => void start('still')}>Render thumbnail</Btn>
            <select value={thumbFrame} onChange={(e) => setThumbFrame(e.target.value as 'playhead' | 'auto')} title="Thumbnail frame">
              <option value="playhead">thumbnail at playhead</option>
              <option value="auto">thumbnail: title card</option>
            </select>
          </div>
          <p className="muted small">The project is saved first. Rendering runs locally with Remotion and can take a few minutes; you can keep editing meanwhile (changes after the start are not included).</p>
        </div>
        <div className="render-status">
          {!job && <div className="muted">No render running.</div>}
          {job && (
            <>
              <div className="render-head">
                <b>{job.kind === 'still' ? 'Thumbnail' : 'Video'}</b> · <span className={`status-pill ${job.status}`}>{job.status}</span>
                {active && <Btn small kind="danger" icon="x" onClick={cancel}>Cancel</Btn>}
              </div>
              {job.kind === 'video' && (
                <div className="progress"><div className="bar" style={{ width: `${job.status === 'done' ? 100 : pct}%` }} /><span>{job.status === 'done' ? 100 : pct}%</span></div>
              )}
              {job.message && <div className={job.status === 'error' ? 'error-box small' : 'muted small'}>{job.message}</div>}
              {warnings.length > 0 && (
                <ul className="issues warn small">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
              )}
              {job.status === 'done' && job.outputUrl && (
                <div className="render-out">
                  {job.kind === 'video' ? <video src={job.outputUrl} controls /> : <img src={job.outputUrl} alt="thumbnail" />}
                  <div className="btn-row">
                    <a className="btn primary small" href={job.outputUrl} target="_blank" rel="noreferrer">Open {job.kind === 'video' ? 'MP4' : 'PNG'}</a>
                    <a className="btn ghost small" href={job.outputUrl} download>Download</a>
                  </div>
                  {job.output && <div className="muted small mono">{job.output}</div>}
                </div>
              )}
              {logLines.length > 0 && (
                <details open={job.status === 'error'}>
                  <summary className="muted small">Log ({logLines.length} lines)</summary>
                  <pre className="log" ref={logRef}>{logLines.slice(-80).join('\n')}</pre>
                </details>
              )}
            </>
          )}
        </div>
      </div>
      {jobs.length > 0 && (
        <div className="render-history">
          <div className="subhead">Previous renders</div>
          {jobs.slice(0, 8).map((j) => (
            <div key={j.id} className="copy-row">
              <span className={`status-pill ${j.status}`}>{j.status}</span>
              <span className="grow">{j.kind} · {fmtDate(j.finishedAt ?? j.startedAt ?? null)}</span>
              {j.outputUrl && j.status === 'done' && <a className="link" href={j.outputUrl} target="_blank" rel="noreferrer">open</a>}
              <button className="link" onClick={() => { setJob(j); if (ACTIVE.has(j.status)) poll(j.id); }}>details</button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
