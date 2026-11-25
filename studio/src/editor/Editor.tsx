// Editor layout: top bar, left panels, canvas, inspector, timeline; keyboard shortcuts.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { Btn } from './fields';
import { Icon } from './icons';
import {
  closeProject, discardDraft, getState, player, redo, restoreDraft, saveNow, setState, toast, toastError, undo, useStore,
  type PanelId, type Tool,
} from './store';
import { copySelection, cutSelection, deleteSelection, duplicateEvents, pasteEvents } from './actions';
import { fmtTime, isTypingTarget, locateEvent, translateEvent } from './util';
import { editEvents } from './store';
import { CanvasView } from './Canvas';
import { Timeline } from './Timeline';
import { Inspector } from './Inspector';
import { RenderDialog, ExportDialog } from './RenderDialog';
import { AiPanel } from './panels/AiPanel';
import { ScenesPanel } from './panels/ScenesPanel';
import { AddPanel } from './panels/AddPanel';
import { ImagesPanel } from './panels/ImagesPanel';
import { AudioPanel } from './panels/AudioPanel';
import { AssetsPanel } from './panels/AssetsPanel';
import { TemplatesPanel } from './panels/TemplatesPanel';
import { YouTubePanel } from './panels/YouTubePanel';
import { SettingsPanel } from './panels/SettingsPanel';
import { DRAWING_TEMPLATES, EQUATION_TEMPLATES, GRAPH_TEMPLATES, SHAPE_TEMPLATES, TEXT_TEMPLATES } from './factories';

const PANELS: { id: PanelId; icon: string; label: string }[] = [
  { id: 'ai', icon: 'ai', label: 'AI Script Generator' },
  { id: 'scenes', icon: 'scenes', label: 'Scenes' },
  { id: 'text', icon: 'text', label: 'Text' },
  { id: 'equations', icon: 'equation', label: 'Equations' },
  { id: 'drawings', icon: 'draw', label: 'Drawings' },
  { id: 'shapes', icon: 'shapes', label: 'Shapes' },
  { id: 'graphs', icon: 'graph', label: 'Graphs & diagrams' },
  { id: 'images', icon: 'image', label: 'Images' },
  { id: 'audio', icon: 'audio', label: 'Audio & Narration' },
  { id: 'assets', icon: 'assets', label: 'Assets' },
  { id: 'templates', icon: 'templates', label: 'Templates' },
  { id: 'youtube', icon: 'youtube', label: 'YouTube' },
  { id: 'settings', icon: 'settings', label: 'Settings' },
];

export const TOOLS: { id: Tool; icon: string; label: string; key: string }[] = [
  { id: 'select', icon: 'select', label: 'Select / move', key: 'V' },
  { id: 'pen', icon: 'pen', label: 'Pen (freehand)', key: 'P' },
  { id: 'arrow', icon: 'arrow', label: 'Arrow', key: 'A' },
  { id: 'line', icon: 'line', label: 'Line', key: 'L' },
  { id: 'rect', icon: 'rect', label: 'Rectangle', key: 'R' },
  { id: 'circle', icon: 'circle', label: 'Circle', key: 'C' },
  { id: 'write', icon: 'write', label: 'Handwriting (click to place)', key: 'T' },
];

function usePersistentSize(key: string, initial: number): [number, (n: number) => void] {
  const [v, setV] = useState(() => {
    try {
      const n = Number(localStorage.getItem(key));
      return n > 0 ? n : initial;
    } catch {
      return initial;
    }
  });
  const set = (n: number) => {
    setV(n);
    try {
      localStorage.setItem(key, String(Math.round(n)));
    } catch {
      /* ignore */
    }
  };
  return [v, set];
}

function Splitter({ dir, onDrag }: { dir: 'h' | 'v'; onDrag: (delta: number) => void }) {
  return (
    <div
      className={`splitter ${dir}`}
      onPointerDown={(e) => {
        e.preventDefault();
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        let last = dir === 'v' ? e.clientX : e.clientY;
        const move = (ev: PointerEvent) => {
          const cur = dir === 'v' ? ev.clientX : ev.clientY;
          onDrag(cur - last);
          last = cur;
        };
        const up = () => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      }}
    />
  );
}

