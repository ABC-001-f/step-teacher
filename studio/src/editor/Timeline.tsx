// Timeline: ruler, scene bands, playhead, tracks of event bars (drag to move / resize),
// narration segments, background audio and SFX tracks, context menu.
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { AudioTrack, EventType, LessonEvent, Script } from '../shared/types';
import { resolveColor } from '../shared/types';
import { narrationLength, sceneOffsets } from '../shared/timing';
import {
  applyEdit, editEvents, flushSave, getState, player, select, selectAudio, selectScene, setServerScript, setState,
  toast, toastError, useStore,
} from './store';
import { copySelection, deleteSelection, duplicateEvents, moveEventsToScene, pasteEvents, setSync } from './actions';
import { api } from './api';
import { allEventIds, cloneEventsWithNewIds, clamp, eventTitle, fmtTime, locateEvent, r3 } from './util';
import { Icon } from './icons';
import { PHASE_COLORS, effectLabel, effectPhase, effectStart } from './effectsUtil';

const LABEL_W = 150;
const ROW_H = 24;

interface TrackDef { id: string; label: string; types: EventType[]; color: string }
const TRACKS: TrackDef[] = [
  { id: 'text', label: 'Written text', types: ['write', 'text'], color: '#e6e6e6' },
  { id: 'equation', label: 'Equations', types: ['equation'], color: '#fcd34d' },
  { id: 'drawing', label: 'Drawings', types: ['arrow', 'line', 'freehand', 'underline', 'circle', 'highlight', 'erase', 'transition', 'move', 'scale', 'fade'], color: '#60a5fa' },
  { id: 'shape', label: 'Shapes', types: ['rectangle'], color: '#22d3ee' },
  { id: 'graph', label: 'Graphs & diagrams', types: ['graph', 'diagram'], color: '#4ade80' },
  { id: 'image', label: 'Images', types: ['image'], color: '#f472b6' },
  { id: 'other', label: 'Pauses & groups', types: ['pause', 'narration', 'group'], color: '#9ca3af' },
];

interface Bar { id: string; start: number; dur: number; lane: number; label: string; color: string; ev: LessonEvent; sceneId: string; fx: { t: number; color: string; title: string }[] }
interface NarBar { id: string; start: number; dur: number; lane: number; text: string; status: 'missing' | 'stale' | 'ready' | 'imported' }
interface AudBar { id: string; start: number; dur: number; lane: number; label: string; track: AudioTrack }

type BarDrag =
  | { kind: 'event'; ids: string[]; orig: Record<string, number>; x0: number; mode: 'move' | 'resize'; key: string; moved: boolean; clickId: string; shift: boolean }
  | { kind: 'narration'; id: string; orig: number; x0: number; key: string; moved: boolean }
  | { kind: 'audio'; id: string; orig: number; origDur: number; x0: number; mode: 'move' | 'resize'; key: string; moved: boolean };

type Menu = { x: number; y: number; kind: 'event' | 'narration' | 'audio'; id: string };

function lanes<T extends { start: number; dur: number; lane: number }>(items: T[]): number {
  items.sort((a, b) => a.start - b.start);
  const ends: number[] = [];
  for (const it of items) {
    let lane = ends.findIndex((e) => e <= it.start + 1e-6);
    if (lane < 0) {
      lane = ends.length;
      ends.push(0);
    }
    ends[lane] = it.start + Math.max(it.dur, 0.12);
    it.lane = lane;
  }
  return Math.max(1, ends.length);
}

export function narrationStatus(ev: LessonEvent): NarBar['status'] {
  const n = ev.narration;
  if (!n || !n.audio) return 'missing';
  if (n.imported) return 'imported';
  if (!n.sourceHash) return 'stale';
  return 'ready';
}

