// Properties inspector: event / multi-selection / scene / audio track / lesson.
import type { AudioTrack, LessonEvent, Scene, Script } from '../shared/types';
import { iterEvents } from '../shared/types';
import { sceneOffsets } from '../shared/timing';
import { fileUrl } from './api';
import { Btn, Check, ColorField, Field, Num, PointField, Sel, Section, Slider, Txt } from './fields';
import { Icon } from './icons';
import {
  applyEdit, editEvent, editEvents, editScene, getState, player, select, selectScene, useStore,
} from './store';
import { deleteScene, deleteSelection, duplicateEvents, duplicateScene, previewScene, recolorSelection, scaleSceneTiming, seekToScene, setSync } from './actions';
import { copyText, eventTitle, fmtTime, locateEvent, r3 } from './util';
import { DependsEditor, setterFor, type EditorProps } from './inspector/common';
import {
  ArrowEditor, CircleEditor, EquationEditor, EraseEditor, FadeEditor, FreehandEditor, GroupEditor, HighlightEditor, ImageEditor,
  LineEditor, MoveEditor, RectangleEditor, ScaleEditor, TextEditor, TransitionEditor, UnderlineEditor, WriteEditor,
} from './inspector/content';
import { DiagramEditor, GraphEditor } from './inspector/graph';
import { NarrationEditor, playUrl, stopAudio } from './inspector/narration';
import { SceneAiEditor } from './panels/SceneAi';
import { EffectsSection } from './inspector/effects';

export function Inspector() {
  const script = useStore((s) => s.script) as Script;
  const selection = useStore((s) => s.selection);
  const sceneId = useStore((s) => s.selectedSceneId);
  const audioId = useStore((s) => s.selectedAudioId);

  let body: React.ReactNode;
  if (audioId) {
    const t = script.audioTracks.find((a) => a.id === audioId);
    body = t ? <AudioTrackInspector track={t} /> : null;
  } else if (selection.length > 1) {
    body = <MultiInspector ids={selection} script={script} />;
  } else if (selection.length === 1) {
    const loc = locateEvent(script, selection[0]);
    body = loc ? <EventInspector ev={loc.ev} scene={loc.scene} script={script} /> : null;
  } else if (sceneId) {
    const sc = script.scenes.find((s) => s.id === sceneId);
    body = sc ? <SceneInspector scene={sc} script={script} /> : null;
  }
  return <div className="inspector-inner">{body ?? <LessonInspector script={script} />}</div>;
}

/* ------------------------------------------------------------------ event */

