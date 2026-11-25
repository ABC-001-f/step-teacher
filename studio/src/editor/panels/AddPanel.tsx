// Generic "add" panel: buttons inserting ready-made events at the playhead.
import type { InsertTemplate } from '../factories';
import { insertTemplate } from '../actions';
import { setState, useStore } from '../store';
import { Icon } from '../icons';
import { fmtTime } from '../util';

export function AddPanel({ templates, intro, showPen }: { templates: InsertTemplate[]; intro: string; showPen?: boolean }) {
  const playhead = useStore((s) => s.playhead);
  const selCount = useStore((s) => s.selection.length);
  const tool = useStore((s) => s.tool);
  return (
    <div className="panel">
      <p className="muted small">{intro}</p>
      <div className="muted small insert-at">Inserts at <b>{fmtTime(playhead, true)}</b>{selCount ? ` · ${selCount} selected` : ''}</div>
      {showPen && (
        <div className="btn-row">
          {(['pen', 'arrow', 'line'] as const).map((t) => (
            <button key={t} className={`btn small${tool === t ? ' primary' : ' ghost'}`} onClick={() => setState({ tool: t })}>
              <Icon name={t} size={13} /> {t === 'pen' ? 'Draw freehand' : t === 'arrow' ? 'Draw arrow' : 'Draw line'}
            </button>
          ))}
        </div>
      )}
      <div className="add-grid">
        {templates.map((t) => (
          <button key={t.key} className={`add-card${t.needsSelection && !selCount ? ' dim' : ''}`} onClick={() => insertTemplate(t)} title={t.hint}>
            <span className="add-label">{t.label}</span>
            <span className="add-hint">{t.hint}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
