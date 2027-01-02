// One fresh process: loads a pool library, makes its first pool and takes one result.
// node bench/profile/first-child.mjs <path of the library's main file> <threads> <core|-> <profiled: 0|1>
// Prints one JSON line of absolute durations in ms. Run by bench/profile/first.mjs.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setImmediate as turn } from 'node:timers/promises';

const [path, threadsArg, core, profiled] = process.argv.slice(2);
const threads = Number(threadsArg);
const require = createRequire(import.meta.url);
const echo = fileURLToPath(new URL('../workers/echo.cjs', import.meta.url));
const abs = () => Number(process.hrtime.bigint()) / 1e6;

const t0 = abs();
const Pool = require(path);
const loaded = abs();
const pool = new Pool({ filename: echo, minThreads: threads, maxThreads: threads, ...(core === '-' ? {} : { core }) });
const constructed = abs();
const marks = [];
if (profiled === '1') pool.on('message', (m) => { if (m.__profile) marks.push(m.__profile); });
// When each thread began to run JavaScript, as the main thread hears of it.
const online = [];
for (const thread of pool.threads) thread.once('online', () => online.push(abs()));
const busy = performance.eventLoopUtilization();
if (await pool.run(7) !== 7) throw new Error('wrong result');
const first = abs();
const out = {
  load: loaded - t0,
  construct: constructed - loaded,
  afterConstruct: first - constructed,
  mainBusy: performance.eventLoopUtilization(busy).active,
  firstOnline: online.length > 0 ? online[0] - constructed : first - constructed,
  onlineByFirstResult: online.length
};
if (profiled === '1') {
  while (marks.length < threads) await turn();
  // The worker that was furthest along when the result came back ran the task.
  const w = marks.sort((a, b) => a.runtime - b.runtime)[0];
  Object.assign(out, {
    untilFile: w.file - constructed,
    builtins3: w.required - w.file,
    message: w.source - w.required,
    compile: w.compiled - w.source,
    modules: w.loaded - w.compiled,
    handler: w.handler - w.startup,
    runtime: w.runtime - w.handler,
    firstTask: first - w.runtime,
    lastWorkerBehind: Math.max(...marks.map((m) => m.runtime)) - w.runtime
  });
}
process.stdout.write(JSON.stringify(out) + '\n');
await pool.destroy();
process.exit(0);
