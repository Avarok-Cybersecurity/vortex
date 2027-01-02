// Uniform core interface over the three ablation backends.
//   wasm-push: the shipped vortex core, push mode (vortex_assign / vortex_next)
//   wasm-pull: the same core, pull mode with prefetch (vortex_publish / vortex_take)
//   js-push:   js-core.mjs, the push algorithms in plain JS Atomics
import { createRequire } from 'node:module';
import { JsCore, jsCoreWords } from './js-core.mjs';

const require = createRequire(import.meta.url);
const { createRustRegion: createRegion } = require('../../dist/wasm/module.js');
const { instantiate } = require('../../dist/wasm/instance.js');
const nowMs = () => performance.timeOrigin + performance.now();
const { Arena } = require('../../dist/wasm/codec.js');
const { SLOT_BYTES, STACK_BYTES, SPIN_CAP_US, SPIN_PROBE_ITERATIONS } = require('../../dist/config/tuning.js');

const EMPTY = 0xFFFFFFFF;
const u = (x) => x >>> 0;

/** Main side. Returns { core, arena, i32, seqIndex, handle } where handle goes to workers. */
export function createMain (backend, { slots, workers }) {
  if (backend === 'js-push') {
    const sab = new SharedArrayBuffer(jsCoreWords({ slots, workers }) * 4);
    const arenaSab = new SharedArrayBuffer(slots * SLOT_BYTES);
    const cfg = { slots, workers, spinCapUs: SPIN_CAP_US };
    const js = new JsCore(sab, cfg);
    js.init();
    return {
      core: {
        reserve: () => { const t = js.reserve(); return t === -1 ? null : t; },
        submit: (t, w) => js.assign(t, w),
        drain: (cb) => js.drain(cb),
        release: (t) => js.release(t),
        arm: () => js.arm()
      },
      arena: new Arena({ buffer: arenaSab }, 0, SLOT_BYTES),
      i32: js.a,
      seqIndex: js.seqIndex(),
      handle: { sab, arenaSab, cfg }
    };
  }
  const region = createRegion({ slots, workers, workerHistograms: false, spinCapUs: SPIN_CAP_US, slotBytes: SLOT_BYTES, stackBytes: STACK_BYTES });
  const { api: v, base, memory, module } = region;
  const epochMs = nowMs();
  const out = () => u(v.vortex_out(base)) >>> 2;
  const i32 = new Int32Array(memory.buffer);
  const pull = backend === 'wasm-pull';
  return {
    core: {
      reserve: () => { const t = u(v.vortex_reserve(base)); return t === EMPTY ? null : t; },
      submit: pull
        ? (t) => v.vortex_publish(base, t, 0, (nowMs() - epochMs) * 1000)
        : (t, w) => v.vortex_assign(base, t, w, 0),
      drain: (cb) => {
        const n = u(v.vortex_drain(base));
        const o = out();
        const ts = [];
        for (let i = 0; i < n; i++) ts.push(u(i32[o + i]));
        for (const t of ts) cb(t);
      },
      release: (t) => v.vortex_release(base, t),
      arm: () => v.vortex_arm(base)
    },
    arena: new Arena(memory, u(v.vortex_arena(base)), SLOT_BYTES),
    i32,
    seqIndex: u(v.vortex_seq_addr(base)) >>> 2,
    handle: { module, memory, base, epochMs, arena: u(v.vortex_arena(base)), stackTops: Array.from({ length: workers }, (_, w) => u(v.vortex_stack_top(base, w))) }
  };
}

/** Worker side: { next(), finish(t, runUs), idle(), arena }. */
export function attachWorker (backend, handle, w) {
  if (backend === 'js-push') {
    const js = new JsCore(handle.sab, handle.cfg);
    return {
      next: () => js.next(w),
      finish: (t) => js.finish(w, t),
      idle: () => js.idleWait(w),
      arena: new Arena({ buffer: handle.arenaSab }, 0, SLOT_BYTES),
      empty: -1
    };
  }
  const v = instantiate(handle.module, handle.memory);
  v.__stack_pointer.value = handle.stackTops[w];
  const { base } = handle;
  const pull = backend === 'wasm-pull';
  const now = () => (nowMs() - handle.epochMs) * 1000;
  // Time the spin's check once (one probe, unlike the shim's 2 ms window), so the spin counts iterations.
  v.vortex_spin_probe(base, w, SPIN_PROBE_ITERATIONS);
  const t0 = performance.now();
  v.vortex_spin_probe(base, w, SPIN_PROBE_ITERATIONS);
  const spins = Math.max(1, Math.round(SPIN_PROBE_ITERATIONS / Math.max((performance.now() - t0) * 1000, 1)));
  return {
    next: pull ? () => u(v.vortex_take(base, w, 0, now())) : () => u(v.vortex_next(base, w, 0)),
    finish: pull ? (t, us) => v.vortex_finish(base, w, t, us) : (t, us) => v.vortex_finish_assigned(base, w, t, us >>> 0, Math.floor(us / 0x100000000)),
    idle: pull ? () => v.vortex_idle_wait(base, w, spins) : () => v.vortex_idle_wait_assigned(base, w, spins),
    arena: new Arena(handle.memory, handle.arena, SLOT_BYTES),
    empty: EMPTY
  };
}
