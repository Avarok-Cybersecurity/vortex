// What a pool costs besides time per task, in a fresh process: node bench/profile/costs.mjs <impl> <threads>
// Prints one JSON line: memory per thread, CPU used while idle, and the main thread's event
// loop delay while 1024 tasks are kept in flight. `impl` as in bench/impls.mjs.
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

import { create } from '../impls.mjs';

const [impl, threadsArg] = process.argv.slice(2);
if (!impl || !threadsArg) throw new Error('usage: costs.mjs <impl> <threads>');
const threads = Number(threadsArg);
const IDLE_MS = 3000;
const TASKS = 100000;
const WINDOW = 1024;
const cpuMs = (usage) => (usage.user + usage.system) / 1000;

async function busy (pool, tasks) {
  let next = 0;
  let done = 0;
  await new Promise((resolve, reject) => {
    const submit = () => {
      pool.run(next++).then(() => {
        if (++done === tasks) resolve();
        else if (next < tasks) submit();
      }, reject);
    };
    for (let k = 0; k < WINDOW; k++) submit();
  });
}

globalThis.gc?.();
const rssBefore = process.memoryUsage.rss();
const pool = await create(impl, 'echo', threads);
await pool.ready;
// Every worker has started and run tasks before memory is read.
await busy(pool, 20 * WINDOW);
await sleep(500);
const rssPerThreadKiB = (process.memoryUsage.rss() - rssBefore) / threads / 1024;

const idleStart = process.cpuUsage();
await sleep(IDLE_MS);
const idleCpuMsPerSecond = cpuMs(process.cpuUsage(idleStart)) / (IDLE_MS / 1000);

// The first second after work stops: a spin that outlives the work shows here.
await busy(pool, WINDOW);
const afterStart = process.cpuUsage();
await sleep(1000);
const cpuMsInSecondAfterWork = cpuMs(process.cpuUsage(afterStart));

const loop = monitorEventLoopDelay({ resolution: 1 });
loop.enable();
const busyStart = process.cpuUsage();
const t0 = performance.now();
await busy(pool, TASKS);
const seconds = (performance.now() - t0) / 1000;
loop.disable();
const cpuMsPerTask = cpuMs(process.cpuUsage(busyStart)) / TASKS;
await pool.close();

const ms = (ns) => Number((ns / 1e6).toFixed(3));
process.stdout.write(JSON.stringify({
  impl,
  threads,
  rssPerThreadKiB: Math.round(rssPerThreadKiB),
  idleCpuMsPerSecond: Number(idleCpuMsPerSecond.toFixed(2)),
  cpuMsInSecondAfterWork: Number(cpuMsInSecondAfterWork.toFixed(2)),
  busyCpuUsPerTask: Number((cpuMsPerTask * 1000).toFixed(2)),
  busyTasksPerSec: Math.round(TASKS / seconds),
  loopDelayMs: { p50: ms(loop.percentile(50)), p99: ms(loop.percentile(99)), max: ms(loop.max) }
}) + '\n');
process.exit(0);
