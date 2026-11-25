// Board preview: Remotion <Player> + an overlay in canvas coordinates for selection,
// move/resize, inline text editing and creation tools (pen, arrow, line, rect, circle, write).
import { useEffect, useMemo, useRef, useState } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import type { Box, LessonEvent, Point, Script } from '../shared/types';
import { resolveColor } from '../shared/types';
import { LessonComponent, eventBox, playerMetadata, preloadScriptFonts, visibleAt } from './engine';
import { editEvent, editEvents, getState, player, select, setState, useStore } from './store';
import { insertEvents } from './actions';
import { mkArrow, mkCircle, mkFreehand, mkLine, mkRect, mkWrite } from './factories';
import { clamp, isCanvasMovable, locateEvent, r1, translateEvent } from './util';
import { Icon } from './icons';
import { TOOLS } from './Editor';
import { finishPathCapture } from './inspector/effects';

type Drag =
  | { kind: 'move'; ids: string[]; start: Point; applied: Point; key: string; moved: boolean }
  | { kind: 'resize'; id: string; orig: LessonEvent; box: Box; key: string }
  | { kind: 'endpoint'; id: string; which: 'from' | 'to'; key: string }
  | { kind: 'create'; tool: 'pen' | 'arrow' | 'line' | 'rect' | 'circle'; points: Point[] }
  | { kind: 'marquee'; start: Point; cur: Point; additive: boolean };

type Inline = { mode: 'edit'; id: string; text: string } | { mode: 'new'; at: Point; text: string };

const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

