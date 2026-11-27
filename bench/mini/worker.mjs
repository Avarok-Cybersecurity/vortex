// Ablation worker: takes tickets, runs the task function synchronously, writes the
// result into the slot and finishes. Idle: blocks on its futex word (vortex's 'sync'
// mode), or with `portWakeWorker` returns to its event loop until the main thread posts
// a wake message. With `portWakeMain` it posts each completion to the main thread
// instead of relying on the main thread's Atomics.waitAsync.
import { workerData, parentPort } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { attachWorker } from './backends.mjs';

const fn = createRequire(import.meta.url)('../workers/fns.cjs')[workerData.fn];
const { backend, handle, index, portWakeWorker, portWakeMain } = workerData;
const c = attachWorker(backend, handle, index);
const INELIGIBLE = 0xFFFFFFFE;

function run (t) {
  const start = performance.now();
  const result = fn(c.arena.read(t));
  if (!c.arena.write(t, result, 0)) throw new Error('ablation pools carry lane-1 values only');
  c.finish(t, (performance.now() - start) * 1000);
  if (portWakeMain) parentPort.postMessage(0);
}

parentPort.postMessage('ready');
if (portWakeWorker) {
  parentPort.on('message', () => {
    let t;
    while ((t = c.next()) !== c.empty && t !== INELIGIBLE) run(t);
  });
} else {
  for (;;) {
    const t = c.next();
    if (t === c.empty || t === INELIGIBLE) { c.idle(); continue; }
    run(t);
  }
}