function EventInspector({ ev, scene, script }: { ev: LessonEvent; scene: Scene; script: Script }) {
  const set = setterFor(ev);
  const offset = sceneOffsets(script)[scene.id] ?? 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const props = { ev, scene, script } as unknown as EditorProps<any>;
  const hasPosition = !['arrow', 'line', 'freehand', 'erase', 'transition', 'pause', 'narration', 'move', 'scale', 'fade'].includes(ev.type);
  return (
    <>
      <div className="insp-head">
        <span className={`type-badge t-${ev.type}`}>{ev.type}</span>
        <button className="insp-id mono" title="Copy id (for targets / dependsOn)" onClick={() => void copyText(ev.id)}>{ev.id}</button>
        <div className="spacer" />
        <Btn small kind="ghost" icon="play" title="Play from this step" onClick={() => player.playRange(offset + ev.start, offset + scene.duration)} />
        <Btn small kind="ghost" icon={ev.locked ? 'lock' : 'unlock'} title={ev.locked ? 'Unlock' : 'Lock (prevents moving/deleting)'} onClick={() => set('locked', !ev.locked)} />
        <Btn small kind="ghost" icon="dup" title="Duplicate (Ctrl+D)" onClick={() => duplicateEvents([ev.id])} />
        <Btn small kind="ghost" icon="trash" title="Delete (Del)" onClick={deleteSelection} />
      </div>
      <div className="insp-sub muted small">
        Scene <button className="link" onClick={() => selectScene(scene.id)}>{scene.title || scene.id}</button> · {ev.origin === 'user' ? 'added by you' : 'from script'}
        {ev.edited && <> · edited (protected on re-import) <button className="link" onClick={() => set('edited', false)}>unprotect</button></>}
      </div>
      <Field label="Label"><Txt nullable value={ev.label} placeholder={eventTitle(ev)} onChange={(v) => set('label', v)} /></Field>

      {ev.type === 'write' && <WriteEditor {...props} />}
      {ev.type === 'text' && <TextEditor {...props} />}
      {ev.type === 'equation' && <EquationEditor {...props} />}
      {ev.type === 'erase' && <EraseEditor {...props} />}
      {ev.type === 'highlight' && <HighlightEditor {...props} />}
      {ev.type === 'underline' && <UnderlineEditor {...props} />}
      {ev.type === 'circle' && <CircleEditor {...props} />}
      {ev.type === 'arrow' && <ArrowEditor {...props} />}
      {ev.type === 'line' && <LineEditor {...props} />}
      {ev.type === 'rectangle' && <RectangleEditor {...props} />}
      {ev.type === 'freehand' && <FreehandEditor {...props} />}
      {ev.type === 'image' && <ImageEditor {...props} />}
      {ev.type === 'graph' && <GraphEditor {...props} />}
      {ev.type === 'diagram' && <DiagramEditor {...props} />}
      {ev.type === 'transition' && <TransitionEditor {...props} />}
      {ev.type === 'move' && <MoveEditor {...props} />}
      {ev.type === 'scale' && <ScaleEditor {...props} />}
      {ev.type === 'fade' && <FadeEditor {...props} />}
      {ev.type === 'group' && <GroupEditor {...props} />}
      {(ev.type === 'pause' || ev.type === 'narration') && (
        <Section title={ev.type === 'pause' ? 'Pause' : 'Voice-over'}>
          <div className="muted small">{ev.type === 'pause' ? 'Holds the board still for its duration (or its narration).' : 'Narration only - nothing is drawn. Its length follows the narration audio.'}</div>
        </Section>
      )}

      <Section title="Style & placement">
        <Field label="Colour" wide><ColorField value={ev.color} palette={script.palette} onChange={(v) => v && set('color', v)} /></Field>
        {hasPosition && <Field label="Position"><PointField value={ev.position} onChange={(p) => set('position', p)} /></Field>}
        <Field label="Scale"><Num value={ev.scale} min={0.01} max={20} step={0.05} onChange={(v) => set('scale', v ?? 1)} /></Field>
        <Field label="Rotation (°)"><Num value={ev.rotation} step={1} onChange={(v) => set('rotation', v ?? 0)} /></Field>
        <Field label="Opacity"><Slider value={ev.opacity} min={0} max={1} step={0.05} onChange={(v) => set('opacity', v)} /></Field>
        <Field label="Layer" hint="Higher layers draw on top"><Num value={ev.layer} step={1} onChange={(v) => set('layer', Math.round(v ?? 0))} /></Field>
      </Section>

      <Section title="Timing">
        <div className="muted small">Absolute time {fmtTime(offset + ev.start, true)} · ends {fmtTime(offset + ev.start + ev.duration, true)}</div>
        <Field label="Sync" hint="after: auto after previous steps · with: together with dependsOn[0]/previous · manual: keep start">
          <Sel value={ev.sync} options={[['after', 'After previous (auto)'], ['with', 'With previous'], ['manual', 'Manual (fixed start)']]} onChange={(v) => setSync([ev.id], v)} />
        </Field>
        <Field label="Start (s)" hint="Relative to the scene. Editing sets sync to manual.">
          <Num value={ev.start} min={0} step={0.1} onChange={(v) => editEvent(ev.id, (e) => { e.start = r3(v ?? 0); }, { manual: [ev.id], coalesce: `${ev.id}.start` })} />
        </Field>
        <Field label="Duration (s)"><Num value={ev.duration} min={0} max={600} step={0.1} onChange={(v) => set('duration', v ?? 1)} /></Field>
        <Field label="Gap (s)" hint="Delay before this step when auto-timed"><Num value={ev.gap} min={0} max={60} step={0.05} onChange={(v) => set('gap', v ?? 0)} /></Field>
        <Field label="Depends on" wide><DependsEditor value={ev.dependsOn} scene={scene} selfId={ev.id} onChange={(v) => set('dependsOn', v)} /></Field>
        <Field label="Exit at (s)" hint="Scene time at which it disappears (empty = stays)"><Num value={ev.exitAt} nullable min={0} step={0.1} onChange={(v) => set('exitAt', v)} /></Field>
        <Field label="Fit to narration"><Check value={ev.fitToNarration} onChange={(v) => set('fitToNarration', v)} /></Field>
      </Section>

      <EffectsSection ids={[ev.id]} script={script} />

      <NarrationEditor ev={ev} script={script} />
    </>
  );
}

