// One measurement cell in a fresh process: node bench/cell.mjs <impl> <workload> <threads>
// Prints one JSON line. Iteration counts are fixed per workload (no time-based runs).
import { create } from './impls.mjs';

export const WORKLOADS = {
  // Throughput: `tasks` tasks, at most `window` in flight.
  echo: { fn: 'echo', kind: 'throughput', tasks: 200000, window: 1024, warmup: 5000 },
  obj: { fn: 'obj', kind: 'throughput', tasks: 100000, window: 1024, warmup: 5000 },
  spin50: { fn: 'spin50', kind: 'throughput', tasks: 40000, window: 1024, warmup: 2000 },
  // Latency: one task at a time, round trip per task.
  latency: { fn: 'echo', kind: 'latency', tasks: 20000, warmup: 2000 }
};

async function throughput (pool, tasks, window) {
  let next = 0;
  let done = 0;
  const start = process.hrtime.bigint();
  await new Promise((resolve, reject) => {
    const submit = () => {
      const i = next++;
      pool.run(i).then((r) => {
        if (r !== i && !(typeof r === 'object' && r.v === i)) reject(new Error(`wrong result ${JSON.stringify(r)} for ${i}`));
        if (++done === tasks) resolve();
        else if (next < tasks) submit();
      }, reject);
    };
    for (let k = 0; k < Math.min(window, tasks); k++) submit();
  });
  const seconds = Number(process.hrtime.bigint() - start) / 1e9;
  return { tasksPerSec: tasks / seconds, seconds };
}

async function latency (pool, tasks) {
  const samples = new Float64Array(tasks);
  for (let i = 0; i < tasks; i++) {
    const t0 = process.hrtime.bigint();
    if (await pool.run(i) !== i) throw new Error('wrong result');
    samples[i] = Number(process.hrtime.bigint() - t0) / 1000;
  }
  samples.sort();
  const at = (p) => samples[Math.min(tasks - 1, Math.floor(p / 100 * tasks))];
  return { p50us: at(50), p99us: at(99), meanUs: samples.reduce((a, b) => a + b, 0) / tasks };
}

const [impl, workload, threadsArg] = process.argv.slice(2);
const w = WORKLOADS[workload];
if (!w || !impl || !threadsArg) throw new Error('usage: cell.mjs <impl> <workload> <threads>');
const threads = Number(threadsArg);
const pool = await create(impl, w.fn, threads);
await pool.ready;
if (w.kind === 'throughput') await throughput(pool, w.warmup, w.window);
else await latency(pool, w.warmup);
const result = w.kind === 'throughput' ? await throughput(pool, w.tasks, w.window) : await latency(pool, w.tasks);
await pool.close();
process.stdout.write(JSON.stringify({ impl, workload, threads, ...result }) + '\n');
process.exit(0);
