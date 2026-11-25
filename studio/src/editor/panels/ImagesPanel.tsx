// Images: upload from the computer (offline), add from a URL, search Wikimedia Commons.
import { useState } from 'react';
import { api, fileUrl, type ImageResult } from '../api';
import { Btn, Section } from '../fields';
import { getState, toast, toastError, useStore } from '../store';
import { insertEvents } from '../actions';
import { mkImage } from '../factories';
import { imageSize, pickFile } from '../util';
import type { ImageEvent } from '../../shared/types';

/** Insert an image event (scaled to fit ~760x520) at the playhead. */
export async function addImageEvent(path: string, natural?: { width: number; height: number } | null, extra: Partial<ImageEvent> = {}): Promise<void> {
  const project = getState().project;
  if (!project) return;
  const nat = natural && natural.width > 0 ? natural : await imageSize(fileUrl(project.id, path));
  let size: { width: number; height: number } | null = null;
  if (nat) {
    const k = Math.min(1, 760 / nat.width, 520 / nat.height);
    size = { width: Math.round(nat.width * k), height: Math.round(nat.height * k) };
  }
  insertEvents((id, pos) => [mkImage(id('image'), path, pos, size, extra)]);
  toast('Image added', 'success', 1500);
}

export function ImagesPanel() {
  const project = useStore((s) => s.project)!;
  const [url, setUrl] = useState('');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<ImageResult[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  const upload = () => run('Upload', async () => {
    const f = await pickFile('image/*');
    if (!f) return;
    const r = await api.uploadAsset(project.id, f);
    await addImageEvent(r.path);
  });

  const fromUrl = () => run('Add from URL', async () => {
    const u = url.trim();
    if (!/^https?:\/\//i.test(u)) throw new Error('Enter a full http(s) image URL');
    const r = await api.assetFromUrl(project.id, u);
    await addImageEvent(r.path, null, { sourceUrl: u });
    setUrl('');
  });

  const search = async () => {
    if (!q.trim()) return;
    setBusy('Search');
    setError(null);
    try {
      setResults(await api.imageSearch(q.trim(), 24));
    } catch (e) {
      setError(`${(e as Error).message}. Image search needs an internet connection - uploading from your computer works offline.`);
      setResults(null);
    } finally {
      setBusy(null);
    }
  };

  const pick = (r: ImageResult) => run(`Add ${r.title}`, async () => {
    const d = await api.assetFromUrl(project.id, r.url);
    await addImageEvent(d.path, { width: r.width, height: r.height }, {
      sourceUrl: r.pageUrl || r.url,
      credit: [r.credit, r.license].filter(Boolean).join(' · ') || null,
    });
  });

  return (
    <div className="panel">
      <Section title="From your computer">
        <Btn kind="primary" icon="upload" busy={busy === 'Upload'} onClick={upload}>Upload image…</Btn>
        <p className="muted small">PNG, JPG, SVG, GIF or WebP. Stored in the project's images folder (works offline).</p>
      </Section>
      <Section title="From a web address">
        <div className="btn-row">
          <input type="url" placeholder="https://…/picture.png" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void fromUrl()} />
          <Btn icon="link" busy={busy === 'Add from URL'} onClick={fromUrl}>Add</Btn>
        </div>
        <p className="muted small">The image is downloaded into the project so renders work offline.</p>
      </Section>
      <Section title="Search Wikimedia Commons">
        <div className="btn-row">
          <input type="search" placeholder="e.g. mitochondria diagram" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void search()} />
          <Btn icon="search" busy={busy === 'Search'} onClick={search}>Search</Btn>
        </div>
        {error && <div className="error-box small">{error}</div>}
        {results && !results.length && <div className="muted small">No results.</div>}
        {results && results.length > 0 && (
          <div className="img-grid">
            {results.map((r) => (
              <button key={r.url} className={`img-tile${busy === `Add ${r.title}` ? ' busy' : ''}`} title={`${r.title}\n${r.credit} · ${r.license}\nClick to add`} onClick={() => void pick(r)}>
                <img src={r.thumbUrl} alt={r.title} loading="lazy" />
                <span>{r.license}</span>
              </button>
            ))}
          </div>
        )}
        <p className="muted small">Free images with attribution stored in the image's credit field (shown in YouTube description helpers).</p>
      </Section>
    </div>
  );
}
