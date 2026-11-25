// AI-assisted scene editing without any AI API: build a prompt, the user pastes it into any AI,
// then pastes the AI's scene JSON back (import mode "scene" keeps the user's edited events).
import { useState } from 'react';
import type { Scene } from '../../shared/types';
import { resolveColor } from '../../shared/types';
import { api, type ValidationReport } from '../api';
import { Btn, Section } from '../fields';
import { flushSave, getState, setServerScript, toast, toastError, useStore } from '../store';
import { recolorSelection, scaleSceneTiming } from '../actions';
import { copyText } from '../util';
import { ReportView } from './AiPanel';

const CHIPS = [
  'Make this explanation simpler',
  'Explain this step more deeply',
  'Add another example',
  'Make the narration more natural',
  'Add a diagram',
  'Add a summary at the end',
];

export function SceneAiEditor({ scene }: { scene: Scene }) {
  const project = useStore((s) => s.project)!;
  const palette = useStore((s) => s.script?.palette) ?? {};
  const selCount = useStore((s) => s.selection.length);
  const [instruction, setInstruction] = useState('');
  const [prompt, setPrompt] = useState('');
  const [reply, setReply] = useState('');
  const [report, setReport] = useState<ValidationReport | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const makePrompt = async (text: string) => {
    const instr = text.trim();
    if (!instr) {
      toast('Write an instruction or click a suggestion', 'error');
      return;
    }
    setBusy('prompt');
    try {
      const r = await api.promptScene(getState().script!, scene.id, instr);
      setPrompt(r.prompt);
      const ok = await copyText(r.prompt);
      toast(ok ? 'Prompt copied - paste it into ChatGPT, Claude, Gemini or any AI' : 'Prompt ready - copy it from the box below', ok ? 'success' : 'info', 5000);
    } catch (e) {
      toastError(e, 'Could not build the prompt');
    } finally {
      setBusy(null);
    }
  };

  const importScene = async () => {
    if (!reply.trim()) {
      toast("Paste the AI's reply first", 'error');
      return;
    }
    setBusy('import');
    try {
      await flushSave();
      const r = await api.importScript(project.id, reply, 'scene', scene.id);
      setReport(r.report);
      if (r.report.ok) {
        setServerScript(r.script);
        toast(`Scene "${scene.title}" updated (your edited objects were kept)`, 'success');
        setReply('');
      } else toast('The reply has errors - see below', 'error');
    } catch (e) {
      toastError(e, 'Import failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section title="Edit this scene with AI" defaultOpen={false}>
      <div className="muted small">No AI is built in: we write the prompt, you paste it into any AI and paste the scene JSON back.</div>
      <div className="chips">
        {CHIPS.map((c) => (
          <button key={c} className="chip action" onClick={() => { setInstruction(c); void makePrompt(c); }}>{c}</button>
        ))}
      </div>
      <textarea rows={3} placeholder="Or describe the change, e.g. 'use the numbers 3 and 7 instead'" value={instruction} onChange={(e) => setInstruction(e.target.value)} />
      <Btn small kind="primary" icon="copy" busy={busy === 'prompt'} onClick={() => void makePrompt(instruction)}>Copy scene prompt</Btn>
      {prompt && (
        <details className="prompt-box">
          <summary>Show prompt ({prompt.length} chars)</summary>
          <textarea readOnly rows={6} value={prompt} onFocus={(e) => e.target.select()} />
        </details>
      )}
      <textarea rows={5} className="mono paste" placeholder="Paste the AI's scene JSON reply here" value={reply} onChange={(e) => setReply(e.target.value)} />
      <Btn small kind="accent" icon="download" busy={busy === 'import'} onClick={importScene}>Replace this scene with the reply</Btn>
      {report && <ReportView report={report} text={reply} />}

      <div className="subhead">Instant changes (no AI)</div>
      <div className="muted small">{selCount ? `Recolour the ${selCount} selected object${selCount > 1 ? 's' : ''}:` : 'Select objects to recolour them:'}</div>
      <div className="swatches">
        {['white', 'yellow', 'green', 'blue', 'red', 'purple', 'orange', 'cyan'].map((c) => (
          <button key={c} className="swatch" title={`Make ${c}`} style={{ background: resolveColor(c, palette) }} onClick={() => recolorSelection(c)} />
        ))}
      </div>
      <div className="btn-row">
        <Btn small kind="ghost" onClick={() => scaleSceneTiming(scene.id, 1.25)}>Slow down scene</Btn>
        <Btn small kind="ghost" onClick={() => scaleSceneTiming(scene.id, 0.8)}>Speed up scene</Btn>
      </div>
    </Section>
  );
}
