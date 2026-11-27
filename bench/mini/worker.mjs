// Ablation worker: takes tickets, runs the task function synchronously, writes the
// result into the slot, finishes, and blocks when idle (vortex's 'sync' mode).
import { workerData, parentPort } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { attachWorker } from './backends.mjs';

const fn = createRequire(import.meta.url)('../workers/fns.cjs')[workerData.fn];
const { backend, handle, index } = workerData;
const c = attachWorker(backend, handle, index);
parentPort.postMessage('ready');
const INELIGIBLE = 0xFFFFFFFE;
for (;;) {
  const t = c.next();
  if (t === c.empty || t === INELIGIBLE) { c.idle(); continue; }
  const start = performance.now();
  const result = fn(c.arena.read(t));
  if (!c.arena.write(t, result, 0)) throw new Error('ablation pools carry lane-1 values only');
  c.finish(t, (performance.now() - start) * 1000);
}
