// Graph editor (cartesian / bar / numberline) and diagram editor (nodes & edges).
import type { DiagramEdge, DiagramEvent, DiagramNode, GraphBar, GraphEvent, GraphFunction, GraphLine, GraphPoint, GraphSeries, GraphShade } from '../../shared/types';
import { Check, ColorField, Field, MiniColor, Num, RangeField, Sel, Section, Txt } from '../fields';
import { ListEditor, mutFor, setterFor, type EditorProps } from './common';

function parsePairs(text: string): [number, number][] {
  return text
    .split(/[;\n]+/)
    .map((p) => p.trim().replace(/^\(|\)$/g, ''))
    .filter(Boolean)
    .map((p) => p.split(/[,\s]+/).map(Number))
    .filter((a) => a.length >= 2 && isFinite(a[0]) && isFinite(a[1]))
    .map((a) => [a[0], a[1]] as [number, number]);
}
const fmtPairs = (pts: [number, number][]) => pts.map(([x, y]) => `${x}, ${y}`).join('; ');

export function GraphEditor({ ev, script }: EditorProps<GraphEvent>) {
  const set = setterFor(ev);
  const mut = mutFor(ev);
  const pal = script.palette;
  return (
    <>
      <Section title="Graph">
        <Field label="Kind"><Sel value={ev.kind} options={[['cartesian', 'Cartesian (functions)'], ['bar', 'Bar chart'], ['numberline', 'Number line']]} onChange={(v) => set('kind', v)} /></Field>
        <Field label="Title"><Txt nullable value={ev.title} onChange={(v) => set('title', v)} /></Field>
        <Field label="Size (w / h)">
          <span className="pair">
            <Num value={ev.size.width} min={10} onChange={(w) => set('size', { ...ev.size, width: w ?? 800 })} />
            <Num value={ev.size.height} min={10} onChange={(h) => set('size', { ...ev.size, height: h ?? 600 })} />
          </span>
        </Field>
        <Field label="x range"><RangeField value={ev.xRange} onChange={(r) => r[0] < r[1] && set('xRange', r)} /></Field>
        <Field label="y range"><RangeField value={ev.yRange} onChange={(r) => r[0] < r[1] && set('yRange', r)} /></Field>
        <Field label="Grid"><Check value={ev.grid} onChange={(v) => set('grid', v)} /></Field>
        <Field label="Grid step"><Num value={ev.gridStep} nullable min={0.0001} step={0.5} onChange={(v) => set('gridStep', v)} /></Field>
        <Field label="Ticks"><Check value={ev.showTicks} onChange={(v) => set('showTicks', v)} /></Field>
        <Field label="x label"><Txt nullable value={ev.xLabel} onChange={(v) => set('xLabel', v)} /></Field>
        <Field label="y label"><Txt nullable value={ev.yLabel} onChange={(v) => set('yLabel', v)} /></Field>
        <Field label="Axis colour" wide><ColorField value={ev.axisColor} palette={pal} onChange={(v) => v && set('axisColor', v)} /></Field>
      </Section>
      {ev.kind === 'cartesian' && (
        <Section title={`Functions (${ev.functions.length})`}>
          <div className="muted small">Expressions in x, e.g. <code>2*x + 4</code>, <code>x^2 - 3</code>, <code>sin(x)</code>, <code>sqrt(x)</code>.</div>
          <ListEditor<GraphFunction>
            items={ev.functions}
            onChange={(v) => mut('functions', (e) => { e.functions = v; })}
            make={() => ({ expr: 'x', color: 'yellow', label: null, domain: null, strokeWidth: 4 })}
            addLabel="Add function"
            render={(f, up) => (
              <div className="grid-form">
                <span className="gf-l">y =</span><Txt mono value={f.expr} onChange={(t) => up({ expr: t ?? '' })} />
                <span className="gf-l">colour</span><MiniColor value={f.color} palette={pal} onChange={(c) => up({ color: c ?? 'yellow' })} />
                <span className="gf-l">label</span><Txt nullable value={f.label} onChange={(t) => up({ label: t })} />
                <span className="gf-l">domain</span>
                <span className="pair">
                  <Check value={!!f.domain} onChange={(on) => up({ domain: on ? [ev.xRange[0], ev.xRange[1]] : null })} />
                  {f.domain && <RangeField value={f.domain} onChange={(d) => up({ domain: d })} />}
                </span>
                <span className="gf-l">width</span><Num value={f.strokeWidth} min={0.5} onChange={(n) => up({ strokeWidth: n ?? 4 })} />
              </div>
            )}
          />
        </Section>
      )}
      {(ev.kind === 'cartesian' || ev.kind === 'numberline') && (
        <Section title={`Points (${ev.points.length})`} defaultOpen={ev.points.length > 0}>
          <ListEditor<GraphPoint>
            items={ev.points}
            onChange={(v) => mut('points', (e) => { e.points = v; })}
            make={() => ({ x: 0, y: 0, label: null, color: 'white' })}
            addLabel="Add point"
            render={(p, up) => (
              <div className="grid-form">
                <span className="gf-l">x, y</span>
                <span className="pair"><Num value={p.x} onChange={(n) => up({ x: n ?? 0 })} /><Num value={p.y} onChange={(n) => up({ y: n ?? 0 })} /></span>
                <span className="gf-l">label</span><Txt nullable value={p.label} onChange={(t) => up({ label: t })} />
                <span className="gf-l">colour</span><MiniColor value={p.color} palette={pal} onChange={(c) => up({ color: c ?? 'white' })} />
              </div>
            )}
          />
        </Section>
      )}
      {ev.kind === 'cartesian' && (
        <>
          <Section title={`Data series (${ev.series.length})`} defaultOpen={ev.series.length > 0}>
            <ListEditor<GraphSeries>
              items={ev.series}
              onChange={(v) => mut('series', (e) => { e.series = v; })}
              make={() => ({ points: [[0, 0], [1, 1]], color: 'blue', label: null, dashed: false, showPoints: true, strokeWidth: 4 })}
              addLabel="Add series"
              render={(s, up) => (
                <div className="grid-form">
                  <span className="gf-l">points</span>
                  <PairsInput value={s.points} onChange={(pts) => pts.length >= 2 && up({ points: pts })} />
                  <span className="gf-l">colour</span><MiniColor value={s.color} palette={pal} onChange={(c) => up({ color: c ?? 'blue' })} />
                  <span className="gf-l">label</span><Txt nullable value={s.label} onChange={(t) => up({ label: t })} />
                  <span className="gf-l">style</span>
                  <span className="pair"><Check label="dashed" value={s.dashed} onChange={(b) => up({ dashed: b })} /><Check label="dots" value={s.showPoints} onChange={(b) => up({ showPoints: b })} /></span>
                  <span className="gf-l">width</span><Num value={s.strokeWidth} min={0.5} onChange={(n) => up({ strokeWidth: n ?? 4 })} />
                </div>
              )}
            />
          </Section>
          <Section title={`Shaded areas (${ev.shade.length})`} defaultOpen={ev.shade.length > 0}>
            <ListEditor<GraphShade>
              items={ev.shade}
              onChange={(v) => mut('shade', (e) => { e.shade = v; })}
              make={() => ({ expr: ev.functions[0]?.expr ?? 'x', expr2: null, from: 0, to: 1, color: 'blue', alpha: 0.25 })}
              addLabel="Add shaded area"
              render={(s, up) => (
                <div className="grid-form">
                  <span className="gf-l">under</span><Txt mono value={s.expr} onChange={(t) => up({ expr: t ?? '' })} />
                  <span className="gf-l">above</span><Txt mono nullable value={s.expr2} placeholder="x-axis" onChange={(t) => up({ expr2: t })} />
                  <span className="gf-l">x from</span><RangeField value={[s.from, s.to]} onChange={([a, b]) => up({ from: a, to: b })} />
                  <span className="gf-l">colour</span><MiniColor value={s.color} palette={pal} onChange={(c) => up({ color: c ?? 'blue' })} />
                  <span className="gf-l">alpha</span><Num value={s.alpha} min={0} max={1} step={0.05} onChange={(n) => up({ alpha: n ?? 0.25 })} />
                </div>
              )}
            />
          </Section>
          <Section title={`Reference lines (${ev.lines.length})`} defaultOpen={ev.lines.length > 0}>
            <ListEditor<GraphLine>
              items={ev.lines}
              onChange={(v) => mut('lines', (e) => { e.lines = v; })}
              make={() => ({ x: 0, y: null, color: 'gray', dashed: true, label: null })}
              addLabel="Add line"
              render={(l, up) => (
                <div className="grid-form">
                  <span className="gf-l">type</span>
                  <Sel value={l.x != null ? 'x' : 'y'} options={[['x', 'vertical (x =)'], ['y', 'horizontal (y =)']]} onChange={(v) => up(v === 'x' ? { x: l.y ?? 0, y: null } : { y: l.x ?? 0, x: null })} />
                  <span className="gf-l">at</span>
                  <Num value={l.x ?? l.y ?? 0} onChange={(n) => up(l.x != null ? { x: n ?? 0 } : { y: n ?? 0 })} />
                  <span className="gf-l">colour</span><MiniColor value={l.color} palette={pal} onChange={(c) => up({ color: c ?? 'gray' })} />
                  <span className="gf-l">label</span><Txt nullable value={l.label} onChange={(t) => up({ label: t })} />
                  <span className="gf-l">dashed</span><Check value={l.dashed} onChange={(b) => up({ dashed: b })} />
                </div>
              )}
            />
          </Section>
        </>
      )}
      {ev.kind === 'bar' && (
        <Section title={`Bars (${ev.bars.length})`}>
          <ListEditor<GraphBar>
            items={ev.bars}
            onChange={(v) => mut('bars', (e) => { e.bars = v; })}
            make={() => ({ label: String.fromCharCode(65 + ev.bars.length), value: 5, color: null })}
            addLabel="Add bar"
            render={(b, up) => (
              <div className="grid-form">
                <span className="gf-l">label</span><Txt value={b.label} onChange={(t) => up({ label: t ?? '' })} />
                <span className="gf-l">value</span><Num value={b.value} onChange={(n) => up({ value: n ?? 0 })} />
                <span className="gf-l">colour</span><MiniColor allowNull value={b.color} palette={pal} onChange={(c) => up({ color: c })} />
              </div>
            )}
          />
        </Section>
      )}
    </>
  );
}

