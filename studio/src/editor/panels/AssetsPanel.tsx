// Assets: list project files with previews; add images to the board, audio as tracks.
import { useEffect, useState } from 'react';
import { api, errorMessage, type AssetInfo } from '../api';
import { Btn } from '../fields';
import { Icon } from '../icons';
import { applyEdit, getState, selectAudio, toast, toastError, useStore } from '../store';
import { fmtBytes, pickFile, r3 } from '../util';
import { addImageEvent } from './ImagesPanel';
import { playUrl, stopAudio } from '../inspector/narration';

export function addAudioTrack(src: string, kind: 'music' | 'sfx'): void {
  const s = getState();
  if (!s.script) return;
  const taken = new Set(s.script.audioTracks.map((a) => a.id));
  let n = 1;
  while (taken.has(`${kind}_${n}`)) n++;
  const id = `${kind}_${n}`;
  applyEdit((d) => {
    d.audioTracks.push({
      id, kind, src,
      start: kind === 'music' ? 0 : r3(s.playhead),
      duration: null,
      volume: kind === 'music' ? 0.15 : 0.6,
      loop: kind === 'music',
      fadeIn: kind === 'music' ? 1 : 0,
      fadeOut: kind === 'music' ? 2 : 0,
    });
  });
  selectAudio(id);
  toast(kind === 'music' ? 'Background music added' : 'Sound effect added at the playhead', 'success');
}

export function AssetsPanel() {
  const project = useStore((s) => s.project)!;
  const [assets, setAssets] = useState<AssetInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<'all' | 'image' | 'audio' | 'other'>('all');

  const load = async () => {
    try {
      setAssets(await api.assets(project.id));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const upload = async () => {
    const f = await pickFile('image/*,audio/*');
    if (!f) return;
    setBusy(true);
    try {
      await api.uploadAsset(project.id, f);
      toast(`Uploaded ${f.name}`, 'success');
      await load();
    } catch (e) {
      toastError(e, 'Upload failed');
    } finally {
      setBusy(false);
    }
  };

  const shown = (assets ?? []).filter((a) => filter === 'all' || a.kind === filter);
  return (
    <div className="panel">
      <div className="btn-row">
        <Btn kind="primary" small icon="upload" busy={busy} onClick={upload}>Upload</Btn>
        <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          <option value="all">All files</option>
          <option value="image">Images</option>
          <option value="audio">Audio</option>
          <option value="other">Other</option>
        </select>
        <Btn small kind="ghost" icon="refresh" onClick={load} title="Reload" />
      </div>
      {error && <div className="error-box small">{error}</div>}
      {assets && !shown.length && <div className="muted small">No files yet.</div>}
      <div className="asset-list">
        {shown.map((a) => (
          <div key={a.path} className="asset-item">
            <div className="asset-thumb">
              {a.kind === 'image' ? <img src={a.url} alt="" loading="lazy" /> : <Icon name={a.kind === 'audio' ? 'speaker' : 'folder'} size={22} />}
            </div>
            <div className="asset-info">
              <div className="asset-name" title={a.path}>{a.path}</div>
              <div className="muted small">{a.kind} · {fmtBytes(a.size)}</div>
              <div className="btn-row">
                {a.kind === 'image' && <Btn small kind="ghost" icon="plus" onClick={() => void addImageEvent(a.path)}>Add to board</Btn>}
                {a.kind === 'audio' && (
                  <>
                    <Btn small kind="ghost" icon="play" onClick={() => playUrl(a.url)} />
                    <Btn small kind="ghost" icon="pause" onClick={stopAudio} />
                    <Btn small kind="ghost" onClick={() => addAudioTrack(a.path, 'music')}>+ Music</Btn>
                    <Btn small kind="ghost" onClick={() => addAudioTrack(a.path, 'sfx')}>+ SFX</Btn>
                  </>
                )}
                <a className="btn small ghost" href={a.url} target="_blank" rel="noreferrer" title="Open"><Icon name="export" size={13} /></a>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
