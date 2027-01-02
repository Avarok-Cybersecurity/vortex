// What the slowest round trips do: node bench/profile/tail.mjs <threads> <tasks> <impl,...>
// One task at a time, as bench/cell.mjs's latency workload. Per implementation: percentiles,
// how the slowest 1% are spread over the run, the main thread's garbage collections, and for
// vortex (an instrumented copy) how long its worker's idle waits lasted and the spin rate
// it calibrated against the rate the same probe gives after the run. Times are µs.
import { createRequire } from 'node:module';
import { PerformanceObserver } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import { instrumentedBuild } from './instrument.mjs';

const [threadsArg, tasksArg, implArg] = process.argv.slice(2);
if (!threadsArg || !tasksArg || !implArg) throw new Error('usage: tail.mjs <threads> <tasks> <impl,...>');
const threads = Number(threadsArg);
const tasks = Number(tasksArg);
const WARMUP = 2000;
const require = createRequire(import.meta.url);
const filename = fileURLToPath(new URL('./idle-report.cjs', import.meta.url));
const probe = instrumentedBuild();

function open (impl) {
  if (impl.startsWith('piscina')) return new (require(impl.replace('@', '-')))({ filename, minThreads: threads, maxThreads: threads });
  return new (require(probe))({ filename, minThreads: threads, maxThreads: threads, core: impl.split(':')[1] });
}

async function measure (impl) {
  const pool = open(impl);
  for (let i = 0; i < WARMUP; i++) await pool.run(i);
  const gc = { count: 0, us: 0 };
  const observer = new PerformanceObserver((list) => { for (const e of list.getEntries()) { gc.count++; gc.us += e.duration * 1000; } });
  observer.observe({ entryTypes: ['gc'] });
  const samples = new Float64Array(tasks);
  for (let i = 0; i < tasks; i++) {
    const t0 = process.hrtime.bigint();
    if (await pool.run(i) !== i) throw new Error('wrong result');
    samples[i] = Number(process.hrtime.bigint() - t0) / 1000;
  }
  observer.disconnect();
  const sorted = Float64Array.from(samples).sort();
  const at = (p) => Number(sorted[Math.min(tasks - 1, Math.floor(p / 100 * tasks))].toFixed(1));
  const threshold = at(99);
  const slow = [];
  samples.forEach((us, i) => { if (us >= threshold) slow.push(i); });
  const gaps = slow.slice(1).map((i, k) => i - slow[k]).sort((a, b) => a - b);
  const idle = impl.startsWith('piscina') ? undefined : await pool.run(-1);
  await pool.destroy();
  return {
    impl, threads, p50: at(50), p90: at(90), p95: at(95), p99: threshold, p999: at(99.9), max: at(100),
    slowest1pct: { count: slow.length, adjacent: gaps.filter((g) => g === 1).length, medianGap: gaps[gaps.length >> 1] },
    gc: { count: gc.count, us: Math.round(gc.us) }, idle
  };
}

for (const impl of implArg.split(',')) process.stdout.write(JSON.stringify(await measure(impl)) + '\n');
process.exit(0);
