#!/usr/bin/env node
// Step Teacher renderer: bundles src/video/index.ts (cached) and renders a Lesson video (MP4) or
// a still (PNG) described by a job JSON file.
//
// Usage: node render/render.mjs <job.json>
// Job: { kind: "video"|"still", compositionId: "Lesson"|"Thumbnail", props: LessonProps,
//        output: "C:/abs/out.mp4", frame?: number, crf?: number, concurrency?: number|null }
// Stdout protocol (one per line):
//   STATUS bundling | STATUS rendering | PROGRESS 0.4213 | DONE <abs path> | ERROR <message>
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const studioDir = path.resolve(here, '..');
const entryPoint = path.join(studioDir, 'src', 'video', 'index.ts');
const cacheRoot = path.join(studioDir, '.cache');

// Remotion looks for its browser relative to process.cwd() (node_modules/.remotion)
process.chdir(studioDir);

const say = (line) => process.stdout.write(line + '\n');
const fail = (msg) => {
  const one = String(msg ?? 'unknown error').replace(/\s+/g, ' ').trim().slice(0, 4000);
  say(`ERROR ${one}`);
  process.exit(1);
};

function listFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...listFiles(p));
    else out.push(p);
  }
  return out;
}

/** Hash of the engine sources (mtime + size) and the Remotion version. */
function sourceHash() {
  const h = crypto.createHash('sha1');
  const files = [...listFiles(path.join(studioDir, 'src', 'video')), ...listFiles(path.join(studioDir, 'src', 'shared'))].sort();
  for (const f of files) {
    const st = fs.statSync(f);
    h.update(`${path.relative(studioDir, f)}|${st.size}|${Math.floor(st.mtimeMs)}\n`);
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(studioDir, 'node_modules', 'remotion', 'package.json'), 'utf8'));
    h.update(`remotion@${pkg.version}`);
  } catch {
    /* ignore */
  }
  h.update(fs.readFileSync(fileURLToPath(import.meta.url)));
  return h.digest('hex').slice(0, 16);
}

async function getBundle(bundle) {
  const hash = sourceHash();
  const target = path.join(cacheRoot, `bundle-${hash}`);
  if (fs.existsSync(path.join(target, 'index.html'))) return target;
  fs.mkdirSync(cacheRoot, { recursive: true });
  const tmp = path.join(cacheRoot, `tmp-${hash}-${process.pid}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  const serveUrl = await bundle({
    entryPoint,
    outDir: tmp,
    rootDir: studioDir,
    webpackOverride: (config) => config,
  });
  try {
    fs.renameSync(serveUrl, target);
  } catch (err) {
    // another process may have produced the same bundle concurrently
    if (fs.existsSync(path.join(target, 'index.html'))) fs.rmSync(serveUrl, { recursive: true, force: true });
    else throw err;
  }
  // delete older bundles
  for (const ent of fs.readdirSync(cacheRoot)) {
    const p = path.join(cacheRoot, ent);
    if ((ent.startsWith('bundle-') && p !== target) || (ent.startsWith('tmp-') && !ent.includes(`-${process.pid}`))) {
      try {
        fs.rmSync(p, { recursive: true, force: true });
      } catch {
        /* in use */
      }
    }
  }
  return target;
}

/** Browser: env override → Remotion's headless shell (download if needed) → installed Chrome/Edge. */
async function getBrowser(ensureBrowser) {
  const env = process.env.STEP_TEACHER_BROWSER;
  if (env && fs.existsSync(env)) return { browserExecutable: env, chromeMode: 'chrome-for-testing' };
  try {
    await ensureBrowser({ logLevel: 'error' });
    return { browserExecutable: null, chromeMode: 'headless-shell' };
  } catch (err) {
    const candidates = [
      process.env['PROGRAMFILES'] && path.join(process.env['PROGRAMFILES'], 'Google/Chrome/Application/chrome.exe'),
      process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Google/Chrome/Application/chrome.exe'),
      process.env['LOCALAPPDATA'] && path.join(process.env['LOCALAPPDATA'], 'Google/Chrome/Application/chrome.exe'),
      process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'),
      process.env['PROGRAMFILES'] && path.join(process.env['PROGRAMFILES'], 'Microsoft/Edge/Application/msedge.exe'),
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ].filter(Boolean);
    const found = candidates.find((c) => fs.existsSync(c));
    if (found) return { browserExecutable: found, chromeMode: 'chrome-for-testing' };
    throw new Error(`No browser available for rendering (${err instanceof Error ? err.message : err})`);
  }
}

async function main() {
  const jobPath = process.argv[2];
  if (!jobPath) fail('usage: node render/render.mjs <job.json>');
  let job;
  try {
    job = JSON.parse(fs.readFileSync(jobPath, 'utf8'));
  } catch (err) {
    fail(`cannot read job file ${jobPath}: ${err.message}`);
  }
  const kind = job.kind === 'still' ? 'still' : 'video';
  const compositionId = job.compositionId || 'Lesson';
  const inputProps = job.props;
  if (!inputProps || !inputProps.script) fail('job.props.script is missing');
  if (!job.output) fail('job.output is missing');
  const output = path.resolve(job.output);
  fs.mkdirSync(path.dirname(output), { recursive: true });

  const { bundle } = await import('@remotion/bundler');
  const { ensureBrowser, renderMedia, renderStill, selectComposition } = await import('@remotion/renderer');

  say('STATUS bundling');
  const serveUrl = await getBundle(bundle);
  const browser = await getBrowser(ensureBrowser);

  say('STATUS rendering');
  const chromiumOptions = { disableWebSecurity: true };
  const common = {
    serveUrl,
    inputProps,
    chromiumOptions,
    chromeMode: browser.chromeMode,
    browserExecutable: browser.browserExecutable,
    timeoutInMilliseconds: 120000,
    logLevel: 'error',
  };
  const composition = await selectComposition({ ...common, id: compositionId });

  if (kind === 'still') {
    const frame = Math.max(0, Math.min(composition.durationInFrames - 1, Math.floor(job.frame ?? 0)));
    say('PROGRESS 0.0000');
    await renderStill({
      ...common,
      composition,
      output,
      frame,
      scale: job.scale && job.scale > 0 ? job.scale : 1, // thumbnails: 2x pixels, sharper after YouTube's downscale
      imageFormat: output.toLowerCase().endsWith('.jpg') || output.toLowerCase().endsWith('.jpeg') ? 'jpeg' : 'png',
      jpegQuality: 92, // a 2x JPEG stays well under YouTube's 2 MB thumbnail limit
      overwrite: true,
    });
    say('PROGRESS 1.0000');
  } else {
    let last = -1;
    const cpu = os.cpus()?.length || 4;
    const concurrency = job.concurrency && job.concurrency > 0 ? job.concurrency : Math.max(1, Math.min(8, Math.floor(cpu / 2)));
    await renderMedia({
      ...common,
      composition,
      codec: 'h264',
      outputLocation: output,
      crf: typeof job.crf === 'number' ? job.crf : 18,
      pixelFormat: 'yuv420p',
      concurrency,
      overwrite: true,
      onProgress: ({ progress }) => {
        const p = Math.round(progress * 10000) / 10000;
        if (p - last >= 0.005 || (p >= 1 && last < 1)) {
          last = p;
          say(`PROGRESS ${p.toFixed(4)}`);
        }
      },
    });
  }
  if (!fs.existsSync(output)) fail(`render finished but ${output} was not written`);
  say(`DONE ${output}`);
}

main().then(
  () => process.exit(0),
  (err) => fail(err && err.stack ? err.message : err),
);