export function Editor() {
  const panel = useStore((s) => s.panel);
  const renderOpen = useStore((s) => s.renderDialog.open);
  const exportOpen = useStore((s) => s.exportDialog);
  const helpOpen = useStore((s) => s.helpOpen);
  const draft = useStore((s) => s.draft);
  const recovered = useStore((s) => s.recovered);
  const [sideW, setSideW] = usePersistentSize('stepteacher.ui.side', 320);
  const [inspW, setInspW] = usePersistentSize('stepteacher.ui.insp', 340);
  const [tlH, setTlH] = usePersistentSize('stepteacher.ui.timeline', 280);

  useShortcuts();

  return (
    <div className="editor" style={{ gridTemplateRows: `auto 1fr 5px ${tlH}px` }}>
      <TopBar />
      <div className="editor-mid" style={{ gridTemplateColumns: `52px ${sideW}px 5px 1fr 5px ${inspW}px` }}>
        <nav className="rail">
          {PANELS.map((p) => (
            <button key={p.id} className={`rail-btn${panel === p.id ? ' on' : ''}`} title={p.label} onClick={() => setState({ panel: p.id })}>
              <Icon name={p.icon} size={20} />
            </button>
          ))}
        </nav>
        <aside className="sidepanel">
          <div className="panel-title">{PANELS.find((p) => p.id === panel)?.label}</div>
          <div className="panel-scroll">
            <PanelContent id={panel} />
          </div>
        </aside>
        <Splitter dir="v" onDrag={(d) => setSideW(Math.max(220, Math.min(620, sideW + d)))} />
        <main className="center">
          {draft && (
            <div className="banner warn">
              <Icon name="history" size={14} /> Unsaved changes from {new Date(draft.savedAt).toLocaleString()} were found on this computer (newer than the saved project).
              <Btn small kind="primary" onClick={restoreDraft}>Restore them</Btn>
              <Btn small kind="ghost" onClick={discardDraft}>Discard</Btn>
            </div>
          )}
          {recovered && (
            <div className="banner info">
              <Icon name="history" size={14} /> This project was recovered from a backup because its script file was damaged. Check it and save.
              <Btn small kind="ghost" onClick={() => setState({ recovered: false })}>OK</Btn>
            </div>
          )}
          <CanvasView />
        </main>
        <Splitter dir="v" onDrag={(d) => setInspW(Math.max(260, Math.min(640, inspW - d)))} />
        <aside className="inspector">
          <Inspector />
        </aside>
      </div>
      <Splitter dir="h" onDrag={(d) => setTlH(Math.max(140, Math.min(window.innerHeight - 300, tlH - d)))} />
      <Timeline />
      {renderOpen && <RenderDialog />}
      {exportOpen && <ExportDialog />}
      {helpOpen && <HelpDialog />}
    </div>
  );
}

function PanelContent({ id }: { id: PanelId }) {
  switch (id) {
    case 'ai': return <AiPanel />;
    case 'scenes': return <ScenesPanel />;
    case 'text': return <AddPanel templates={TEXT_TEMPLATES} intro="Click to add at the playhead (below the last object). Tip: the T tool places handwriting where you click." />;
    case 'equations': return <AddPanel templates={EQUATION_TEMPLATES} intro="LaTeX equations, written progressively. Use 'parts' in the inspector to colour each piece." />;
    case 'drawings': return <AddPanel templates={DRAWING_TEMPLATES} intro="Arrows, lines, emphasis and board actions. Underline / circle / highlight / erase use the current selection." showPen />;
    case 'shapes': return <AddPanel templates={SHAPE_TEMPLATES} intro="Shapes drawn stroke by stroke. Or use the rectangle / circle tools on the canvas." />;
    case 'graphs': return <AddPanel templates={GRAPH_TEMPLATES} intro="Graphs, number lines, flowcharts and molecules. Edit functions, points and nodes in the inspector." />;
    case 'images': return <ImagesPanel />;
    case 'audio': return <AudioPanel />;
    case 'assets': return <AssetsPanel />;
    case 'templates': return <TemplatesPanel />;
    case 'youtube': return <YouTubePanel />;
    case 'settings': return <SettingsPanel />;
  }
}

