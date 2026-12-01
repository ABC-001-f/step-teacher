// Renders the channel art in src/brand.html to PNG files.
// Usage: node branding/render.mjs   (uses Remotion's headless Chrome, or set CHROME=path/to/chrome)
// Talks to Chrome over the DevTools protocol, so it never hangs waiting for the browser to exit.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const chrome = process.env.CHROME
  || [path.join(here, '../studio/node_modules/.remotion/chrome-headless-shell/win64/chrome-headless-shell-win64/chrome-headless-shell.exe'),
      'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find((p) => fs.existsSync(p));
const page = pathToFileURL(path.join(here, 'src', 'brand.html')).href;
const jobs = [
  ['logo-800.png', 'logo', 800, 800],
  ['banner-2560x1440.png', 'banner', 2560, 1440],
  ['watermark-150.png', 'watermark', 150, 150],
  ['thumbnail-example-1280x720.png', 'thumb', 1280, 720],
];

const port = 9400 + Math.floor(Math.random() * 400);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'st-brand-'));
const proc = spawn(chrome, ['--headless', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'); } catch { await sleep(150); }
  }
  if (!target) throw new Error('Chrome did not start');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
  const send = (method, params = {}) => new Promise((r, j) => {
    const n = ++id;
    waiting.set(n, (d) => (d.error ? j(new Error(`${method}: ${d.error.message}`)) : r(d.result)));
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  await send('Page.enable');
  await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const [file, mode, width, height] of jobs) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${page}?mode=${mode}` });
    await sleep(1200); // fonts + filters
    await send('Runtime.evaluate', { expression: 'document.fonts.ready', awaitPromise: true });
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 } });
    fs.writeFileSync(path.join(here, file), Buffer.from(data, 'base64'));
    console.log(`wrote branding/${file} (${width}x${height})`);
  }
  ws.close();
} finally {
  proc.kill();
  await sleep(300);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* Chrome may still hold it; temp dir */ }
  process.exit(0);
}