export function Timeline() {
  const script = useStore((s) => s.script) as Script;
  const selection = useStore((s) => s.selection);
  const selectedSceneId = useStore((s) => s.selectedSceneId);
  const selectedAudioId = useStore((s) => s.selectedAudioId);
  const pps = useStore((s) => s.timelineZoom);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<BarDrag | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);

  const offsets = useMemo(() => sceneOffsets(script), [script]);
  const duration = script.duration;

  const model = useMemo(() => {
    const byTrack = new Map<string, Bar[]>(TRACKS.map((t) => [t.id, []]));
    const nar: NarBar[] = [];
    const rate = script.defaults.rate;
    for (const sc of script.scenes) {
      const off = offsets[sc.id] ?? 0;
      for (const ev of sc.events) {
        const tr = TRACKS.find((t) => t.types.includes(ev.type)) ?? TRACKS[TRACKS.length - 1];
        const col = ['write', 'text', 'equation', 'arrow', 'line', 'freehand', 'rectangle', 'circle', 'underline', 'highlight'].includes(ev.type)
          ? resolveColor(ev.color, script.palette)
          : tr.color;
        const fx = (ev.effects ?? []).filter((f) => f.enabled !== false).map((f) => {
          const ph = effectPhase(f);
          const t0 = effectStart(f, ev, sc);
          return { t: t0 - ev.start, color: PHASE_COLORS[ph], title: `${effectLabel(f.type)} (${ph}) at ${t0.toFixed(2)}s` };
        });
        byTrack.get(tr.id)!.push({ id: ev.id, start: off + ev.start, dur: ev.duration, lane: 0, label: eventTitle(ev), color: col, ev, sceneId: sc.id, fx });
        const kids = ev.type === 'group' ? [ev, ...ev.children.map((c) => ({ ...c, start: ev.start + c.start }))] : [ev];
        for (const k of kids) {
          if (k.narration && k.narration.text.trim()) {
            nar.push({
              id: k.id, start: off + k.start + (k.narration.offset ?? 0), dur: narrationLength(k, rate), lane: 0,
              text: k.narration.text, status: narrationStatus(k),
            });
          }
        }
      }
    }
    const trackLanes = new Map<string, number>();
    for (const [id, bars] of byTrack) trackLanes.set(id, lanes(bars));
    const narLanes = lanes(nar);
    const music: AudBar[] = [];
    const sfx: AudBar[] = [];
    for (const a of script.audioTracks) {
      const dur = a.duration ?? Math.max(0.5, duration - a.start);
      (a.kind === 'music' ? music : sfx).push({ id: a.id, start: a.start, dur, lane: 0, label: a.src.split('/').pop() ?? a.src, track: a });
    }
    return { byTrack, trackLanes, nar, narLanes, music, musicLanes: lanes(music), sfx, sfxLanes: lanes(sfx) };
  }, [script, offsets, duration]);

  const contentW = Math.max(duration + 10, 30) * pps;

  /* ---------------------------------------------------------------- zoom */

  const fit = () => {
    const w = (scrollRef.current?.clientWidth ?? 800) - LABEL_W - 30;
    setState({ timelineZoom: clamp(w / Math.max(1, duration), 4, 400) });
  };
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const z = getState().timelineZoom;
      setState({ timelineZoom: clamp(z * (e.deltaY < 0 ? 1.15 : 1 / 1.15), 4, 400) });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  /* ---------------------------------------------------------------- scrubbing */

  const timeAt = (clientX: number) => {
    const el = scrollRef.current!;
    const r = el.getBoundingClientRect();
    return Math.max(0, (clientX - r.left - LABEL_W + el.scrollLeft) / pps);
  };
  const startScrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    player.pause();
    player.seek(timeAt(e.clientX));
    const move = (ev: PointerEvent) => player.seek(timeAt(ev.clientX));
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  /* ---------------------------------------------------------------- bar dragging */

  const onEventDown = (e: React.PointerEvent, bar: Bar) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const resize = e.clientX > rect.right - 7;
    let ids = selection.includes(bar.id) && !e.shiftKey ? selection : [bar.id];
    if (e.altKey && !resize) {
      ids = duplicateEvents(ids, { x: 0, y: 0 });
      if (!ids.length) return;
    }
    const s = getState().script!;
    const orig: Record<string, number> = {};
    for (const id of ids) {
      const ev = locateEvent(s, id)?.ev;
      if (ev) orig[id] = resize ? ev.duration : ev.start;
    }
    const locked = ids.some((id) => locateEvent(s, id)?.ev.locked);
    if (locked) {
      select([bar.id]);
      return;
    }
    setDrag({ kind: 'event', ids, orig, x0: e.clientX, mode: resize ? 'resize' : 'move', key: `tl-${Date.now()}`, moved: e.altKey, clickId: bar.id, shift: e.shiftKey });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const dx = e.clientX - drag.x0;
    if (!drag.moved && Math.abs(dx) < 3) return;
    const dt = dx / pps;
    if (drag.kind === 'event') {
      if (drag.mode === 'move') {
        editEvents(drag.ids, (ev) => {
          ev.start = r3(Math.max(0, (drag.orig[ev.id] ?? ev.start) + dt));
        }, { manual: drag.ids, coalesce: drag.key });
      } else {
        editEvents(drag.ids, (ev) => {
          ev.duration = r3(clamp((drag.orig[ev.id] ?? ev.duration) + dt, 0.05, 600));
          ev.fitToNarration = false;
        }, { coalesce: drag.key });
      }
    } else if (drag.kind === 'narration') {
      editEvents([drag.id], (ev) => {
        if (ev.narration) ev.narration.offset = r3(clamp(drag.orig + dt, -30, 60));
      }, { coalesce: drag.key });
    } else if (drag.kind === 'audio') {
      applyEdit((d) => {
        const a = d.audioTracks.find((x) => x.id === drag.id);
        if (!a) return;
        if (drag.mode === 'move') a.start = r3(Math.max(0, drag.orig + dt));
        else a.duration = r3(Math.max(0.1, drag.origDur + dt));
      }, { coalesce: drag.key });
    }
    if (!drag.moved) setDrag({ ...drag, moved: true });
  };

  const onPointerUp = () => {
    const d = drag;
    setDrag(null);
    if (!d || d.moved) return;
    // plain click
    if (d.kind === 'event') {
      if (d.shift) select([d.clickId], { toggle: true });
      else {
        select([d.clickId]);
        const s = getState().script!;
        const loc = locateEvent(s, d.clickId);
        if (loc) player.seek((sceneOffsets(s)[loc.scene.id] ?? 0) + loc.ev.start + Math.min(loc.ev.duration, 0.4));
      }
    } else if (d.kind === 'narration') {
      select([d.id]);
    } else if (d.kind === 'audio') {
      selectAudio(d.id);
    }
  };

  const openMenu = (e: React.MouseEvent, kind: Menu['kind'], id: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (kind === 'audio') selectAudio(id);
    else if (!selection.includes(id)) select([id]);
    setMenu({ x: e.clientX, y: e.clientY, kind, id });
  };

  /* ---------------------------------------------------------------- render */

  const row = (label: string, nLanes: number, children: React.ReactNode, cls = '') => (
    <div key={label} className={`tl-row ${cls}`} style={{ height: nLanes * ROW_H + 6 }}>
      <div className="tl-label">{label}</div>
      <div className="tl-lane" style={{ width: contentW }} onPointerDown={(e) => { startScrub(e); if (!e.shiftKey) setState({ selection: [], selectedAudioId: null }); }}>
        {children}
      </div>
    </div>
  );

  const sel = new Set(selection);

  return (
    <div className="timeline" onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
      <div className="tl-toolbar">
        <span className="tl-title"><Icon name="scenes" size={14} /> Timeline</span>
        <span className="muted small">{script.scenes.length} scenes · {fmtTime(duration, true)}</span>
        <div className="spacer" />
        <span className="muted small">Drag bars to move (sets sync = manual) · drag right edge to change duration · Alt+drag duplicates · right-click for more</span>
        <button className="tool-btn" title="Zoom out" onClick={() => setState({ timelineZoom: clamp(pps / 1.4, 4, 400) })}><Icon name="zoomout" size={15} /></button>
        <input type="range" min={Math.log(4)} max={Math.log(400)} step={0.01} value={Math.log(pps)} onChange={(e) => setState({ timelineZoom: Math.exp(Number(e.target.value)) })} title="Timeline zoom (Ctrl+wheel)" />
        <button className="tool-btn" title="Zoom in" onClick={() => setState({ timelineZoom: clamp(pps * 1.4, 4, 400) })}><Icon name="zoomin" size={15} /></button>
        <button className="tool-btn wide" title="Fit whole lesson" onClick={fit}><Icon name="fit" size={14} /> Fit</button>
      </div>
      <div className="tl-scroll" ref={scrollRef}>
        <div className="tl-content" style={{ width: contentW + LABEL_W }}>
          <div className="tl-row tl-ruler-row">
            <div className="tl-label corner"><TimeReadout /></div>
            <div className="tl-ruler" style={{ width: contentW }} onPointerDown={startScrub}>
              <Ruler pps={pps} width={contentW} />
            </div>
          </div>
          <div className="tl-row tl-scenes-row">
            <div className="tl-label">Scenes</div>
            <div className="tl-lane" style={{ width: contentW }} onPointerDown={startScrub}>
              {script.scenes.map((sc, i) => (
                <div
                  key={sc.id}
                  className={`tl-scene${selectedSceneId === sc.id && !selection.length ? ' on' : ''}${i % 2 ? ' alt' : ''}`}
                  style={{ left: (offsets[sc.id] ?? 0) * pps, width: Math.max(2, sc.duration * pps - 1) }}
                  title={`${sc.title || sc.id} · ${fmtTime(sc.duration, true)}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    selectScene(sc.id);
                    player.seek((offsets[sc.id] ?? 0) + 0.001);
                  }}
                  onDoubleClick={() => setState({ panel: 'scenes' })}
                >
                  <span>{i + 1}. {sc.title || sc.id}</span>
                </div>
              ))}
            </div>
          </div>
          {TRACKS.map((t) =>
            row(t.label, model.trackLanes.get(t.id) ?? 1, (model.byTrack.get(t.id) ?? []).map((b) => (
              <EventBar key={b.id} bar={b} pps={pps} selected={sel.has(b.id)} onDown={onEventDown} onMenu={openMenu} />
            ))),
          )}
          {row('Narration', model.narLanes, model.nar.map((n) => (
            <div
              key={n.id}
              className={`tl-bar nar ${n.status}${sel.has(n.id) ? ' sel' : ''}`}
              style={{ left: n.start * pps, width: Math.max(4, n.dur * pps), top: n.lane * ROW_H + 3 }}
              title={`${n.text}\n(${n.status}${n.status === 'missing' ? ' - estimated length, generate audio in Audio & Narration' : ''}) · ${n.dur.toFixed(2)} s · drag to change the narration offset`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                const ev = locateEvent(getState().script!, n.id)?.ev;
                setDrag({ kind: 'narration', id: n.id, orig: ev?.narration?.offset ?? 0, x0: e.clientX, key: `nar-${Date.now()}`, moved: false });
              }}
              onContextMenu={(e) => openMenu(e, 'narration', n.id)}
            >
              <Icon name="mic" size={11} /> <span>{n.text}</span>
            </div>
          )), 'nar-row')}
          {(['music', 'sfx'] as const).map((kind) =>
            row(kind === 'music' ? 'Background audio' : 'Sound effects', kind === 'music' ? model.musicLanes : model.sfxLanes, (kind === 'music' ? model.music : model.sfx).map((a) => (
              <div
                key={a.id}
                className={`tl-bar audio ${kind}${selectedAudioId === a.id ? ' sel' : ''}`}
                style={{ left: a.start * pps, width: Math.max(4, a.dur * pps), top: a.lane * ROW_H + 3 }}
                title={`${a.label} · volume ${Math.round(a.track.volume * 100)}%${a.track.loop ? ' · loop' : ''}`}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  const resize = e.clientX > rect.right - 7;
                  setDrag({ kind: 'audio', id: a.id, orig: a.track.start, origDur: a.dur, x0: e.clientX, mode: resize ? 'resize' : 'move', key: `aud-${Date.now()}`, moved: false });
                }}
                onContextMenu={(e) => openMenu(e, 'audio', a.id)}
              >
                <Icon name="speaker" size={11} /> <span>{a.label}</span>
                <i className="resize-grip" />
              </div>
            ))),
          )}
          <PlayheadLine pps={pps} scrollRef={scrollRef} />
        </div>
      </div>
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

const EventBar = memo(function EventBar({ bar, pps, selected, onDown, onMenu }: {
  bar: Bar; pps: number; selected: boolean;
  onDown: (e: React.PointerEvent, b: Bar) => void; onMenu: (e: React.MouseEvent, k: 'event', id: string) => void;
}) {
  const ev = bar.ev;
  return (
    <div
      className={`tl-bar ev t-${ev.type}${selected ? ' sel' : ''}${ev.locked ? ' locked' : ''}${ev.edited ? ' edited' : ''}`}
      style={{ left: bar.start * pps, width: Math.max(6, bar.dur * pps), top: bar.lane * ROW_H + 3, ['--bar' as string]: bar.color }}
      title={`${bar.label}\n${ev.type} · ${ev.id} · start ${fmtTime(bar.start, true)} · ${bar.dur.toFixed(2)} s · sync ${ev.sync}${ev.locked ? ' · locked' : ''}`}
      onPointerDown={(e) => onDown(e, bar)}
      onContextMenu={(e) => onMenu(e, 'event', bar.id)}
    >
      <span className="sync-dot" data-sync={ev.sync} />
      <span className="bar-label">{bar.label}</span>
      {bar.fx.map((f, i) => (
        <i key={i} className="fx-marker" style={{ left: Math.max(0, f.t * pps) - 4, background: f.color }} title={f.title} />
      ))}
      <i className="resize-grip" />
    </div>
  );
});

function TimeReadout() {
  const t = useStore((s) => s.playhead);
  return <span className="timecode small">{fmtTime(t, true)}</span>;
}

function Ruler({ pps, width }: { pps: number; width: number }) {
  const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const major = steps.find((s) => s * pps >= 70) ?? 600;
  const minor = major / (major >= 1 && major % 5 === 0 ? 5 : 2);
  const ticks: React.ReactNode[] = [];
  const total = width / pps;
  for (let t = 0, i = 0; t <= total && i < 5000; t = r3(t + minor), i++) {
    const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
    ticks.push(
      <div key={i} className={`tick${isMajor ? ' major' : ''}`} style={{ left: t * pps }}>
        {isMajor && <span>{fmtTime(t, major < 1)}</span>}
      </div>,
    );
  }
  return <>{ticks}</>;
}

function PlayheadLine({ pps, scrollRef }: { pps: number; scrollRef: React.RefObject<HTMLDivElement | null> }) {
  const t = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const x = LABEL_W + t * pps;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !playing) return;
    const vis0 = el.scrollLeft + LABEL_W;
    const vis1 = el.scrollLeft + el.clientWidth - 40;
    if (x < vis0 || x > vis1) el.scrollLeft = Math.max(0, x - LABEL_W - 60);
  }, [x, playing, scrollRef]);
  return <div className="tl-playhead" style={{ left: x }}><i /></div>;
}

function ContextMenu({ menu, onClose }: { menu: Menu; onClose: () => void }) {
  const script = useStore((s) => s.script) as Script;
  const selection = useStore((s) => s.selection);
  const project = useStore((s) => s.project)!;
  useEffect(() => {
    const close = () => onClose();
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
    };
  }, [onClose]);
  const ids = menu.kind === 'audio' ? [] : selection.includes(menu.id) ? selection : [menu.id];
  const ev = menu.kind !== 'audio' ? locateEvent(script, menu.id)?.ev : null;
  const sceneId = ev ? locateEvent(script, menu.id)?.scene.id : null;
  const item = (label: string, fn: () => void, icon?: string, disabled?: boolean) => (
    <button className="menu-item" disabled={disabled} onPointerDown={(e) => e.stopPropagation()} onClick={() => { onClose(); fn(); }}>
      {icon ? <Icon name={icon} size={13} /> : <span className="ico-space" />} {label}
    </button>
  );
  const genNarration = async (force: boolean) => {
    try {
      await flushSave();
      toast('Generating narration…');
      const res = await api.generateNarration(project.id, [menu.id], force);
      setServerScript(res.script);
      if (res.failed.length) toast(`Narration failed: ${res.failed[0].error}`, 'error');
      else toast(`Narration ready (${res.generated} generated)`, 'success');
    } catch (e) {
      toastError(e, 'Narration');
    }
  };
  const style: React.CSSProperties = { left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y, window.innerHeight - 380) };
  return (
    <div className="context-menu" style={style} onPointerDown={(e) => e.stopPropagation()}>
      {menu.kind === 'audio' ? (
        <>
          {item('Duplicate', () => applyEdit((d) => {
            const a = d.audioTracks.find((x) => x.id === menu.id);
            if (a) d.audioTracks.push({ ...structuredClone(a), id: `${a.id}_copy${Date.now() % 10000}`, start: a.start + 1 });
          }), 'dup')}
          {item('Delete', () => applyEdit((d) => { d.audioTracks = d.audioTracks.filter((x) => x.id !== menu.id); }), 'trash')}
        </>
      ) : (
        <>
          {item(`Duplicate${ids.length > 1 ? ` (${ids.length})` : ''}`, () => duplicateEvents(ids), 'dup')}
          {item('Duplicate to playhead', () => {
            const s = getState().script!;
            const taken = allEventIds(s);
            const evs = ids.map((id) => locateEvent(s, id)?.ev).filter((x): x is LessonEvent => !!x);
            const copies = cloneEventsWithNewIds(evs, taken);
            const ph = getState().playhead;
            const off = sceneOffsets(s);
            applyEdit((d) => {
              for (const c of copies) {
                const loc = locateEvent(d, evs[copies.indexOf(c)].id);
                if (!loc) continue;
                c.sync = 'manual';
                c.start = r3(Math.max(0, ph - (off[loc.scene.id] ?? 0)));
                c.origin = 'user';
                loc.scene.events.push(c);
              }
            });
            select(copies.map((c) => c.id));
          }, 'dup')}
          {item('Copy', copySelection, 'copy')}
          {item('Paste at playhead', pasteEvents, 'clip')}
          {item('Delete', deleteSelection, 'trash')}
          <div className="menu-sep" />
          <div className="menu-head">Sync</div>
          {(['after', 'with', 'manual'] as const).map((m) => item(`${ev?.sync === m ? '✓ ' : ''}${m === 'after' ? 'After previous (auto)' : m === 'with' ? 'With previous' : 'Manual (keep time)'}`, () => setSync(ids, m)))}
          {item(ev?.locked ? 'Unlock' : 'Lock', () => editEvents(ids, (x) => { x.locked = !ev?.locked; }), ev?.locked ? 'unlock' : 'lock')}
          {ev?.narration?.text && (
            <>
              <div className="menu-sep" />
              <div className="menu-head">Narration</div>
              {item('Generate / regenerate audio', () => void genNarration(true), 'mic')}
              {ev.narration.audio && item('Play audio', () => void new Audio(`/files/${encodeURIComponent(project.id)}/${ev.narration!.audio}`).play().catch(() => toast('Cannot play the audio', 'error')), 'play')}
            </>
          )}
          {script.scenes.length > 1 && (
            <>
              <div className="menu-sep" />
              <div className="menu-head">Move to scene</div>
              <div className="menu-scroll">
                {script.scenes.map((sc, i) => item(`${i + 1}. ${sc.title || sc.id}`, () => moveEventsToScene(ids, sc.id), undefined, sc.id === sceneId))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