export function CanvasView() {
  const script = useStore((s) => s.script) as Script;
  const project = useStore((s) => s.project)!;
  const selection = useStore((s) => s.selection);
  // while playing, the overlay is idle: don't re-render the canvas on every frame
  const playhead = useStore((s) => (s.playing ? -1 : s.playhead));
  const tool = useStore((s) => s.tool);
  const penColor = useStore((s) => s.penColor);
  const playerRef = useRef<PlayerRef>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<SVGSVGElement>(null);
  const [avail, setAvail] = useState({ w: 800, h: 450 });
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [drag, setDrag] = useState<Drag | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [inline, setInline] = useState<Inline | null>(null);

  const W = script.canvas.width;
  const H = script.canvas.height;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const [fontsReady, setFontsReady] = useState(0);
  const fontKey = `${script.defaults.font}`;
  useEffect(() => {
    let alive = true;
    void preloadScriptFonts(getState().script!, origin).then(() => alive && setFontsReady((n) => n + 1));
    return () => {
      alive = false;
    };
  }, [fontKey, origin]);

  const baseFps = script.canvas.fps;
  const inputProps = useMemo(
    () => ({
      script,
      assetBase: `${origin}/files/${encodeURIComponent(project.id)}/`,
      apiBase: origin,
      output: { width: W, height: H, fps: baseFps },
      selectedIds: selection,
      thumbnail: null,
    }),
    [script, project.id, W, H, baseFps, selection, origin],
  );
  const meta = useMemo(() => playerMetadata(inputProps), [inputProps]);
  const fps = meta?.fps ?? baseFps;
  const durationInFrames = Math.max(1, meta?.durationInFrames ?? Math.ceil(script.duration * fps));

  // fit to the available area
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAvail({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setAvail({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const fitScale = Math.max(0.05, Math.min((avail.w - 24) / W, (avail.h - 24) / H));
  const scale = zoom === 'fit' ? fitScale : zoom;

  // Ctrl + mouse wheel zooms the board (like the timeline); Ctrl+0 fits it to the window.
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const next = scaleRef.current * (e.deltaY < 0 ? 1.12 : 1 / 1.12);
      setZoom(Math.round(Math.min(4, Math.max(0.1, next)) * 100) / 100);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === '0') {
        e.preventDefault();
        setZoom('fit');
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKey);
    return () => {
      el.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
  const dispW = Math.round(W * scale);
  const dispH = Math.round(H * scale);

  // wire the player to the store
  useEffect(() => {
    const p = playerRef.current;
    if (!p) return;
    player.attach(p, fps);
    p.seekTo(Math.round(getState().playhead * fps));
    const onFrame = (e: { detail: { frame: number } }) => player.onFrame(e.detail.frame);
    const onPlay = () => setState({ playing: true });
    const onPause = () => setState({ playing: false });
    p.addEventListener('frameupdate', onFrame);
    p.addEventListener('play', onPlay);
    p.addEventListener('pause', onPause);
    p.addEventListener('ended', onPause);
    return () => {
      p.removeEventListener('frameupdate', onFrame);
      p.removeEventListener('play', onPlay);
      p.removeEventListener('pause', onPause);
      p.removeEventListener('ended', onPause);
      player.attach(null, fps);
    };
  }, [fps]);


  /* ---------------------------------------------------------------- hit testing */

  const visible = useMemo(() => visibleAt(script, playhead), [script, playhead]);
  const boxes = useMemo(() => {
    const m = new Map<string, Box>();
    for (const ev of visible) {
      const b = eventBox(ev, script);
      if (b) m.set(ev.id, b);
    }
    for (const id of selection) {
      if (m.has(id)) continue;
      const ev = locateEvent(script, id)?.ev;
      const b = ev && eventBox(ev, script);
      if (b) m.set(id, b);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, selection, script, fontsReady]);

  const hitTest = (p: Point): LessonEvent | null => {
    const order = visible.map((ev, i) => ({ ev, i })).sort((a, b) => a.ev.layer - b.ev.layer || a.i - b.i);
    for (let k = order.length - 1; k >= 0; k--) {
      const { ev } = order[k];
      const b = boxes.get(ev.id);
      const pad = 8;
      if (b && p.x >= b.x - pad && p.x <= b.x + b.width + pad && p.y >= b.y - pad && p.y <= b.y + b.height + pad) return ev;
    }
    return null;
  };

  const toCanvas = (e: { clientX: number; clientY: number }): Point => {
    const r = overlayRef.current!.getBoundingClientRect();
    return { x: r1((e.clientX - r.left) / scale), y: r1((e.clientY - r.top) / scale) };
  };

  /* ---------------------------------------------------------------- pointer handling */

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || inline) return;
    e.preventDefault(); // no text selection / focus change (keeps the inline editor focused)
    const p = toCanvas(e);
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (getState().playing) player.pause();
    if (tool === 'write') {
      setInline({ mode: 'new', at: p, text: '' });
      return;
    }
    if (tool !== 'select') {
      setDrag({ kind: 'create', tool, points: [p] });
      return;
    }
    const hit = hitTest(p);
    if (!hit) {
      setDrag({ kind: 'marquee', start: p, cur: p, additive: e.shiftKey });
      if (!e.shiftKey) select([]);
      return;
    }
    let ids = selection;
    if (e.shiftKey) {
      select([hit.id], { toggle: true });
      return;
    }
    if (!selection.includes(hit.id)) {
      ids = [hit.id];
      select(ids);
    }
    const movable = ids.filter((id) => {
      const ev = locateEvent(script, id)?.ev;
      return ev && isCanvasMovable(ev);
    });
    if (movable.length) setDrag({ kind: 'move', ids: movable, start: p, applied: { x: 0, y: 0 }, key: `move-${Date.now()}`, moved: false });
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const p = toCanvas(e);
    if (!drag) {
      if (tool === 'select') setHover(hitTest(p)?.id ?? null);
      return;
    }
    if (drag.kind === 'move') {
      const total = { x: Math.round(p.x - drag.start.x), y: Math.round(p.y - drag.start.y) };
      if (!drag.moved && Math.abs(total.x) < 3 && Math.abs(total.y) < 3) return;
      const inc = { x: total.x - drag.applied.x, y: total.y - drag.applied.y };
      if (!inc.x && !inc.y) return;
      editEvents(drag.ids, (ev) => translateEvent(ev, inc.x, inc.y), { coalesce: drag.key });
      setDrag({ ...drag, applied: total, moved: true });
    } else if (drag.kind === 'resize') {
      const b = drag.box;
      const fx = (p.x - b.x) / Math.max(1, b.width);
      const fy = (p.y - b.y) / Math.max(1, b.height);
      const f = clamp(Math.max(fx, fy), 0.05, 20);
      editEvent(drag.id, (ev) => applyResize(ev, drag.orig, f, b), { coalesce: drag.key });
    } else if (drag.kind === 'endpoint') {
      editEvent(drag.id, (ev) => {
        if (ev.type === 'arrow' || ev.type === 'line') {
          ev[drag.which] = { x: Math.round(p.x), y: Math.round(p.y) };
          if (drag.which === 'from') ev.position = { ...ev.from };
        }
      }, { coalesce: drag.key });
    } else if (drag.kind === 'create') {
      if (drag.tool === 'pen') {
        const last = drag.points[drag.points.length - 1];
        if (Math.hypot(p.x - last.x, p.y - last.y) >= 3) setDrag({ ...drag, points: [...drag.points, p] });
      } else {
        setDrag({ ...drag, points: [drag.points[0], p] });
      }
    } else if (drag.kind === 'marquee') {
      setDrag({ ...drag, cur: p });
    }
  };

  const onPointerUp = () => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    if (d.kind === 'create') finishCreate(d.tool, d.points);
    if (d.kind === 'marquee') {
      const x0 = Math.min(d.start.x, d.cur.x), x1 = Math.max(d.start.x, d.cur.x);
      const y0 = Math.min(d.start.y, d.cur.y), y1 = Math.max(d.start.y, d.cur.y);
      if (x1 - x0 < 4 && y1 - y0 < 4) return;
      const ids = visible.filter((ev) => {
        const b = boxes.get(ev.id);
        return b && b.x >= x0 && b.y >= y0 && b.x + b.width <= x1 && b.y + b.height <= y1;
      }).map((ev) => ev.id);
      select(ids, { additive: d.additive });
    }
  };

  const finishCreate = (t: 'pen' | 'arrow' | 'line' | 'rect' | 'circle', pts: Point[]) => {
    const color = getState().penColor;
    const round = (p: Point) => ({ x: Math.round(p.x), y: Math.round(p.y) });
    if (t === 'pen') {
      if (finishPathCapture(pts)) return;
      if (pts.length < 2) return;
      insertEvents((id) => [mkFreehand(id('stroke'), pts.map(round), color)]);
      return;
    }
    if (pts.length < 2) return;
    const [a, b] = [round(pts[0]), round(pts[1])];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    if (dist < 8) return;
    if (t === 'arrow') insertEvents((id) => [mkArrow(id('arrow'), a, b, color)]);
    if (t === 'line') insertEvents((id) => [mkLine(id('line'), a, b, color)]);
    if (t === 'rect') {
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
      insertEvents((id) => [mkRect(id('rect'), { x, y }, Math.max(10, Math.abs(b.x - a.x)), Math.max(10, Math.abs(b.y - a.y)), color)]);
    }
    if (t === 'circle') insertEvents((id) => [mkCircle(id('circle'), a, Math.max(6, Math.round(dist)), color)]);
    setState({ tool: 'select' });
  };

  const onDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (tool !== 'select') return;
    const hit = hitTest(toCanvas(e));
    if (!hit) return;
    if (hit.type === 'write' || hit.type === 'text') setInline({ mode: 'edit', id: hit.id, text: hit.content });
    else if (hit.type === 'equation') setInline({ mode: 'edit', id: hit.id, text: hit.parts?.length ? hit.parts.map((p) => p.latex).join('\n') : hit.latex });
  };

  const commitInline = (save: boolean) => {
    const ie = inline;
    setInline(null);
    if (!ie || !save) return;
    const text = ie.text;
    if (ie.mode === 'new') {
      if (!text.trim()) return;
      const sc = getState().script!;
      insertEvents((id) => [mkWrite(id('write'), sc, text, { x: Math.round(ie.at.x), y: Math.round(ie.at.y) }, getState().penColor)]);
      setState({ tool: 'select' });
      return;
    }
    editEvent(ie.id, (ev) => {
      if (ev.type === 'write') {
        if (!text.trim()) return;
        const old = ev.segments?.map((s) => s.text).join('') ?? null;
        if (ev.segments && old !== text) {
          // keep segment colours when the edit only changes one segment's text
          ev.segments = rebuildSegments(ev.segments, text);
        }
        ev.content = text;
      } else if (ev.type === 'text') {
        if (text.trim()) ev.content = text;
      } else if (ev.type === 'equation') {
        if (!text.trim()) return;
        if (ev.parts?.length) {
          const lines = text.split('\n').filter((l) => l.trim());
          ev.parts = lines.map((latex, i) => ({ latex, color: ev.parts?.[i]?.color ?? null }));
          ev.latex = lines.join(' ');
        } else ev.latex = text.replace(/\n/g, ' ');
      }
    });
  };

  /* ---------------------------------------------------------------- render */

  const primary = selection.length === 1 ? selection[0] : null;
  const primaryEv = primary ? locateEvent(script, primary)?.ev ?? null : null;
  const primaryBox = primary ? boxes.get(primary) : undefined;
  const k = 1 / scale; // canvas units per screen pixel
  const handle = (cx: number, cy: number, onDown: (e: React.PointerEvent) => void, cursor: string, round = false) => (
    round ? (
      <circle cx={cx} cy={cy} r={6 * k} className="handle" style={{ cursor }} onPointerDown={onDown} />
    ) : (
      <rect x={cx - 6 * k} y={cy - 6 * k} width={12 * k} height={12 * k} className="handle" style={{ cursor }} onPointerDown={onDown} />
    )
  );

  const startResize = (e: React.PointerEvent) => {
    if (!primaryEv || !primaryBox || primaryEv.locked) return;
    e.stopPropagation();
    overlayRef.current?.setPointerCapture(e.pointerId);
    setDrag({ kind: 'resize', id: primaryEv.id, orig: structuredClone(primaryEv), box: primaryBox, key: `resize-${Date.now()}` });
  };
  const startEndpoint = (which: 'from' | 'to') => (e: React.PointerEvent) => {
    if (!primaryEv || primaryEv.locked) return;
    e.stopPropagation();
    overlayRef.current?.setPointerCapture(e.pointerId);
    setDrag({ kind: 'endpoint', id: primaryEv.id, which, key: `ep-${Date.now()}` });
  };

  const inlineBox: Box | null = inline
    ? inline.mode === 'new'
      ? { x: inline.at.x, y: inline.at.y, width: 600, height: 120 }
      : boxes.get(inline.id) ?? { x: 100, y: 100, width: 600, height: 120 }
    : null;

  const cursor = tool === 'select' ? (drag?.kind === 'move' ? 'grabbing' : hover ? 'move' : 'default') : tool === 'write' ? 'text' : 'crosshair';
  const penHex = resolveColor(penColor, script.palette);

  return (
    <div className="canvas-wrap">
      <div className="canvas-toolbar">
        <div className="tool-group">
          {TOOLS.map((t) => (
            <button key={t.id} className={`tool-btn${tool === t.id ? ' on' : ''}`} title={`${t.label} (${t.key})`} onClick={() => setState({ tool: t.id })}>
              <Icon name={t.icon} size={17} />
            </button>
          ))}
        </div>
        <div className="tool-group colors" title="Colour for new drawings">
          {['white', 'yellow', 'green', 'blue', 'red', 'purple', 'orange', 'cyan'].map((c) => (
            <button key={c} className={`swatch${penColor === c ? ' on' : ''}`} style={{ background: resolveColor(c, script.palette) }} title={c} onClick={() => setState({ penColor: c })} />
          ))}
          <input type="color" value={/^#[0-9a-f]{6}$/i.test(penHex) ? penHex : '#ffffff'} onChange={(e) => setState({ penColor: e.target.value.toUpperCase() })} title="Custom colour" />
        </div>
        <div className="spacer" />
        <div className="tool-group">
          <button className="tool-btn" title="Zoom out" onClick={() => setZoom(ZOOMS.slice().reverse().find((z) => z < scale - 0.01) ?? ZOOMS[0])}><Icon name="zoomout" size={16} /></button>
          <button className={`tool-btn wide${zoom === 'fit' ? ' on' : ''}`} title="Zoom to fit" onClick={() => setZoom('fit')}>
            <Icon name="fit" size={15} /> {Math.round(scale * 100)}%
          </button>
          <button className="tool-btn" title="Zoom in" onClick={() => setZoom(ZOOMS.find((z) => z > scale + 0.01) ?? ZOOMS[ZOOMS.length - 1])}><Icon name="zoomin" size={16} /></button>
        </div>
      </div>
      <div className={`stage${zoom !== 'fit' ? ' scroll' : ''}`} ref={stageRef}>
        <div className="board" style={{ width: dispW, height: dispH }}>
          <Player
            ref={playerRef}
            component={LessonComponent}
            inputProps={inputProps as unknown as Record<string, unknown>}
            durationInFrames={durationInFrames}
            compositionWidth={meta?.width ?? W}
            compositionHeight={meta?.height ?? H}
            fps={fps}
            controls={false}
            clickToPlay={false}
            doubleClickToFullscreen={false}
            spaceKeyToPlayOrPause={false}
            moveToBeginningWhenEnded={false}
            numberOfSharedAudioTags={24}
            acknowledgeRemotionLicense
            errorFallback={({ error }) => <div className="player-error">Preview error: {error.message}</div>}
            style={{ width: dispW, height: dispH, background: resolveColor(script.canvas.background, script.palette, '#000') }}
          />
          <svg
            ref={overlayRef}
            className="overlay"
            width={dispW}
            height={dispH}
            viewBox={`0 0 ${W} ${H}`}
            style={{ cursor }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={() => setHover(null)}
            onDoubleClick={onDoubleClick}
            onContextMenu={(e) => e.preventDefault()}
          >
            {hover && !selection.includes(hover) && boxes.get(hover) && <BoxRect b={boxes.get(hover)!} k={k} cls="hover-box" />}
            {selection.map((id) => {
              const b = boxes.get(id);
              const vis = visible.some((v) => v.id === id);
              return b ? <BoxRect key={id} b={b} k={k} cls={`sel-box${vis ? '' : ' hidden-ev'}`} /> : null;
            })}
            {primaryEv && primaryBox && !primaryEv.locked && isCanvasMovable(primaryEv) && (
              <>
                {(primaryEv.type === 'arrow' || primaryEv.type === 'line') ? (
                  <>
                    {handle(primaryEv.from.x, primaryEv.from.y, startEndpoint('from'), 'crosshair', true)}
                    {handle(primaryEv.to.x, primaryEv.to.y, startEndpoint('to'), 'crosshair', true)}
                  </>
                ) : null}
                {handle(primaryBox.x + primaryBox.width, primaryBox.y + primaryBox.height, startResize, 'nwse-resize')}
              </>
            )}
            {primaryEv && primaryBox && (
              <text x={primaryBox.x} y={primaryBox.y - 8 * k} className="sel-label" style={{ fontSize: 12 * k }}>
                {primaryEv.id}{primaryEv.locked ? ' (locked)' : ''}
              </text>
            )}
            {drag?.kind === 'create' && <CreatePreview d={drag} color={penHex} k={k} />}
            {drag?.kind === 'marquee' && (
              <rect
                x={Math.min(drag.start.x, drag.cur.x)} y={Math.min(drag.start.y, drag.cur.y)}
                width={Math.abs(drag.cur.x - drag.start.x)} height={Math.abs(drag.cur.y - drag.start.y)}
                className="marquee" strokeWidth={k}
              />
            )}
          </svg>
          {inline && inlineBox && (
            <InlineEditor
              key={inline.mode === 'edit' ? inline.id : 'new'}
              value={inline.text}
              isEquation={inline.mode === 'edit' && locateEvent(script, inline.id)?.ev.type === 'equation'}
              style={{ left: Math.max(0, Math.min(inlineBox.x * scale, dispW - 320)), top: Math.max(0, Math.min((inlineBox.y + inlineBox.height) * scale + 6, dispH - 150)) }}
              onChange={(text) => setInline({ ...inline, text })}
              onDone={commitInline}
            />
          )}
        </div>
      </div>
      <div className="canvas-hint">
        {tool === 'select' && 'Click to select · Shift+click multi-select · drag to move · corner handle resizes · double-click text to edit · drag empty space to box-select · Ctrl+scroll to zoom, Ctrl+0 to fit'}
        {tool === 'pen' && (getState().pathCapture ? 'Draw the motion path for the followPath effect (one stroke)' : 'Draw freehand strokes - each stroke becomes a freehand event at the playhead')}
        {(tool === 'arrow' || tool === 'line') && 'Drag from start to end'}
        {tool === 'rect' && 'Drag to draw a rectangle'}
        {tool === 'circle' && 'Drag from the centre outwards'}
        {tool === 'write' && 'Click where the handwriting should start, type, then Ctrl+Enter'}
      </div>
    </div>
  );
}

function BoxRect({ b, k, cls }: { b: Box; k: number; cls: string }) {
  const p = 4 * k;
  return <rect x={b.x - p} y={b.y - p} width={b.width + 2 * p} height={b.height + 2 * p} className={cls} strokeWidth={1.5 * k} strokeDasharray={cls.includes('hidden') ? `${6 * k} ${4 * k}` : undefined} />;
}

function CreatePreview({ d, color, k }: { d: Extract<Drag, { kind: 'create' }>; color: string; k: number }) {
  const pts = d.points;
  const sw = Math.max(3, 2 * k);
  if (d.tool === 'pen') return <polyline points={pts.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={color} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" />;
  if (pts.length < 2) return null;
  const [a, b] = pts;
  if (d.tool === 'line' || d.tool === 'arrow')
    return (
      <g stroke={color} strokeWidth={sw} fill="none">
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
        {d.tool === 'arrow' && <circle cx={b.x} cy={b.y} r={8} fill={color} />}
      </g>
    );
  if (d.tool === 'rect') return <rect x={Math.min(a.x, b.x)} y={Math.min(a.y, b.y)} width={Math.abs(b.x - a.x)} height={Math.abs(b.y - a.y)} stroke={color} strokeWidth={sw} fill="none" />;
  return <circle cx={a.x} cy={a.y} r={Math.hypot(b.x - a.x, b.y - a.y)} stroke={color} strokeWidth={sw} fill="none" />;
}

function InlineEditor({ value, onChange, onDone, style, isEquation }: { value: string; onChange: (s: string) => void; onDone: (save: boolean) => void; style: React.CSSProperties; isEquation: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      ref.current?.focus();
      ref.current?.select();
    }, 0);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="inline-editor" style={style} onPointerDown={(e) => e.stopPropagation()}>
      <textarea
        ref={ref}
        value={value}
        rows={Math.min(8, Math.max(2, value.split('\n').length + 1))}
        className={isEquation ? 'mono' : undefined}
        placeholder={isEquation ? 'LaTeX (one part per line)' : 'Type the text…'}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onDone(false);
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) onDone(true);
          e.stopPropagation();
        }}
      />
      <div className="inline-actions">
        <span className="muted small">Ctrl+Enter to apply · Esc to cancel</span>
        <button className="btn small primary" onClick={() => onDone(true)}>Apply</button>
        <button className="btn small ghost" onClick={() => onDone(false)}>Cancel</button>
      </div>
    </div>
  );
}

