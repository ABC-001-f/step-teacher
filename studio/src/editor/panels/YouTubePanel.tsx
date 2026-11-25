// YouTube helpers: titles, description, chapters, tags, SRT subtitles, AI prompt, thumbnail & format renders.
import { useEffect, useState } from 'react';
import { api, errorMessage, type YoutubeInfo } from '../api';
import { Btn, Section } from '../fields';
import { flushSave, getState, setState, toast, toastError, useStore } from '../store';
import { copyText, downloadText, fmtTime } from '../util';

const chapterTime = (t: string | number) => (typeof t === 'number' ? fmtTime(t) : t);

export function YouTubePanel() {
  const project = useStore((s) => s.project)!;
  const [info, setInfo] = useState<YoutubeInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [srtLink, setSrtLink] = useState<string | null>(null);

  const load = async () => {
    setBusy('load');
    try {
      try {
        await flushSave();
      } catch {
        /* use the last saved version */
      }
      setInfo(await api.youtube(project.id));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  const copy = async (text: string, what: string) => {
    if (await copyText(text)) toast(`${what} copied`, 'success', 1500);
    else toast('Clipboard not available', 'error');
  };

  const chaptersText = info ? info.chapters.map((c) => `${chapterTime(c.time)} ${c.title}`).join('\n') : '';

  const aiPrompt = async () => {
    setBusy('prompt');
    try {
      const r = await api.promptYoutube(getState().script!);
      await copy(r.prompt, 'AI prompt');
      toast('Paste it into any AI to get catchy titles and a description', 'info', 5000);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  };

  const exportSrt = async () => {
    setBusy('srt');
    try {
      await flushSave();
      const r = await api.exportSrt(project.id);
      setSrtLink(r.url);
      toast(`Subtitles saved to ${r.path}`, 'success');
    } catch (e) {
      toastError(e, 'Export failed');
    } finally {
      setBusy(null);
    }
  };

  const renderPreset = (preset: { width: number; height: number; kind: 'video' | 'still' }) =>
    setState({ renderDialog: { open: true, preset: { ...preset, autoStart: true } } });

  return (
    <div className="panel">
      <div className="btn-row">
        <Btn small kind="ghost" icon="refresh" busy={busy === 'load'} onClick={load}>Refresh from lesson</Btn>
        <Btn small icon="ai" busy={busy === 'prompt'} onClick={aiPrompt}>Copy AI prompt for title &amp; description</Btn>
      </div>
      {error && <div className="error-box small">{error}</div>}
      {info && (
        <>
          <Section title="Title ideas">
            {[info.title, ...info.titles.filter((t) => t !== info.title)].map((t, i) => (
              <div key={i} className="copy-row">
                <span className="grow">{t}</span>
                <span className="muted small">{t.length}/100</span>
                <Btn small kind="ghost" icon="copy" onClick={() => void copy(t, 'Title')} />
              </div>
            ))}
          </Section>
          <Section title="Description">
            <textarea readOnly rows={8} value={info.description} onFocus={(e) => e.target.select()} />
            <Btn small icon="copy" onClick={() => void copy(info.description, 'Description')}>Copy description</Btn>
          </Section>
          <Section title={`Chapters (${info.chapters.length})`}>
            <pre className="chapters">{chaptersText}</pre>
            <Btn small icon="copy" onClick={() => void copy(chaptersText, 'Chapters')}>Copy chapters</Btn>
            <div className="muted small">YouTube needs the first chapter at 0:00 and at least 3 chapters of 10 s or more.</div>
          </Section>
          <Section title={`Tags (${info.tags.length})`}>
            <div className="chips">{info.tags.map((t) => <span key={t} className="chip">{t}</span>)}</div>
            <Btn small icon="copy" onClick={() => void copy(info.tags.join(', '), 'Tags')}>Copy tags</Btn>
          </Section>
          <Section title="Subtitles (SRT)">
            <div className="btn-row">
              <Btn small icon="download" onClick={() => downloadText(`${project.name || 'lesson'}.srt`, info.srt, 'application/x-subrip')}>Download SRT</Btn>
              <Btn small kind="ghost" icon="export" busy={busy === 'srt'} onClick={exportSrt}>Export to project folder</Btn>
              {srtLink && <a className="link" href={srtLink} target="_blank" rel="noreferrer">open exported file</a>}
            </div>
            <details>
              <summary className="muted small">Preview</summary>
              <pre className="chapters">{info.srt.slice(0, 2000)}{info.srt.length > 2000 ? '\n…' : ''}</pre>
            </details>
          </Section>
        </>
      )}
      <Section title="Renders for YouTube">
        <div className="btn-row">
          <Btn small icon="image" onClick={() => renderPreset({ width: 1280, height: 720, kind: 'still' })}>Render thumbnail (1280×720)</Btn>
          <Btn small icon="render" onClick={() => renderPreset({ width: 1920, height: 1080, kind: 'video' })}>Full HD video</Btn>
          <Btn small icon="render" onClick={() => renderPreset({ width: 1080, height: 1920, kind: 'video' })}>Shorts (1080×1920)</Btn>
          <Btn small icon="render" onClick={() => renderPreset({ width: 1080, height: 1080, kind: 'video' })}>Square (1080×1080)</Btn>
        </div>
        <div className="muted small">The board is letterboxed into vertical/square formats. For Shorts, consider setting the board canvas to 1080×1920 in Export settings.</div>
      </Section>
    </div>
  );
}