function PairsInput({ value, onChange }: { value: [number, number][]; onChange: (v: [number, number][]) => void }) {
  return <Txt mono value={fmtPairs(value)} placeholder="0, 0; 1, 2; 3, 4" onChange={(t) => onChange(parsePairs(t ?? ''))} />;
}

/* ------------------------------------------------------------------ diagram */

const SHAPES: DiagramNode['shape'][] = ['box', 'circle', 'ellipse', 'none', 'atom'];
const EDGE_STYLES: DiagramEdge['style'][] = ['arrow', 'line', 'dashed', 'single', 'double', 'triple', 'wedge', 'hash'];

export function DiagramEditor({ ev, script }: EditorProps<DiagramEvent>) {
  const set = setterFor(ev);
  const mut = mutFor(ev);
  const pal = script.palette;
  const ids = ev.nodes.map((n) => n.id);
  const newNodeId = () => {
    let i = ev.nodes.length + 1;
    while (ids.includes(`n${i}`)) i++;
    return `n${i}`;
  };
  return (
    <>
      <Section title="Diagram">
        <Field label="Kind"><Sel value={ev.kind} options={[['flowchart', 'Flowchart'], ['molecule', 'Molecule'], ['generic', 'Generic']]} onChange={(v) => set('kind', v)} /></Field>
        <Field label="Font size"><Num value={ev.fontSize} min={6} max={300} onChange={(v) => set('fontSize', v ?? 40)} /></Field>
        <Field label="Stroke width"><Num value={ev.strokeWidth} min={0.5} max={40} onChange={(v) => set('strokeWidth', v ?? 4)} /></Field>
      </Section>
      <Section title={`Nodes (${ev.nodes.length})`}>
        <div className="muted small">Node x / y are relative to the diagram position. Molecules: use shape "atom" and bond edge styles.</div>
        <ListEditor<DiagramNode>
          items={ev.nodes}
          onChange={(v) => {
            if (!v.length) return;
            mut('nodes', (e) => {
              // node id renames: follow them in the edges; edges to removed nodes are dropped
              const old = e.nodes;
              const rename = new Map<string, string>();
              if (old.length === v.length) old.forEach((n, i) => n.id !== v[i].id && rename.set(n.id, v[i].id));
              const keep = new Set(v.map((n) => n.id));
              e.nodes = v;
              e.edges = e.edges
                .map((ed) => ({ ...ed, from: rename.get(ed.from) ?? ed.from, to: rename.get(ed.to) ?? ed.to }))
                .filter((ed) => keep.has(ed.from) && keep.has(ed.to));
            });
          }}
          make={() => ({ id: newNodeId(), label: 'New', x: (ev.nodes[ev.nodes.length - 1]?.x ?? 0) + 200, y: ev.nodes[ev.nodes.length - 1]?.y ?? 0, shape: ev.kind === 'molecule' ? 'atom' : 'box' })}
          addLabel="Add node"
          render={(n, up) => (
            <div className="grid-form">
              <span className="gf-l">id</span>
              <Txt mono value={n.id} onChange={(t) => t && /^[A-Za-z0-9_-]+$/.test(t) && !ids.filter((x) => x !== n.id).includes(t) && up({ id: t })} />
              <span className="gf-l">label</span><Txt value={n.label} onChange={(t) => up({ label: t ?? '' })} />
              <span className="gf-l">x, y</span>
              <span className="pair"><Num value={n.x} onChange={(v) => up({ x: v ?? 0 })} /><Num value={n.y} onChange={(v) => up({ y: v ?? 0 })} /></span>
              <span className="gf-l">shape</span><Sel value={n.shape} options={SHAPES} onChange={(v) => up({ shape: v })} />
              <span className="gf-l">colour</span><MiniColor allowNull value={n.color} palette={pal} onChange={(c) => up({ color: c })} />
              <span className="gf-l">w, h</span>
              <span className="pair"><Num nullable value={n.width} onChange={(v) => up({ width: v })} /><Num nullable value={n.height} onChange={(v) => up({ height: v })} /></span>
              <span className="gf-l">font</span><Num nullable value={n.fontSize} onChange={(v) => up({ fontSize: v })} />
            </div>
          )}
        />
      </Section>
      <Section title={`Edges / bonds (${ev.edges.length})`}>
        <ListEditor<DiagramEdge>
          items={ev.edges}
          onChange={(v) => mut('edges', (e) => { e.edges = v; })}
          make={() => ({ from: ids[0], to: ids[1] ?? ids[0], label: null, style: ev.kind === 'molecule' ? 'single' : 'arrow', color: null })}
          addLabel="Add edge"
          render={(ed, up) => (
            <div className="grid-form">
              <span className="gf-l">from → to</span>
              <span className="pair">
                <Sel value={ed.from} options={ids} onChange={(v) => up({ from: v })} />
                <Sel value={ed.to} options={ids} onChange={(v) => up({ to: v })} />
              </span>
              <span className="gf-l">style</span><Sel value={ed.style} options={EDGE_STYLES} onChange={(v) => up({ style: v })} />
              <span className="gf-l">label</span><Txt nullable value={ed.label} onChange={(t) => up({ label: t })} />
              <span className="gf-l">colour</span><MiniColor allowNull value={ed.color} palette={pal} onChange={(c) => up({ color: c })} />
            </div>
          )}
        />
      </Section>
    </>
  );
}
