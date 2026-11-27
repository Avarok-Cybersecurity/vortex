// Worker side of smoke.mjs: doubles the u32 payload of every task it takes.
import { parentPort, workerData } from 'node:worker_threads';

// The stack top comes from the main thread: until __stack_pointer is set this instance
// shares the linker's default stack with every other instance, so it must not call
// any export before the assignment below.
const { module, memory, base, worker, epochMs, stackTop } = workerData;
const SLOT_BYTES = 8, EMPTY = 0xFFFFFFFF;
const now = () => (performance.timeOrigin + performance.now() - epochMs) * 1000;
const { exports: v } = new WebAssembly.Instance(module, { env: { memory }, vortex: { vortex_now_us: now } });
v.__stack_pointer.value = stackTop;
const arena = v.vortex_arena(base);
parentPort.postMessage('ready');

for (;;) {
  const t = v.vortex_take(base, worker, 0, now()) >>> 0; // wasm i32 results are signed in JS
  if (t === EMPTY) { v.vortex_idle_wait(base, worker); continue; }
  const start = now();
  const view = new Uint32Array(memory.buffer);
  const at = (arena + (t & 0xFFFF) * SLOT_BYTES) >>> 2;
  view[at] = view[at] * 2;
  v.vortex_finish(base, worker, t, now() - start);
}