/* ------------------------------------------------------------------ multi-selection */

function MultiInspector({ ids, script }: { ids: string[]; script: Script }) {
  const evs = ids.map((id) => locateEvent(script, id)?.ev).filter((e): e is LessonEvent => !!e);
  const first = evs[0];
  const sameSync = evs.every((e) => e.sync === first?.sync) ? first?.sync : null;
  const nudgeAlign = (mode: 'left' | 'top') => {
    const min = Math.min(...evs.map((e) => (mode === 'left' ? e.position.x : e.position.y)));
    editEvents(ids, (e) => {
      if (mode === 'left') e.position = { ...e.position, x: min };
      else e.position = { ...e.position, y: min };
    });
  };
  return (
    <>
      <div className="insp-head">
        <span className="type-badge">{evs.length} selected</span>
        <div className="spacer" />
        <Btn small kind="ghost" icon="dup" title="Duplicate" onClick={() => duplicateEvents(ids)} />
        <Btn small kind="ghost" icon="trash" title="Delete" onClick={deleteSelection} />
      </div>
      <ul className="child-list">
        {evs.map((e) => (
          <li key={e.id}><button className="link" onClick={() => select([e.id])}>{e.id}</button> <span className="muted">{e.type} · {eventTitle(e).slice(0, 30)}</span></li>
        ))}
      </ul>
      <Section title="Change all">
        <Field label="Colour" wide><ColorField value={evs.every((e) => e.color === first?.color) ? first?.color : null} palette={script.palette} onChange={(v) => v && recolorSelection(v)} /></Field>
        <Field label="Opacity"><Slider value={first?.opacity ?? 1} min={0} max={1} step={0.05} onChange={(v) => editEvents(ids, (e) => { e.opacity = v; }, { coalesce: 'multi-opacity' })} /></Field>
        <Field label="Layer"><Num value={first?.layer ?? 0} onChange={(v) => editEvents(ids, (e) => { e.layer = Math.round(v ?? 0); }, { coalesce: 'multi-layer' })} /></Field>
        <Field label="Sync"><Sel value={sameSync} options={[['after', 'After previous'], ['with', 'With previous'], ['manual', 'Manual']]} onChange={(v) => setSync(ids, v)} /></Field>
        <Field label="Locked"><Check value={evs.every((e) => e.locked)} onChange={(v) => editEvents(ids, (e) => { e.locked = v; })} /></Field>
        <div className="btn-row">
          <Btn small kind="ghost" onClick={() => nudgeAlign('left')}>Align left edges</Btn>
          <Btn small kind="ghost" onClick={() => nudgeAlign('top')}>Align tops</Btn>
          <Btn small kind="ghost" onClick={() => {
            // play them together: all start with the first one
            const [head, ...rest] = ids;
            editEvents(rest, (e) => { e.sync = 'with'; e.dependsOn = [head]; e.gap = 0; });
          }}>Start together</Btn>
          <Btn small kind="ghost" onClick={() => {
            editEvents(ids.slice(1), (e) => {
              const i = ids.indexOf(e.id);
              e.sync = 'after';
              e.dependsOn = [ids[i - 1]];
            });
          }}>One after another</Btn>
        </div>
      </Section>
      <EffectsSection ids={ids} script={script} />
    </>
  );
}

