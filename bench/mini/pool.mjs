// Minimal pool over one backend: least-busy placement (push) or a prefetching ring
// (pull), one Atomics.waitAsync for completions. Lane-1 values only. Ablation only.
import { Worker } from 'node:worker_threads';
import { createMain } from './backends.mjs';

/** Tasks the pull ring may hold ahead of the workers (prefetch depth). */
const PULL_SLOTS = 256;

export class MiniPool {
  constructor ({ backend, threads, fn, portWakeWorker, portWakeMain }) {
    this.portWakeWorker = portWakeWorker;
    this.portWakeMain = portWakeMain;
    this.pull = backend === 'wasm-pull';
    const slots = this.pull ? PULL_SLOTS : threads * 2;
    const m = createMain(backend, { slots, workers: threads });
    Object.assign(this, { core: m.core, arena: m.arena, i32: m.i32, seqIndex: m.seqIndex });
    this.queue = [];
    this.owners = new Map();
    this.busy = new Array(threads).fill(0);
    this.armed = false;
    this.workers = Array.from({ length: threads }, (_, index) =>
      new Worker(new URL('./worker.mjs', import.meta.url), { workerData: { backend, handle: m.handle, index, fn, portWakeWorker, portWakeMain } }));
    this.ready = Promise.all(this.workers.map((w) => new Promise((resolve, reject) => {
      w.once('message', () => {
        if (portWakeMain) w.on('message', () => this.#drain());
        resolve();
      });
      w.once('error', reject);
    })));
  }

  run (arg) {
    return new Promise((resolve, reject) => {
      this.queue.push({ arg, resolve, reject });
      this.#pump();
    });
  }

  #pump () {
    while (this.queue.length > 0) {
      const w = this.pull ? 0 : this.busy.indexOf(0);
      if (w === -1) break;
      const t = this.core.reserve();
      if (t === null) break;
      const job = this.queue.shift();
      if (!this.arena.write(t, job.arg, 1)) throw new Error('lane-1 values only');
      job.w = w;
      this.owners.set(t, job);
      if (!this.pull) this.busy[w] = 1;
      this.core.submit(t, w);
      if (this.portWakeWorker) this.workers[w].postMessage(0);
    }
    this.#arm();
  }

  #arm () {
    if (this.portWakeMain) return;
    if (this.armed || this.owners.size === 0) return;
    this.armed = true;
    const expected = this.core.arm();
    const r = expected < 0 ? null : Atomics.waitAsync(this.i32, this.seqIndex, expected | 0);
    const wake = () => { this.armed = false; this.#drain(); };
    if (r !== null && r.async) r.value.then(wake);
    else queueMicrotask(wake);
  }

  #drain () {
    this.core.drain((t) => {
      const job = this.owners.get(t);
      const result = this.arena.read(t);
      this.owners.delete(t);
      this.core.release(t);
      if (!this.pull) this.busy[job.w] = 0;
      job.resolve(result);
    });
    this.#pump();
  }

  async close () {
    await Promise.all(this.workers.map((w) => w.terminate()));
  }
}