/** Re-split edited text into the existing coloured segments (the changed region goes to the segment(s) it touches). */
function rebuildSegments(segs: { text: string; color?: string | null }[], text: string) {
  const old = segs.map((s) => s.text).join('');
  let pre = 0;
  while (pre < old.length && pre < text.length && old[pre] === text[pre]) pre++;
  let suf = 0;
  while (suf < old.length - pre && suf < text.length - pre && old[old.length - 1 - suf] === text[text.length - 1 - suf]) suf++;
  const ends: number[] = [];
  let acc = 0;
  for (const s of segs) ends.push((acc += s.text.length));
  let startIdx = ends.findIndex((e) => e > pre);
  if (startIdx < 0) startIdx = segs.length - 1;
  let endIdx = ends.findIndex((e) => e >= old.length - suf);
  if (endIdx < startIdx) endIdx = startIdx;
  const segStart = startIdx > 0 ? ends[startIdx - 1] : 0;
  const tailLen = old.length - ends[endIdx];
  const mid = text.slice(segStart, text.length - tailLen);
  const out = [...segs.slice(0, startIdx)];
  if (mid) out.push({ ...segs[startIdx], text: mid });
  out.push(...segs.slice(endIdx + 1));
  return out.length ? out : [{ text, color: segs[0]?.color ?? null }];
}

