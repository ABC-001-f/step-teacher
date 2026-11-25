// Scenes panel: list with durations, add, rename, delete, reorder (buttons + drag), duplicate, select.
import { useState } from 'react';
import type { Script } from '../../shared/types';
import { iterEvents } from '../../shared/types';
import { sceneOffsets } from '../../shared/timing';
import { Btn } from '../fields';
import { Icon } from '../icons';
import { editScene, selectScene, useStore } from '../store';
import { addScene, deleteScene, duplicateScene, moveScene, previewScene, seekToScene } from '../actions';
import { fmtTime } from '../util';
import { SceneAiEditor } from './SceneAi';

export function ScenesPanel() {
  const script = useStore((s) => s.script) as Script;
  const selected = useStore((s) => s.selectedSceneId);
  const playhead = useStore((s) => s.playhead);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const offsets = sceneOffsets(script);
  const current = script.scenes.find((s) => playhead >= offsets[s.id] && playhead < offsets[s.id] + s.duration)?.id;
  const sel = script.scenes.find((s) => s.id === selected);

  return (
    <div className="panel">
      <div className="btn-row">
        <Btn kind="primary" small icon="plus" onClick={() => addScene(selected)}>Add scene</Btn>
        <span className="muted small">{script.scenes.length} scenes · {fmtTime(script.duration)}</span>
      </div>
      <ol className="scene-list">
        {script.scenes.map((sc, i) => (
          <li
            key={sc.id}
            className={`scene-item${selected === sc.id ? ' on' : ''}${current === sc.id ? ' playing' : ''}${over === i ? ' drop' : ''}`}
            draggable={renaming !== sc.id}
            onDragStart={(e) => { setDragId(sc.id); e.dataTransfer.effectAllowed = 'move'; }}
            onDragOver={(e) => { e.preventDefault(); setOver(i); }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              e.preventDefault();
              if (dragId && dragId !== sc.id) moveScene(dragId, i);
              setDragId(null);
              setOver(null);
            }}
            onClick={() => { selectScene(sc.id); seekToScene(sc.id); }}
          >
            <span className="scene-num">{i + 1}</span>
            <div className="scene-main">
              {renaming === sc.id ? (
                <input
                  autoFocus
                  value={text}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setText(e.target.value)}
                  onBlur={() => { editScene(sc.id, (s) => { s.title = text; }); setRenaming(null); }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setRenaming(null);
                  }}
                />
              ) : (
                <div className="scene-title" onDoubleClick={(e) => { e.stopPropagation(); setRenaming(sc.id); setText(sc.title); }}>{sc.title || <i className="muted">untitled</i>}</div>
              )}
              <div className="muted small">
                {fmtTime(offsets[sc.id])} · {sc.duration.toFixed(1)} s · {iterEvents(sc.events).length} objects
                {sc.edited && ' · edited'}
              </div>
            </div>
            <div className="scene-tools" onClick={(e) => e.stopPropagation()}>
              <button className="icon-btn" title="Preview scene" onClick={() => previewScene(sc.id)}><Icon name="play" size={12} /></button>
              <button className="icon-btn" title="Rename" onClick={() => { setRenaming(sc.id); setText(sc.title); }}><Icon name="edit" size={12} /></button>
              <button className="icon-btn" title="Move up" disabled={i === 0} onClick={() => moveScene(sc.id, i - 1)}><Icon name="up" size={12} /></button>
              <button className="icon-btn" title="Move down" disabled={i === script.scenes.length - 1} onClick={() => moveScene(sc.id, i + 1)}><Icon name="down" size={12} /></button>
              <button className="icon-btn" title="Duplicate" onClick={() => duplicateScene(sc.id)}><Icon name="dup" size={12} /></button>
              <button className="icon-btn danger" title="Delete" onClick={() => deleteScene(sc.id)}><Icon name="trash" size={12} /></button>
            </div>
          </li>
        ))}
      </ol>
      <p className="muted small">Drag scenes to reorder. Double-click a title to rename. The inspector shows the selected scene's settings.</p>
      {sel && <SceneAiEditor key={sel.id} scene={sel} />}
    </div>
  );
}