/* ------------------------------------------------------------------ scene */

function SceneInspector({ scene, script }: { scene: Scene; script: Script }) {
  const offset = sceneOffsets(script)[scene.id] ?? 0;
  const idx = script.scenes.indexOf(scene);
  const setS = <K extends keyof Scene>(k: K, v: Scene[K]) => editScene(scene.id, (s) => { s[k] = v; }, { coalesce: `scene.${scene.id}.${String(k)}` });
  const nEvents = iterEvents(scene.events).length;
  const narrated = iterEvents(scene.events).filter((e) => e.narration?.text).length;
  return (
    <>
      <div className="insp-head">
        <span className="type-badge t-scene">Scene {idx + 1}</span>
        <span className="insp-id mono">{scene.id}</span>
        <div className="spacer" />
        <Btn small kind="accent" icon="play" title="Preview this scene" onClick={() => previewScene(scene.id)}>Preview</Btn>
        <Btn small kind="ghost" icon="dup" title="Duplicate scene" onClick={() => duplicateScene(scene.id)} />
        <Btn small kind="ghost" icon="trash" title="Delete scene" onClick={() => deleteScene(scene.id)} />
      </div>
      <div className="insp-sub muted small">
        Starts {fmtTime(offset, true)} · {scene.duration.toFixed(2)} s · {nEvents} objects · {narrated} narrated
        {' '}<button className="link" onClick={() => seekToScene(scene.id)}>go to start</button>
      </div>
      <Section title="Scene">
        <Field label="Title"><Txt value={scene.title} onChange={(v) => setS('title', v ?? '')} /></Field>
        <Field label="Tail (s)" hint="Hold time after the last step"><Num value={scene.tail} min={0} max={30} step={0.1} onChange={(v) => setS('tail', v ?? 1)} /></Field>
        <Field label="Min duration" hint="Scene lasts at least this long"><Num value={scene.minDuration} nullable min={0} step={0.5} onChange={(v) => setS('minDuration', v)} /></Field>
        <Field label="Transition in">
          <span className="pair">
            <Sel value={scene.transition.type} options={['none', 'fade', 'wipe']} onChange={(v) => setS('transition', { ...scene.transition, type: v })} />
            <Num value={scene.transition.duration} min={0} max={5} step={0.1} onChange={(v) => setS('transition', { ...scene.transition, duration: v ?? 0.5 })} />
          </span>
        </Field>
        <Field label="Background" wide><ColorField allowNull nullLabel="board default" value={scene.background} palette={script.palette} onChange={(v) => setS('background', v)} /></Field>
        <Field label="Notes" wide><Txt multiline rows={3} nullable value={scene.notes} placeholder="Teacher notes (not shown in the video)" onChange={(v) => setS('notes', v)} /></Field>
      </Section>
      <Section title="Quick actions (no AI)">
        <div className="btn-row">
          <Btn small kind="ghost" onClick={() => scaleSceneTiming(scene.id, 1.25)}>Slow down ×1.25</Btn>
          <Btn small kind="ghost" onClick={() => scaleSceneTiming(scene.id, 0.8)}>Speed up ×0.8</Btn>
          <Btn small kind="ghost" onClick={() => select(scene.events.map((e) => e.id))}>Select all objects</Btn>
        </div>
      </Section>
      <Section title="Objects in this scene" defaultOpen={false}>
        <ul className="child-list">
          {scene.events.map((e) => (
            <li key={e.id}><button className="link" onClick={() => select([e.id])}>{e.id}</button> <span className="muted">{e.type} · {r3(e.start)}s · {eventTitle(e).slice(0, 26)}</span></li>
          ))}
        </ul>
      </Section>
      <SceneAiEditor scene={scene} />
    </>
  );
}

/* ------------------------------------------------------------------ audio track */

