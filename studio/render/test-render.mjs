#!/usr/bin/env node
// End-to-end test of the video engine: serves fonts (and a generated audio tone) from a tiny
// local HTTP server, renders the sample lesson to out/test.mp4 plus stills via render.mjs,
// and checks the outputs.
//
// Usage: node render/test-render.mjs [--frames 30,95,400] [--skip-video] [--width 1280 --height 720]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const studioDir = path.resolve(here, '..');
const outDir = path.join(studioDir, 'out');
const fontsDir = process.env.STEP_TEACHER_FONTS_DIR || 'C:/Windows/Fonts';
const FONT_FILES = {
  'ink free': 'Inkfree.ttf',
  'segoe print': 'segoepr.ttf',
  'segoe ui': 'segoeui.ttf',
  'segoe ui symbol': 'seguisym.ttf',
  'segoe script': 'segoesc.ttf',
};

const args = process.argv.slice(2);
const argVal = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const frames = argVal('--frames', '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
  .map(Number);
const skipVideo = args.includes('--skip-video');
const effectsMode = args.includes('--effects');
const prefix = effectsMode ? 'fx-' : '';
const width = Number(argVal('--width', '1280'));
const height = Number(argVal('--height', '720'));

/** 16-bit mono WAV with a soft two-tone chime (stands in for narration / music). */
function toneWav(seconds, freqs) {
  const rate = 22050;
  const n = Math.floor(rate * seconds);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const env = Math.min(1, t * 20) * Math.min(1, (seconds - t) * 8);
    let v = 0;
    for (const f of freqs) v += Math.sin(2 * Math.PI * f * t) / freqs.length;
    buf.writeInt16LE(Math.round(v * env * 0.4 * 32767), 44 + i * 2);
  }
  return buf;
}

function startServer() {
  const audio = { 'tone.wav': toneWav(1.2, [440, 660]), 'music.wav': toneWav(4, [220, 277, 330]) };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    res.setHeader('Access-Control-Allow-Origin', '*');
    const fm = /^\/fonts\/file\/(.+)$/.exec(url.pathname);
    if (fm) {
      const name = decodeURIComponent(fm[1]).toLowerCase();
      const file = FONT_FILES[name];
      const p = file && path.join(fontsDir, file);
      if (!p || !fs.existsSync(p)) {
        res.writeHead(404).end('font not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'font/ttf', 'Cache-Control': 'max-age=3600' });
      fs.createReadStream(p).pipe(res);
      return;
    }
    const am = /^\/files\/test\/audio\/(.+)$/.exec(url.pathname);
    if (am && audio[am[1]]) {
      const data = audio[am[1]];
      const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
      if (range) {
        const start = Number(range[1]);
        const end = range[2] ? Number(range[2]) : data.length - 1;
        res.writeHead(206, {
          'Content-Type': 'audio/wav',
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${data.length}`,
          'Content-Length': end - start + 1,
        });
        res.end(data.subarray(start, end + 1));
      } else {
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes', 'Content-Length': data.length });
        res.end(data);
      }
      return;
    }
    res.writeHead(404).end('not found');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function runJob(job, name) {
  const jobPath = path.join(outDir, `${name}.job.json`);
  fs.writeFileSync(jobPath, JSON.stringify(job, null, 2));
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [path.join(here, 'render.mjs'), jobPath], { cwd: studioDir });
    let done = null;
    let error = null;
    let lastProgressPrint = -1;
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        if (line.startsWith('PROGRESS ')) {
          const p = Number(line.slice(9));
          if (p - lastProgressPrint >= 0.1 || p >= 1) {
            lastProgressPrint = p;
            console.log(`  [${name}] ${line}`);
          }
        } else {
          console.log(`  [${name}] ${line}`);
        }
        if (line.startsWith('DONE ')) done = line.slice(5);
        if (line.startsWith('ERROR ')) error = line.slice(6);
      }
    });
    child.stderr.on('data', (d) => {
      const s = d.toString().trim();
      if (s) console.log(`  [${name}:stderr] ${s.slice(0, 2000)}`);
    });
    child.on('close', (code) => {
      const secs = ((Date.now() - t0) / 1000).toFixed(1);
      if (code === 0 && done) resolve({ output: done, secs });
      else reject(new Error(`${name} failed (exit ${code}): ${error ?? 'no DONE line'}`));
    });
  });
}

function assertFile(p, minBytes) {
  if (!fs.existsSync(p)) throw new Error(`missing output ${p}`);
  const size = fs.statSync(p).size;
  if (size < minBytes) throw new Error(`output ${p} too small (${size} bytes < ${minBytes})`);
  console.log(`  OK ${path.relative(studioDir, p)} (${(size / 1024).toFixed(1)} KB)`);
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const server = await startServer();
  const port = server.address().port;
  const apiBase = `http://127.0.0.1:${port}`;
  console.log(`font/asset server on ${apiBase}`);
  try {
    let script;
    if (effectsMode) {
      const { effectsSampleScript } = await import('./effects-sample.mjs');
      script = effectsSampleScript();
    } else {
      script = JSON.parse(fs.readFileSync(path.join(studioDir, 'src', 'video', 'sample-script.json'), 'utf8'));
      // narration audio on the first step
      const e1 = script.scenes[0].events.find((e) => e.id === 'e1');
      e1.narration = { ...(e1.narration || { text: 'Solve' }), audio: 'audio/tone.wav', audioDuration: 1.2 };
    }
    // quiet background music with fades
    script.audioTracks = [
      { id: 'music', kind: 'music', src: 'audio/music.wav', start: 0, volume: 0.2, loop: true, fadeIn: 1, fadeOut: 2 },
    ];
    const props = {
      script,
      assetBase: `${apiBase}/files/test/`,
      apiBase,
      output: { width, height, fps: 30 },
      thumbnail: null,
    };

    for (const f of frames) {
      const out = path.join(outDir, `${prefix}frame-${f}.png`);
      const r = await runJob({ kind: 'still', compositionId: 'Lesson', props, output: out, frame: f }, `${prefix}frame-${f}`);
      console.log(`  frame ${f} rendered in ${r.secs}s`);
      assertFile(out, 5000);
    }
    if (frames.length && skipVideo) return;

    const still = path.join(outDir, `${prefix}test-still.png`);
    await runJob({ kind: 'still', compositionId: 'Lesson', props, output: still, frame: 150 }, 'still');
    assertFile(still, 10000);

    const thumb = path.join(outDir, `${prefix}thumbnail.png`);
    await runJob({ kind: 'still', compositionId: 'Thumbnail', props: { ...props, thumbnail: { subtitle: 'Step by step' } }, output: thumb, frame: 0 }, 'thumbnail');
    assertFile(thumb, 10000);

    if (!skipVideo) {
      const video = path.join(outDir, effectsMode ? 'test-effects.mp4' : 'test.mp4');
      const r = await runJob({ kind: 'video', compositionId: 'Lesson', props, output: video, crf: 23, concurrency: null }, 'video');
      console.log(`  video rendered in ${r.secs}s`);
      assertFile(video, 100000);
    }
    console.log('TEST RENDER PASSED');
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error('TEST RENDER FAILED:', err.message);
  process.exit(1);
});
