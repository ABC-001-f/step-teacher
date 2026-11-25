// AI Script Generator (no AI API): copy a prompt for any external AI, paste its JSON reply
// (or plain steps) back, validate, get a fix-up prompt, import (replace / append).
import { useState } from 'react';
import { api, type ValidationReport } from '../api';
import { Btn, Field, Section, Sel } from '../fields';
import { flushSave, setServerScript, toast, toastError, useStore } from '../store';
import { copyText, looksLikeJson } from '../util';

export function ReportView({ report, text }: { report: ValidationReport; text: string }) {
  const [busy, setBusy] = useState(false);
  const fixPrompt = async () => {
    setBusy(true);
    try {
      const r = await api.promptFix(text, report.errors);
      const ok = await copyText(r.prompt);
      toast(ok ? 'Fix-up prompt copied - paste it into the same AI chat' : 'Could not access the clipboard', ok ? 'success' : 'error', 5000);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const sc = report.script;
  return (
    <div className={`report ${report.ok ? 'ok' : 'bad'}`}>
      {report.ok ? (
        <div className="report-ok">✓ Valid{sc ? `: "${sc.title}" · ${sc.scenes.length} scene${sc.scenes.length === 1 ? '' : 's'} · ${sc.scenes.reduce((a, s) => a + s.events.length, 0)} steps · ~${Math.round(sc.duration)} s` : ''}</div>
      ) : (
        <>
          <div className="report-bad">✗ {report.errors.length} error{report.errors.length === 1 ? '' : 's'}</div>
          <ul className="issues">
            {report.errors.slice(0, 40).map((e, i) => <li key={i}><code>{e.path || '(root)'}</code> {e.message}</li>)}
          </ul>
          <Btn small kind="accent" icon="copy" busy={busy} onClick={fixPrompt}>Copy fix-up prompt</Btn>
        </>
      )}
      {report.warnings.length > 0 && (
        <>
          <div className="report-warn">{report.warnings.length} warning{report.warnings.length === 1 ? '' : 's'}</div>
          <ul className="issues warn">{report.warnings.slice(0, 30).map((w, i) => <li key={i}>{w}</li>)}</ul>
        </>
      )}
    </div>
  );
}

export function AiPanel() {
  const project = useStore((s) => s.project)!;
  const [topic, setTopic] = useState('');
  const [level, setLevel] = useState('beginner');
  const [sceneCount, setSceneCount] = useState(5);
  const [notes, setNotes] = useState('');
  const [aspect, setAspect] = useState('16:9');
  const [prompt, setPrompt] = useState('');
  const [reply, setReply] = useState('');
  const [mode, setMode] = useState<'replace' | 'append'>('replace');
  const [report, setReport] = useState<ValidationReport | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      toastError(e, label);
    } finally {
      setBusy(null);
    }
  };

  const copyPrompt = () => run('Prompt', async () => {
    if (!topic.trim()) throw new Error('Enter a topic first');
    const r = await api.promptLesson({ topic: topic.trim(), level, sceneCount, notes: notes.trim() || undefined, aspect });
    setPrompt(r.prompt);
    const ok = await copyText(r.prompt);
    toast(ok ? 'Prompt copied! Paste it into ChatGPT, Claude, Gemini or any AI.' : 'Copy the prompt from the box below', ok ? 'success' : 'info', 6000);
  });

  const validate = () => run('Validate', async () => {
    if (!reply.trim()) throw new Error("Paste the AI's reply first");
    const r = looksLikeJson(reply) ? await api.validate({ text: reply }) : await api.fromSteps(reply, topic || undefined);
    setReport(r);
  });

  const doImport = () => run('Import', async () => {
    if (!reply.trim()) throw new Error("Paste the AI's reply first");
    let text = reply;
    if (!looksLikeJson(reply)) {
      // plain steps -> convert to a script first, then import that JSON
      const r = await api.fromSteps(reply, topic || undefined);
      setReport(r);
      if (!r.ok || !r.script) throw new Error('The steps could not be converted - see the errors');
      text = JSON.stringify(r.script);
    }
    if (mode === 'replace' && !confirm('Replace the current lesson with the imported one? (Objects you edited by hand are kept; you can undo.)')) return;
    await flushSave();
    const res = await api.importScript(project.id, text, mode);
    setReport(res.report);
    if (!res.report.ok) throw new Error('The reply has errors - see below');
    setServerScript(res.script);
    toast(mode === 'replace' ? 'Lesson imported' : 'Scenes appended', 'success');
  });

  return (
    <div className="panel">
      <Section title="1 · Describe the lesson">
        <Field label="Topic" wide>
          <textarea rows={3} placeholder="e.g. How to solve quadratic equations by factoring" value={topic} onChange={(e) => setTopic(e.target.value)} />
        </Field>
        <Field label="Level"><Sel value={level} options={[['beginner', 'Beginner'], ['intermediate', 'Intermediate'], ['advanced', 'Advanced']]} onChange={setLevel} /></Field>
        <Field label="Scenes (approx.)"><input type="number" min={1} max={30} value={sceneCount} onChange={(e) => setSceneCount(Math.max(1, Math.min(30, Number(e.target.value) || 5)))} /></Field>
        <Field label="Aspect"><Sel value={aspect} options={[['16:9', '16:9 (YouTube)'], ['9:16', '9:16 (Shorts)'], ['1:1', '1:1 (square)']]} onChange={setAspect} /></Field>
        <Field label="Extra notes" wide>
          <textarea rows={2} placeholder="e.g. use real-life examples, include 2 practice problems" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Btn kind="primary" icon="copy" busy={busy === 'Prompt'} onClick={copyPrompt}>Copy prompt</Btn>
        <p className="muted small">Paste this into ChatGPT, Claude, Gemini or any AI. No account or API key is needed here - the app never contacts an AI itself.</p>
        {prompt && (
          <details className="prompt-box">
            <summary>Show the prompt ({prompt.length} characters)</summary>
            <textarea readOnly rows={8} value={prompt} onFocus={(e) => e.target.select()} />
          </details>
        )}
      </Section>

      <Section title="2 · Paste the AI's reply">
        <textarea
          className="mono paste big"
          rows={10}
          placeholder={"Paste the AI's JSON reply (or plain steps) here"}
          value={reply}
          onChange={(e) => { setReply(e.target.value); setReport(null); }}
        />
        <div className="btn-row">
          <Btn icon="check" busy={busy === 'Validate'} onClick={validate}>Validate</Btn>
          <Sel value={mode} options={[['replace', 'Replace lesson'], ['append', 'Append scenes']]} onChange={setMode} />
          <Btn kind="primary" icon="download" busy={busy === 'Import'} onClick={doImport}>Import</Btn>
        </div>
        <div className="muted small">{reply.trim() ? (looksLikeJson(reply) ? 'Detected: JSON script' : 'Detected: plain steps') : ''}</div>
        {report && <ReportView report={report} text={reply} />}
      </Section>

      <Section title="Plain steps format (no JSON needed)" defaultOpen={false}>
        <div className="help-box">
          <p>You can also type or paste simple steps:</p>
          <pre>{`# Solving 2x + 4 = 10
2x + 4 = 10 || Let's solve this equation step by step.
[yellow] 2x = 6 || First subtract 4 from both sides.
$x = \\frac{6}{2}$ || Then divide both sides by 2.
[green] x = 3 || So x equals 3.
---
# Check the answer
2(3) + 4 = 10 || Let's check by substituting back.`}</pre>
          <ul>
            <li><code># Title</code> starts a new scene</li>
            <li><code>BOARD || NARRATION</code> - what is written, then what is said</li>
            <li><code>$latex$</code> - a maths equation</li>
            <li><code>[yellow]</code> - colour (white, yellow, green, blue, red, purple…)</li>
            <li><code>---</code> - clear the board</li>
          </ul>
        </div>
      </Section>
    </div>
  );
}
