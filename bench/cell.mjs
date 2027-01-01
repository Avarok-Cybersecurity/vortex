// One measurement cell in a fresh process: node bench/cell.mjs <impl> <workload> <threads>
// Prints one JSON line.
import { create } from './impls.mjs';
import { WORKLOADS } from './workloads.mjs';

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

const microseconds = (since) => Number(process.hrtime.bigint() - since) / 1000;
const median = (xs) => xs.sort((a, b) => a - b)[xs.length >> 1];

async function start (create, pools) {
  const constructed = [];
  const answered = [];
  for (let i = 0; i < pools; i++) {
    const t0 = process.hrtime.bigint();
    const pool = await create();
    constructed.push(microseconds(t0));
    await pool.ready;
    if (await pool.run(i) !== i) throw new Error('wrong result');
    answered.push(microseconds(t0));
    await pool.close();
  }
  return { constructUs: median(constructed), firstResultUs: median(answered) };
}

const [impl, workload, threadsArg] = process.argv.slice(2);
const w = WORKLOADS[workload];
if (!w || !impl || !threadsArg) throw new Error('usage: cell.mjs <impl> <workload> <threads>');
const threads = Number(threadsArg);
const open = () => create(impl, w.fn, threads);

async function measure () {
  if (w.kind === 'start') {
    await start(open, w.warmup);
    return start(open, w.tasks);
  }
  const pool = await open();
  await pool.ready;
  if (w.kind === 'throughput') await throughput(pool, w.warmup, w.window);
  else await latency(pool, w.warmup);
  const result = w.kind === 'throughput' ? await throughput(pool, w.tasks, w.window) : await latency(pool, w.tasks);
  await pool.close();
  return result;
}

const result = await measure();
process.stdout.write(JSON.stringify({ impl, workload, threads, ...result }) + '\n');
process.exit(0);