function AudioTrackInspector({ track }: { track: AudioTrack }) {
  const project = useStore((s) => s.project)!;
  const set = <K extends keyof AudioTrack>(k: K, v: AudioTrack[K]) =>
    applyEdit((d) => {
      const a = d.audioTracks.find((x) => x.id === track.id);
      if (a) a[k] = v;
    }, { coalesce: `audio.${track.id}.${String(k)}` });
  return (
    <>
      <div className="insp-head">
        <span className="type-badge t-audio">{track.kind === 'music' ? 'Background audio' : 'Sound effect'}</span>
        <span className="insp-id mono">{track.id}</span>
        <div className="spacer" />
        <Btn small kind="ghost" icon="play" title="Listen" onClick={() => playUrl(fileUrl(project.id, track.src))} />
        <Btn small kind="ghost" icon="pause" title="Stop" onClick={stopAudio} />
        <Btn small kind="ghost" icon="trash" title="Remove track" onClick={deleteSelection} />
      </div>
      <Section title="Audio track">
        <Field label="File"><Txt mono value={track.src} onChange={(v) => v && set('src', v)} /></Field>
        <Field label="Kind"><Sel value={track.kind} options={[['music', 'Background music'], ['sfx', 'Sound effect']]} onChange={(v) => set('kind', v)} /></Field>
        <Field label="Start (s)" hint="Absolute time in the video"><Num value={track.start} min={0} step={0.1} onChange={(v) => set('start', v ?? 0)} /></Field>
        <Field label="Duration (s)" hint="Empty = until the end of the file / video"><Num value={track.duration} nullable min={0.1} step={0.1} onChange={(v) => set('duration', v)} /></Field>
        <Field label="Volume"><Slider value={track.volume} min={0} max={1} step={0.01} onChange={(v) => set('volume', v)} /></Field>
        <Field label="Loop"><Check value={track.loop} onChange={(v) => set('loop', v)} /></Field>
        <Field label="Fade in (s)"><Num value={track.fadeIn} min={0} step={0.1} onChange={(v) => set('fadeIn', v ?? 0)} /></Field>
        <Field label="Fade out (s)"><Num value={track.fadeOut} min={0} step={0.1} onChange={(v) => set('fadeOut', v ?? 0)} /></Field>
        <Btn small kind="ghost" onClick={() => set('start', r3(getState().playhead))}>Start at playhead</Btn>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ lesson */

function LessonInspector({ script }: { script: Script }) {
  const set = <K extends keyof Script>(k: K, v: Script[K]) => applyEdit((d) => { d[k] = v; }, { coalesce: `script.${String(k)}` });
  const counts = new Map<string, number>();
  for (const sc of script.scenes) for (const e of iterEvents(sc.events)) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
  return (
    <>
      <div className="insp-head"><span className="type-badge">Lesson</span><div className="spacer" /></div>
      <div className="insp-sub muted small">Nothing selected. Click an object on the board or a bar in the timeline.</div>
      <Section title="Lesson">
        <Field label="Title"><Txt value={script.title} onChange={(v) => set('title', v ?? '')} /></Field>
        <Field label="Topic"><Txt nullable value={script.topic} onChange={(v) => set('topic', v)} /></Field>
        <Field label="Description" wide><Txt multiline rows={3} nullable value={script.description} onChange={(v) => set('description', v)} /></Field>
      </Section>
      <Section title="Overview">
        <div className="stats">
          <div><b>{fmtTime(script.duration)}</b><span>duration</span></div>
          <div><b>{script.scenes.length}</b><span>scenes</span></div>
          <div><b>{[...counts.values()].reduce((a, b) => a + b, 0)}</b><span>objects</span></div>
          <div><b>{script.audioTracks.length}</b><span>audio tracks</span></div>
        </div>
        <div className="muted small">{[...counts.entries()].map(([k, v]) => `${v} ${k}`).join(' · ')}</div>
      </Section>
      <div className="tips muted small">
        <p><Icon name="help" size={12} /> Tips: press <kbd>?</kbd> for shortcuts. Use the tools above the board to draw. Every edit autosaves.</p>
      </div>
    </>
  );
}