/** Resize by factor `f` relative to the original event (`orig`) and its box. */
function applyResize(ev: LessonEvent, orig: LessonEvent, f: number, box: Box): void {
  const sc = (n: number) => Math.round(n * f * 10) / 10;
  switch (ev.type) {
    case 'write':
    case 'text':
    case 'equation':
      ev.fontSize = clamp(Math.round((orig as typeof ev).fontSize * f), 6, 600);
      break;
    case 'rectangle':
      ev.size = { width: Math.max(4, sc((orig as typeof ev).size.width)), height: Math.max(4, sc((orig as typeof ev).size.height)) };
      break;
    case 'graph':
      ev.size = { width: Math.max(40, sc((orig as typeof ev).size.width)), height: Math.max(20, sc((orig as typeof ev).size.height)) };
      break;
    case 'image': {
      const o = orig as typeof ev;
      const base = o.size ?? { width: box.width / (o.scale || 1), height: box.height / (o.scale || 1) };
      ev.size = { width: Math.max(4, sc(base.width)), height: Math.max(4, sc(base.height)) };
      break;
    }
    case 'circle': {
      const o = orig as typeof ev;
      if (o.radius) ev.radius = Math.max(2, sc(o.radius));
      else if (o.rx || o.ry) {
        if (o.rx) ev.rx = Math.max(2, sc(o.rx));
        if (o.ry) ev.ry = Math.max(2, sc(o.ry));
      } else ev.padding = Math.max(0, sc(o.padding + 10) - 10);
      break;
    }
    case 'highlight': {
      const o = orig as typeof ev;
      if (o.box) ev.box = { ...o.box, width: Math.max(4, sc(o.box.width)), height: Math.max(4, sc(o.box.height)) };
      else ev.scale = clamp(o.scale * f, 0.05, 20);
      break;
    }
    case 'underline':
      ev.width = Math.max(4, sc((orig as typeof ev).width));
      break;
    case 'arrow':
    case 'line': {
      const o = orig as typeof ev;
      ev.from = { ...o.from };
      ev.to = { x: Math.round(o.from.x + (o.to.x - o.from.x) * f), y: Math.round(o.from.y + (o.to.y - o.from.y) * f) };
      break;
    }
    case 'freehand': {
      const o = orig as typeof ev;
      ev.points = o.points.map((p) => ({ x: r1(box.x + (p.x - box.x) * f), y: r1(box.y + (p.y - box.y) * f) }));
      ev.position = { ...ev.points[0] };
      break;
    }
    default:
      ev.scale = Math.round(clamp(orig.scale * f, 0.05, 20) * 1000) / 1000;
  }
}

