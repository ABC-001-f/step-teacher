// Tiny global store (useSyncExternalStore) holding the open project, the script, selection,
// playhead, undo history, save state and UI state. ALL script edits go through `applyEdit`.
import { useSyncExternalStore } from 'react';
import type { PlayerRef } from '@remotion/player';
import type { LessonEvent, Scene, Script } from '../shared/types';
import { iterEvents } from '../shared/types';
import { retimeScript } from '../shared/timing';
import { api, ApiError, errorMessage, saveScriptKeepalive, type ProjectMeta, type ValidationIssue } from './api';
import { locateEvent, toMillis } from './util';

export type Tool = 'select' | 'pen' | 'arrow' | 'line' | 'rect' | 'circle' | 'write';
export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'invalid' | 'error';
export type PanelId =
  | 'ai' | 'scenes' | 'text' | 'equations' | 'drawings' | 'shapes' | 'graphs' | 'images'
  | 'audio' | 'assets' | 'templates' | 'youtube' | 'settings';

export interface Toast { id: number; kind: 'info' | 'success' | 'error'; text: string }

export interface ExportSettings { width: number; height: number; fps: number; crf: number }

export interface DraftInfo { savedAt: number; script: Script }

export interface EditorState {
  view: 'home' | 'editor';
  project: ProjectMeta | null;
  script: Script | null;
  recovered: boolean;
  draft: DraftInfo | null;
  selection: string[];
  selectedSceneId: string | null;
  selectedAudioId: string | null;
  playhead: number;
  playing: boolean;
  tool: Tool;
  penColor: string;
  panel: PanelId;
  past: Script[];
  future: Script[];
  saveStatus: SaveStatus;
  saveErrors: ValidationIssue[];
  saveMessage: string;
  saveWarnings: string[];
  lastSavedAt: number;
  toasts: Toast[];
  exportSettings: ExportSettings;
  renderDialog: { open: boolean; preset?: Partial<ExportSettings> & { kind?: 'video' | 'still'; autoStart?: boolean } };
  exportDialog: boolean;
  helpOpen: boolean;
  backendOnline: boolean | null;
  timelineZoom: number; // px per second
  /** Canvas pen records a followPath for this effect instead of creating a freehand event. */
  pathCapture: { eventId: string; index: number } | null;
}

const defaultExport: ExportSettings = { width: 1920, height: 1080, fps: 30, crf: 18 };

let state: EditorState = {
  view: 'home',
  project: null,
  script: null,
  recovered: false,
  draft: null,
  selection: [],
  selectedSceneId: null,
  selectedAudioId: null,
  playhead: 0,
  playing: false,
  tool: 'select',
  penColor: 'yellow',
  panel: 'scenes',
  past: [],
  future: [],
  saveStatus: 'saved',
  saveErrors: [],
  saveMessage: '',
  saveWarnings: [],
  lastSavedAt: 0,
  toasts: [],
  exportSettings: defaultExport,
  renderDialog: { open: false },
  exportDialog: false,
  helpOpen: false,
  backendOnline: null,
  timelineZoom: 60,
  pathCapture: null,
};

const listeners = new Set<() => void>();

export function getState(): EditorState {
  return state;
}

