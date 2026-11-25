// Templates: start a new project from a template, or append a template's scenes to this lesson.
import { useState } from 'react';
import { api } from '../api';
import { useResource } from '../data';
import { Btn } from '../fields';
import { flushSave, openProject, toast, toastError } from '../store';
import { appendScenes } from '../actions';

export function TemplatesPanel() {
  const [templates, err, reload] = useResource('templates', api.templates);
  const [busy, setBusy] = useState<string | null>(null);

  const newFrom = async (id: string, name: string) => {
    const n = prompt('Name of the new lesson', name);
    if (!n) return;
    setBusy(`new-${id}`);
    try {
      try {
        await flushSave();
      } catch {
        /* keep going: the current project keeps a local draft */
      }
      const d = await api.createProject(n, id);
      openProject(d.meta, d.script, false);
      toast(`Created "${d.meta.name}" from the template`, 'success');
    } catch (e) {
      toastError(e, 'Could not create project');
    } finally {
      setBusy(null);
    }
  };

  const insert = async (id: string) => {
    setBusy(`ins-${id}`);
    try {
      const t = await api.template(id);
      appendScenes(t.scenes, t.palette);
    } catch (e) {
      toastError(e, 'Could not load template');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="panel">
      {err && <div className="error-box small">{err} <button className="link" onClick={reload}>retry</button></div>}
      {!templates && !err && <div className="muted small">Loading…</div>}
      <div className="template-list">
        {(templates ?? []).map((t) => (
          <div key={t.id} className="template-card">
            <div className="template-name">{t.name}</div>
            <div className="muted small">{t.description}</div>
            <div className="btn-row">
              <Btn small kind="primary" icon="plus" busy={busy === `new-${t.id}`} onClick={() => void newFrom(t.id, t.name)}>New project</Btn>
              <Btn small kind="ghost" icon="download" busy={busy === `ins-${t.id}`} onClick={() => void insert(t.id)} title="Append the template's scenes to the end of this lesson">Insert scenes</Btn>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