/* ------------------------------------------------------------------ top bar */

function TopBar() {
  const project = useStore((s) => s.project)!;
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const playing = useStore((s) => s.playing);
  const playhead = useStore((s) => s.playhead);
  const duration = useStore((s) => s.script?.duration ?? 0);
  const [name, setName] = useState(project.name);
  useEffect(() => setName(project.name), [project.name]);

  const rename = async () => {
    const n = name.trim();
    if (!n || n === project.name) {
      setName(project.name);
      return;
    }
    try {
      const meta = await api.renameProject(project.id, n);
      setState({ project: { ...project, ...meta } });
      toast('Project renamed', 'success', 1500);
    } catch (e) {
      setName(project.name);
      toastError(e, 'Rename failed');
    }
  };

  return (
    <header className="topbar">
      <button className="brand" onClick={() => void closeProject()} title="Back to projects">
        <span className="logo"><Icon name="logo" size={18} /></span>
        <span className="brand-name">Step Teacher</span>
      </button>
      <Btn kind="ghost" small icon="back" onClick={() => void closeProject()} title="Back to projects">Projects</Btn>
      <input
        className="project-title"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => void rename()}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        title="Project name"
      />
      <SaveStatus />
      <div className="topbar-group">
        <Btn kind="ghost" icon="undo" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)" />
        <Btn kind="ghost" icon="redo" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Y / Ctrl+Shift+Z)" />
      </div>
      <div className="topbar-group transport">
        <Btn kind="ghost" icon="back" onClick={() => player.seek(0)} title="Go to start (Home)" />
        <Btn kind="accent" icon={playing ? 'pause' : 'play'} onClick={() => player.toggle()} title="Play / pause (Space)">{playing ? 'Pause' : 'Preview'}</Btn>
        <span className="timecode">{fmtTime(playhead, true)} / {fmtTime(duration, true)}</span>
      </div>
      <div className="spacer" />
      <Btn kind="ghost" icon="settings" onClick={() => setState({ exportDialog: true })} title="Export settings">Export settings</Btn>
      <Btn kind="primary" icon="render" onClick={() => setState({ renderDialog: { open: true } })} title="Render MP4">Render</Btn>
      <Btn kind="ghost" icon="keyboard" onClick={() => setState({ helpOpen: !getState().helpOpen })} title="Keyboard shortcuts (?)" />
    </header>
  );
}