export function setState(patch: Partial<EditorState> | ((s: EditorState) => Partial<EditorState>)): void {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Subscribe to a slice. The selector must return a stable value (state field or primitive). */
export function useStore<T>(selector: (s: EditorState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

/** Current script, asserting a project is open (editor components only). */
export function useScript(): Script {
  return useStore((s) => s.script) as Script;
}

/* ------------------------------------------------------------------ toasts */

let toastId = 1;
export function toast(text: string, kind: Toast['kind'] = 'info', ms = kind === 'error' ? 7000 : 3200): void {
  const id = toastId++;
  setState((s) => ({ toasts: [...s.toasts, { id, kind, text }] }));
  setTimeout(() => dismissToast(id), ms);
}
export function dismissToast(id: number): void {
  setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}
export function toastError(e: unknown, prefix = ''): void {
  toast(prefix ? `${prefix}: ${errorMessage(e)}` : errorMessage(e), 'error');
}

/* ------------------------------------------------------------------ editing */

export interface EditOptions {
  /** Event ids touched by the edit: they get `edited: true` (unless markEdited is false). */
  touched?: string[];
  /** Event ids moved in time by the user: they get `sync: "manual"`. */
  manual?: string[];
  /** Scene ids touched (scene.edited = true). */
  scenes?: string[];
  markEdited?: boolean;
  /** Rapid edits with the same key (within 1 s) share one undo step (drags, typing). */
  coalesce?: string;
}

const HISTORY_CAP = 150;
let lastCoalesce: { key: string; time: number } | null = null;
let editVersion = 0;
let savedVersion = 0;

/** Clone the script, apply `mutator`, mark edited, retime, push undo, autosave. */
export function applyEdit(mutator: (draft: Script) => void, opts: EditOptions = {}): void {
  const cur = state.script;
  if (!cur) return;
  const draft = structuredClone(cur);
  mutator(draft);
  const mark = opts.markEdited !== false;
  if (mark && opts.touched) {
    for (const id of opts.touched) {
      const loc = locateEvent(draft, id);
      if (loc) loc.ev.edited = true;
    }
  }
  if (opts.manual) {
    for (const id of opts.manual) {
      const loc = locateEvent(draft, id);
      if (loc) {
        loc.ev.sync = 'manual';
        if (mark) loc.ev.edited = true;
      }
    }
  }
  if (opts.scenes) for (const sid of opts.scenes) {
    const sc = draft.scenes.find((s) => s.id === sid);
    if (sc && mark) sc.edited = true;
  }
  const next = retimeScript(draft);
  const now = Date.now();
  const coalesce = !!opts.coalesce && !!lastCoalesce && lastCoalesce.key === opts.coalesce && now - lastCoalesce.time < 1000;
  lastCoalesce = opts.coalesce ? { key: opts.coalesce, time: now } : null;
  const past = coalesce ? state.past : [...state.past, cur].slice(-HISTORY_CAP);
  commitScript(next, past, []);
}

function commitScript(next: Script, past: Script[], future: Script[]): void {
  editVersion++;
  const valid = new Set<string>();
  for (const s of next.scenes) for (const ev of iterEvents(s.events)) valid.add(ev.id);
  const selection = state.selection.filter((id) => valid.has(id));
  const selectedSceneId = state.selectedSceneId && next.scenes.some((s) => s.id === state.selectedSceneId) ? state.selectedSceneId : null;
  const selectedAudioId = state.selectedAudioId && next.audioTracks.some((a) => a.id === state.selectedAudioId) ? state.selectedAudioId : null;
  setState({
    script: next,
    past,
    future,
    selection: selection.length === state.selection.length ? state.selection : selection,
    selectedSceneId,
    selectedAudioId,
    saveStatus: state.saveStatus === 'saving' ? 'saving' : 'dirty',
  });
  scheduleDraft();
  scheduleSave();
}

/** Edit the events with the given ids (each mutated in place on the draft) and mark them edited. */
export function editEvents(ids: string[], fn: (ev: LessonEvent, scene: Scene, draft: Script) => void, opts: Omit<EditOptions, 'touched'> = {}): void {
  applyEdit((d) => {
    for (const id of ids) {
      const loc = locateEvent(d, id);
      if (loc) fn(loc.ev, loc.scene, d);
    }
  }, { ...opts, touched: ids });
}

export function editEvent<T extends LessonEvent = LessonEvent>(id: string, fn: (ev: T, scene: Scene, draft: Script) => void, opts: Omit<EditOptions, 'touched'> = {}): void {
  editEvents([id], (ev, sc, d) => fn(ev as T, sc, d), opts);
}

export function editScene(id: string, fn: (scene: Scene, draft: Script) => void, opts: Omit<EditOptions, 'scenes'> = {}): void {
  applyEdit((d) => {
    const sc = d.scenes.find((s) => s.id === id);
    if (sc) fn(sc, d);
  }, { ...opts, scenes: [id] });
}

/** Replace the whole script with one coming from the server (already saved there). */
export function setServerScript(script: Script, pushHistory = true): void {
  const cur = state.script;
  const past = pushHistory && cur ? [...state.past, cur].slice(-HISTORY_CAP) : state.past;
  const next = retimeScript(script);
  commitScript(next, past, pushHistory ? [] : state.future);
  // The server already has it: mark as saved.
  if (saveTimer) clearTimeout(saveTimer);
  savedVersion = editVersion;
  clearDraft();
  setState({ saveStatus: 'saved', saveErrors: [], lastSavedAt: Date.now() });
}

export function undo(): void {
  const { past, future, script } = state;
  if (!past.length || !script) return;
  const prev = past[past.length - 1];
  lastCoalesce = null;
  commitScript(prev, past.slice(0, -1), [script, ...future].slice(0, HISTORY_CAP));
}

export function redo(): void {
  const { past, future, script } = state;
  if (!future.length || !script) return;
  lastCoalesce = null;
  commitScript(future[0], [...past, script].slice(-HISTORY_CAP), future.slice(1));
}

/* ------------------------------------------------------------------ selection */

export function select(ids: string[], opts: { additive?: boolean; toggle?: boolean } = {}): void {
  let sel = ids;
  if (opts.toggle) {
    const cur = new Set(state.selection);
    for (const id of ids) {
      if (cur.has(id)) cur.delete(id);
      else cur.add(id);
    }
    sel = [...cur];
  } else if (opts.additive) {
    sel = [...new Set([...state.selection, ...ids])];
  }
  const firstScene = sel.length && state.script ? locateEvent(state.script, sel[0])?.scene.id ?? null : null;
  setState({ selection: sel, selectedAudioId: null, selectedSceneId: firstScene ?? state.selectedSceneId });
}

export function selectScene(id: string | null): void {
  setState({ selectedSceneId: id, selection: [], selectedAudioId: null });
}

export function selectAudio(id: string | null): void {
  setState({ selectedAudioId: id, selection: [] });
}

/* ------------------------------------------------------------------ save / drafts */

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let draftTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let saveChain: Promise<void> = Promise.resolve();

const draftKey = (id: string) => `stepteacher.draft.${id}`;

function scheduleSave(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void saveNow(), 800);
}

function scheduleDraft(): void {
  if (draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(writeDraft, 300);
}

function writeDraft(): void {
  const { project, script } = state;
  if (!project || !script || editVersion === savedVersion) return;
  try {
    localStorage.setItem(draftKey(project.id), JSON.stringify({ savedAt: Date.now(), script }));
  } catch {
    /* quota exceeded: ignore */
  }
}

function clearDraft(): void {
  const { project } = state;
  if (!project) return;
  try {
    localStorage.removeItem(draftKey(project.id));
  } catch {
    /* ignore */
  }
}

export function readDraft(projectId: string): DraftInfo | null {
  try {
    const raw = localStorage.getItem(draftKey(projectId));
    if (!raw) return null;
    const d = JSON.parse(raw) as DraftInfo;
    if (!d || !d.script || !Array.isArray(d.script.scenes)) return null;
    return d;
  } catch {
    return null;
  }
}

export function discardDraft(): void {
  clearDraft();
  setState({ draft: null });
}

export function restoreDraft(): void {
  const d = state.draft;
  if (!d) return;
  applyEdit((draft) => {
    Object.assign(draft, structuredClone(d.script));
  }, { markEdited: false });
  setState({ draft: null });
  toast('Unsaved changes restored', 'success');
}

/** Save now (also used by the Save button); resolves when the save chain is done. */
export function saveNow(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  saveChain = saveChain.then(doSave, doSave);
  return saveChain;
}

/** Ensure the server has the latest script before a server-side operation. Throws on failure. */
export async function flushSave(): Promise<void> {
  await saveNow();
  if (editVersion !== savedVersion) {
    const st = state.saveStatus;
    throw new Error(st === 'invalid' ? 'The script has validation errors - fix them first (see the save status).' : state.saveMessage || 'Could not save the project.');
  }
}

async function doSave(): Promise<void> {
  const { project, script } = state;
  if (!project || !script) return;
  if (editVersion === savedVersion) {
    if (state.saveStatus !== 'saved') setState({ saveStatus: 'saved' });
    return;
  }
  const v = editVersion;
  const pid = project.id;
  setState({ saveStatus: 'saving' });
  try {
    const res = await api.saveScript(pid, script);
    if (state.project?.id !== pid) return;
    savedVersion = v;
    if (retryTimer) clearTimeout(retryTimer);
    if (editVersion === v) {
      // Adopt the server's normalised copy (e.g. localized image URLs) without an undo step.
      const next = retimeScript(res.script);
      setState({ script: next, saveStatus: 'saved', saveErrors: [], saveWarnings: res.warnings ?? [], saveMessage: '', lastSavedAt: Date.now() });
      clearDraft();
    } else {
      setState({ saveStatus: 'dirty', saveErrors: [], saveWarnings: res.warnings ?? [], lastSavedAt: Date.now() });
      scheduleSave();
    }
    setState({ backendOnline: true });
  } catch (e) {
    if (state.project?.id !== pid) return;
    if (e instanceof ApiError && e.status === 422) {
      const d = e.detail as { errors?: ValidationIssue[] } | ValidationIssue[] | undefined;
      const errors: ValidationIssue[] = Array.isArray(d)
        ? d.map((x) => {
            const o = x as unknown as { loc?: unknown[]; msg?: string; path?: string; message?: string };
            return { path: o.path ?? (o.loc ?? []).join('.'), message: o.message ?? o.msg ?? '' };
          })
        : d?.errors ?? [{ path: '', message: e.message }];
      setState({ saveStatus: 'invalid', saveErrors: errors, saveMessage: e.message });
    } else {
      setState({ saveStatus: 'error', saveMessage: errorMessage(e), backendOnline: e instanceof ApiError && e.status === 0 ? false : state.backendOnline });
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(() => void saveNow(), 5000);
    }
  }
}

export function hasUnsavedChanges(): boolean {
  return editVersion !== savedVersion;
}

window.addEventListener('beforeunload', (e) => {
  if (!hasUnsavedChanges()) return;
  writeDraft();
  const { project, script } = state;
  if (project && script) saveScriptKeepalive(project.id, script);
  e.preventDefault();
});

/* ------------------------------------------------------------------ open / close project */

const exportKey = (id: string) => `stepteacher.export.${id}`;

export function openProject(meta: ProjectMeta, script: Script, recovered: boolean): void {
  if (saveTimer) clearTimeout(saveTimer);
  editVersion = 0;
  savedVersion = 0;
  lastCoalesce = null;
  const draft = readDraft(meta.id);
  let useDraft: DraftInfo | null = null;
  if (draft && draft.savedAt > toMillis(meta.updated) + 1500 && JSON.stringify(draft.script.scenes) !== JSON.stringify(script.scenes)) {
    useDraft = draft;
  } else if (draft) {
    try {
      localStorage.removeItem(draftKey(meta.id));
    } catch {
      /* ignore */
    }
  }
  let exportSettings = { ...defaultExport, width: script.canvas.width, height: script.canvas.height, fps: script.canvas.fps };
  try {
    const raw = localStorage.getItem(exportKey(meta.id));
    if (raw) exportSettings = { ...exportSettings, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  setState({
    view: 'editor',
    project: meta,
    script: retimeScript(script),
    recovered,
    draft: useDraft,
    selection: [],
    selectedSceneId: script.scenes[0]?.id ?? null,
    selectedAudioId: null,
    playhead: 0,
    playing: false,
    past: [],
    future: [],
    saveStatus: 'saved',
    saveErrors: [],
    saveWarnings: [],
    saveMessage: '',
    exportSettings,
    renderDialog: { open: false },
    tool: 'select',
  });
}

export function setExportSettings(p: Partial<ExportSettings>): void {
  const next = { ...state.exportSettings, ...p };
  setState({ exportSettings: next });
  if (state.project) {
    try {
      localStorage.setItem(exportKey(state.project.id), JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }
}

export async function closeProject(): Promise<void> {
  if (hasUnsavedChanges()) {
    try {
      await flushSave();
    } catch (e) {
      writeDraft();
      if (!confirm(`${errorMessage(e)}\n\nLeave anyway? Your changes are kept as a local draft and offered next time you open the project.`)) return;
    }
  }
  player.pause();
  setState({ view: 'home', project: null, script: null, selection: [], past: [], future: [], draft: null });
}

/* ------------------------------------------------------------------ player controller */

class PlayerController {
  ref: PlayerRef | null = null;
  fps = 30;
  rangeEnd: number | null = null;

  attach(ref: PlayerRef | null, fps: number) {
    this.ref = ref;
    this.fps = fps;
  }
  seek(t: number) {
    const dur = state.script?.duration ?? 0;
    const tt = Math.max(0, Math.min(t, Math.max(0, dur - 1 / this.fps)));
    setState({ playhead: tt });
    this.ref?.seekTo(Math.round(tt * this.fps));
  }
  play() {
    this.ref?.play();
  }
  pause() {
    this.rangeEnd = null;
    this.ref?.pause();
  }
  toggle() {
    if (!this.ref) return;
    if (this.ref.isPlaying()) this.pause();
    else this.play();
  }
  playRange(from: number, to: number) {
    this.seek(from);
    this.rangeEnd = to;
    setTimeout(() => this.ref?.play(), 30);
  }
  onFrame(frame: number) {
    const t = frame / this.fps;
    if (this.rangeEnd != null && t >= this.rangeEnd - 0.5 / this.fps) {
      this.rangeEnd = null;
      this.ref?.pause();
    }
    if (Math.abs(t - state.playhead) > 1e-4) setState({ playhead: t });
  }
}

export const player = new PlayerController();

/* ------------------------------------------------------------------ event clipboard */

let eventClipboard: LessonEvent[] = [];
export function setEventClipboard(evs: LessonEvent[]): void {
  eventClipboard = structuredClone(evs);
}
export function getEventClipboard(): LessonEvent[] {
  return eventClipboard;
}
