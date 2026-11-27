// Smoke test of the shared-memory module in real worker_threads (test-only harness).
// Usage: node smoke.mjs <vortex_wasm.wasm> <tasks> <workers>
import { readFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const [wasmPath, tasksArg, workersArg] = process.argv.slice(2);
if (!wasmPath || !tasksArg || !workersArg) throw new Error('usage: smoke.mjs <wasm> <tasks> <workers>');
const TASKS = Number(tasksArg);
const WORKERS = Number(workersArg);
// Test shape, stated explicitly: 64 slots, 8-byte payloads, 64 KiB stacks, 20 µs spin cap.
const SLOTS = 64, SLOT_BYTES = 8, STACK_BYTES = 65536, SPIN_CAP_US = 20, MAX_PAGES = 16384;
const EMPTY = 0xFFFFFFFF, NO_SLOT = 0xFFFFFFFF;

const module = new WebAssembly.Module(readFileSync(wasmPath));
const memory = new WebAssembly.Memory({ initial: 32, maximum: MAX_PAGES, shared: true });
const epochMs = performance.timeOrigin + performance.now();
const imports = { env: { memory }, vortex: { vortex_now_us: () => (performance.timeOrigin + performance.now() - epochMs) * 1000 } };
const { exports: v } = new WebAssembly.Instance(module, imports);

const base = v.vortex_create(SLOTS, WORKERS, 0, SPIN_CAP_US, SLOT_BYTES, STACK_BYTES);
assert.notEqual(base, 0, 'vortex_create failed');
const arena = v.vortex_arena(base);
const seqIndex = v.vortex_seq_addr(base) >>> 2;

const workerUrl = new URL('./smoke-worker.mjs', import.meta.url);
const workers = Array.from({ length: WORKERS }, (_, w) =>
  new Worker(fileURLToPath(workerUrl), { workerData: { module, memory, base, worker: w, epochMs, stackTop: v.vortex_stack_top(base, w) } }));
await Promise.all(workers.map((wk) => new Promise((res, rej) => { wk.once('message', res); wk.once('error', rej); })));

const u32 = () => new Uint32Array(memory.buffer);
const expected = new Map();
let submitted = 0, delivered = 0;
while (delivered < TASKS) {
  while (submitted < TASKS) {
    const t = v.vortex_reserve(base) >>> 0; // wasm i32 results are signed in JS
    if (t === NO_SLOT) break;
    u32()[(arena + (t & 0xFFFF) * SLOT_BYTES) >>> 2] = submitted;
    expected.set(t, submitted);
    v.vortex_publish(base, t, 0, imports.vortex.vortex_now_us());
    submitted++;
  }
  const n = v.vortex_drain(base);
  const out = v.vortex_out(base) >>> 2;
  const view = u32();
  const tickets = Array.from({ length: n }, (_, i) => view[out + i]);
  for (const t of tickets) {
    const input = expected.get(t);
    assert.equal(view[(arena + (t & 0xFFFF) * SLOT_BYTES) >>> 2], input * 2, `wrong result for task ${input}`);
    expected.delete(t);
    v.vortex_release(base, t);
  }
  delivered += n;
  if (n === 0) {
    const value = v.vortex_arm(base);
    if (value >= 0) {
      const r = Atomics.waitAsync(new Int32Array(memory.buffer), seqIndex, value | 0);
      if (r.async) await r.value;
    }
  }
}
assert.equal(expected.size, 0);
assert.equal(v.vortex_hist_count(base, 0), TASKS);
await Promise.all(workers.map((wk) => wk.terminate()));
for (let w = 0; w < WORKERS; w++) assert.equal(v.vortex_recover(base, w), 0, `worker ${w} still owned slots`);
console.log(`ok tasks=${TASKS} workers=${WORKERS} runTime.count=${v.vortex_hist_count(base, 0)} waitTime.p50us=${v.vortex_hist_percentile(base, 1, 50)}`);