function SaveStatus() {
  const status = useStore((s) => s.saveStatus);
  const errors = useStore((s) => s.saveErrors);
  const message = useStore((s) => s.saveMessage);
  const warnings = useStore((s) => s.saveWarnings);
  const [open, setOpen] = useState(false);
  const label: Record<string, string> = {
    saved: 'All changes saved', dirty: 'Unsaved changes…', saving: 'Saving…', invalid: `Not saved: ${errors.length} validation error${errors.length === 1 ? '' : 's'}`, error: 'Save failed - retrying',
  };
  return (
    <div className="save-wrap">
      <Btn
        kind="ghost"
        small
        icon="save"
        busy={status === 'saving'}
        onClick={() => {
          void saveNow().then(() => {
            const s = getState().saveStatus;
            if (s === 'saved') toast('Saved', 'success', 1200);
          });
        }}
        title="Save now (Ctrl+S)"
      >
        Save
      </Btn>
      <button className={`save-status ${status}`} onClick={() => setOpen(!open)} title="Save details">
        <span className="dot" /> {label[status]}
        {warnings.length > 0 && status === 'saved' && <span className="warn-count">{warnings.length} warning{warnings.length > 1 ? 's' : ''}</span>}
      </button>
      {open && (
        <div className="popover save-pop" onMouseLeave={() => setOpen(false)}>
          {status === 'invalid' && (
            <>
              <b>The backend rejected the script:</b>
              <ul className="issues">
                {errors.map((e, i) => <li key={i}><code>{e.path || '(script)'}</code> {e.message}</li>)}
              </ul>
              <p className="muted small">Fix the field in the inspector (or undo). Your edits are kept locally until it saves.</p>
            </>
          )}
          {status === 'error' && <p>{message}</p>}
          {warnings.length > 0 && (
            <>
              <b>Warnings</b>
              <ul className="issues">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </>
          )}
          {status === 'saved' && !warnings.length && <p>Everything is saved. The project autosaves ~1 s after each edit.</p>}
          {status === 'dirty' && <p>Changes will be saved automatically in a moment.</p>}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ shortcuts */

const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause preview'],
  ['Ctrl+Z', 'Undo'],
  ['Ctrl+Y / Ctrl+Shift+Z', 'Redo'],
  ['Ctrl+S', 'Save now'],
  ['Delete / Backspace', 'Delete selection'],
  ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy / cut / paste objects (paste at playhead)'],
  ['Ctrl+D', 'Duplicate selection'],
  ['Ctrl+A', 'Select all objects in the current scene'],
  ['Arrow keys', 'Nudge selection 1 px (Shift: 10 px)'],
  ['Alt+drag (timeline)', 'Duplicate while dragging'],
  ['Shift+click', 'Add to / remove from selection'],
  ['Double-click text', 'Edit text / LaTeX in place'],
  ['V P A L R C T', 'Tools: select, pen, arrow, line, rectangle, circle, handwriting'],
  ['Home / End', 'Go to start / end'],
  [', / .', 'Step one frame back / forward'],
  ['Escape', 'Deselect / back to select tool'],
  ['?', 'Show this help'],
];

function HelpDialog() {
  return (
    <div className="modal-back" onClick={() => setState({ helpOpen: false })}>
      <div className="modal small" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3><Icon name="keyboard" /> Keyboard shortcuts</h3>
          <Btn kind="ghost" icon="x" onClick={() => setState({ helpOpen: false })} />
        </div>
        <table className="shortcuts">
          <tbody>
            {SHORTCUTS.map(([k, d]) => (
              <tr key={k}><td><kbd>{k}</kbd></td><td>{d}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function useShortcuts() {
  const nudgeKey = useRef(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void saveNow();
        }
        return;
      }
      const s = getState();
      if (s.view !== 'editor' || !s.script) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ctrl && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
      if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); return; }
      if (ctrl && k === 's') { e.preventDefault(); void saveNow(); return; }
      if (ctrl && k === 'c') { e.preventDefault(); copySelection(); return; }
      if (ctrl && k === 'x') { e.preventDefault(); cutSelection(); return; }
      if (ctrl && k === 'v') { e.preventDefault(); pasteEvents(); return; }
      if (ctrl && k === 'd') { e.preventDefault(); duplicateEvents(s.selection); return; }
      if (ctrl && k === 'a') {
        e.preventDefault();
        const sc = s.script.scenes.find((x) => x.id === s.selectedSceneId) ?? s.script.scenes[0];
        if (sc) setState({ selection: sc.events.map((ev) => ev.id), selectedAudioId: null });
        return;
      }
      if (ctrl) return;
      if (e.key === ' ') { e.preventDefault(); player.toggle(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
      if (e.key === 'Escape') { setState({ selection: [], selectedAudioId: null, tool: 'select', helpOpen: false, pathCapture: null }); return; }
      if (e.key === 'Home') { player.seek(0); return; }
      if (e.key === 'End') { player.seek(s.script.duration); return; }
      if (e.key === ',') { player.seek(s.playhead - 1 / player.fps); return; }
      if (e.key === '.') { player.seek(s.playhead + 1 / player.fps); return; }
      if (e.key === '?') { setState({ helpOpen: !s.helpOpen }); return; }
      if (e.key.startsWith('Arrow') && s.selection.length) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const ids = s.selection.filter((id) => !locateEvent(s.script!, id)?.ev.locked);
        if (!nudgeKey.current) nudgeKey.current = Date.now();
        editEvents(ids, (ev) => translateEvent(ev, dx, dy), { coalesce: `nudge-${ids.join(',')}` });
        return;
      }
      const tool = TOOLS.find((t) => t.key.toLowerCase() === k);
      if (tool) setState({ tool: tool.id });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function Modal({ title, icon, children, onClose, wide }: { title: string; icon?: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`}>
        <div className="modal-head">
          <h3>{icon && <Icon name={icon} />} {title}</h3>
          <Btn kind="ghost" icon="x" onClick={onClose} />
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
