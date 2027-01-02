// Where start-up time goes: node bench/profile/start.mjs <threads> <samples> [core]
// Floors (bare worker_threads), then vortex split into phases (bench/profile/instrument.mjs),
// then vortex and piscina from outside. All times are ms, medians.
// Pools are made one after another, each closed before the next, as bench/cell.mjs does.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setImmediate as turn } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';

import { instrumentedBuild } from './instrument.mjs';

const [threadsArg, samplesArg, core = 'js'] = process.argv.slice(2);
if (!threadsArg || !samplesArg) throw new Error('usage: start.mjs <threads> <samples> [core]');
const threads = Number(threadsArg);
const samples = Number(samplesArg);
const WARMUP = 5;
const require = createRequire(import.meta.url);
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const echo = here('../workers/echo.cjs');
const abs = () => Number(process.hrtime.bigint()) / 1e6;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const exited = (w) => new Promise((resolve) => w.once('exit', resolve));

/** Bare workers: `threads` started together, until the first one answers (or is online). */
async function floor (file, message) {
  const t0 = abs();
  const workers = Array.from({ length: threads }, () => new Worker(here(file)));
  const constructed = abs() - t0;
  const exits = workers.map(exited);
  const first = await new Promise((resolve) => {
    for (const w of workers) w.once(message === undefined ? 'online' : 'message', () => resolve(abs() - t0));
    if (message !== undefined) for (const w of workers) w.postMessage(message);
  });
  for (const w of workers) void w.terminate();
  await Promise.all(exits);
  return { constructed, first };
}

async function pool (path, extra, profiled) {
  const Pool = require(path);
  const t0 = abs();
  const p = new Pool({ filename: echo, minThreads: threads, maxThreads: threads, ...extra });
  const constructed = abs() - t0;
  const marks = [];
  if (profiled) p.on('message', (m) => { if (m.__profile) marks.push(m.__profile); });
  let online = 0;
  for (const w of p.threads) w.once('online', () => { online ||= abs() - t0; });
  if (await p.run(7) !== 7) throw new Error('wrong result');
  const first = abs() - t0;
  const out = { constructed, online, first };
  if (profiled) {
    // The worker that was furthest along when the result came back ran the task.
    while (marks.length === 0) await turn();
    const w = marks.sort((a, b) => a.runtime - b.runtime)[0];
    Object.assign(out, {
      untilFile: w.file - t0, builtins3: w.required - w.file, message: w.source - w.required,
      compile: w.compiled - w.source, cached: w.cached, modules: w.loaded - w.compiled,
      awaitStartup: w.startup - w.loaded, handler: w.handler - w.startup, runtime: w.runtime - w.handler,
      firstTask: t0 + first - w.runtime, files: w.files, builtins: w.builtins
    });
  }
  await p.destroy();
  return out;
}

async function series (label, once) {
  for (let i = 0; i < WARMUP; i++) await once();
  const runs = [];
  for (let i = 0; i < samples; i++) runs.push(await once());
  const row = { what: label, threads };
  for (const key of Object.keys(runs[0])) row[key] = Number(median(runs.map((r) => r[key])).toFixed(3));
  process.stdout.write(JSON.stringify(row) + '\n');
}

const probe = instrumentedBuild();
await series('floor: empty worker, first online', () => floor('./floor-empty.cjs'));
await series('floor: one message answered', () => floor('./floor-echo.cjs', 1));
await series('floor: task file imported, one task answered', () => floor('./floor-import.cjs', { filename: echo, task: 1 }));
await series('floor: task file required, one task answered', () => floor('./floor-import.cjs', { filename: echo, task: 1, viaRequire: true }));
await series(`vortex (${core} core), phases`, () => pool(probe, { core }, true));
await series(`vortex (${core} core)`, () => pool('../../dist/main.js', { core }, false));
await series('piscina 5.4.0', () => pool('piscina-5.4.0', {}, false));
process.exit(0);
