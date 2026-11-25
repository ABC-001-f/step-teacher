// Projects home: list, create (with template), open, rename, duplicate, delete.
import { useEffect, useState } from 'react';
import { api, errorMessage, type ProjectMeta } from './api';
import { useResource } from './data';
import { Btn } from './fields';
import { Icon } from './icons';
import { openProject, toast, toastError, useStore } from './store';
import { fmtDate, fmtTime, toMillis } from './util';

export async function openProjectById(id: string): Promise<void> {
  try {
    const d = await api.project(id);
    openProject(d.meta, d.script, d.recovered);
    if (d.recovered) toast('This project was recovered from a backup copy (script.json was damaged).', 'info', 9000);
  } catch (e) {
    toastError(e, 'Could not open project');
  }
}

export function Home() {
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [templates] = useResource('templates', api.templates);
  const [name, setName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [filter, setFilter] = useState('');
  const online = useStore((s) => s.backendOnline);

  const load = async () => {
    try {
      const list = await api.projects();
      list.sort((a, b) => toMillis(b.updated) - toMillis(a.updated));
      setProjects(list);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  useEffect(() => {
    void load();
  }, [online]);

  const create = async () => {
    const n = name.trim() || 'Untitled lesson';
    setCreating(true);
    try {
      const d = await api.createProject(n, templateId || null);
      openProject(d.meta, d.script, false);
      toast(`Created "${d.meta.name}"`, 'success');
    } catch (e) {
      toastError(e, 'Could not create project');
    } finally {
      setCreating(false);
    }
  };

  const rename = async (p: ProjectMeta) => {
    const n = renameText.trim();
    setRenaming(null);
    if (!n || n === p.name) return;
    try {
      await api.renameProject(p.id, n);
      await load();
    } catch (e) {
      toastError(e, 'Rename failed');
    }
  };

  const duplicate = async (p: ProjectMeta) => {
    try {
      const m = await api.duplicateProject(p.id, `${p.name} (copy)`);
      toast(`Duplicated as "${m.name}"`, 'success');
      await load();
    } catch (e) {
      toastError(e, 'Duplicate failed');
    }
  };

  const remove = async (p: ProjectMeta) => {
    if (!confirm(`Delete project "${p.name}"? This removes its folder, audio and renders permanently.`)) return;
    try {
      await api.deleteProject(p.id);
      toast(`Deleted "${p.name}"`);
      await load();
    } catch (e) {
      toastError(e, 'Delete failed');
    }
  };

  const shown = (projects ?? []).filter((p) => !filter || `${p.name} ${p.title}`.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="home">
      <header className="home-head">
        <div className="brand big">
          <span className="logo"><Icon name="logo" size={22} /></span>
          <div>
            <h1>Step Teacher</h1>
            <p>Blackboard-style teaching videos: colourful handwriting, step-by-step equations, diagrams and natural narration.</p>
          </div>
        </div>
      </header>

      <section className="home-create card">
        <h2>New lesson</h2>
        <div className="create-row">
          <input
            type="text"
            placeholder="Lesson name, e.g. Solving linear equations"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void create()}
          />
          <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} title="Start from a template">
            <option value="">Blank lesson</option>
            {(templates ?? []).map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <Btn kind="primary" icon="plus" onClick={create} busy={creating}>Create</Btn>
        </div>
        {templateId && <p className="muted small">{templates?.find((t) => t.id === templateId)?.description}</p>}
      </section>

      <section className="home-list">
        <div className="list-head">
          <h2>Projects {projects && <span className="muted">({projects.length})</span>}</h2>
          <input type="search" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <Btn icon="refresh" kind="ghost" onClick={load} title="Reload list" />
        </div>
        {error && <div className="error-box">{error}<div><Btn small icon="refresh" onClick={load}>Retry</Btn></div></div>}
        {projects && !projects.length && !error && <div className="empty">No projects yet. Create your first lesson above, or start from a template.</div>}
        <div className="project-grid">
          {shown.map((p) => (
            <div key={p.id} className="project-card" onDoubleClick={() => void openProjectById(p.id)}>
              <div className="thumb" onClick={() => void openProjectById(p.id)}>
                {p.thumbnailUrl ? <img src={p.thumbnailUrl} alt="" loading="lazy" /> : <div className="thumb-empty"><Icon name="logo" size={36} /></div>}
                <span className="thumb-dur">{fmtTime(p.duration)}</span>
              </div>
              <div className="project-info">
                {renaming === p.id ? (
                  <input
                    autoFocus
                    type="text"
                    value={renameText}
                    onChange={(e) => setRenameText(e.target.value)}
                    onBlur={() => void rename(p)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void rename(p);
                      if (e.key === 'Escape') setRenaming(null);
                    }}
                  />
                ) : (
                  <div className="project-name" title={p.name}>{p.name}</div>
                )}
                <div className="muted small">
                  {p.sceneCount} scene{p.sceneCount === 1 ? '' : 's'} · {fmtTime(p.duration)} · {fmtDate(p.updated)}
                </div>
              </div>
              <div className="project-actions">
                <Btn small kind="primary" icon="folder" onClick={() => void openProjectById(p.id)}>Open</Btn>
                <Btn small kind="ghost" icon="edit" title="Rename" onClick={() => { setRenaming(p.id); setRenameText(p.name); }} />
                <Btn small kind="ghost" icon="dup" title="Duplicate" onClick={() => void duplicate(p)} />
                <Btn small kind="ghost" icon="trash" title="Delete" onClick={() => void remove(p)} />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
