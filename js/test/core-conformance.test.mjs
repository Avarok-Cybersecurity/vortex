// The two cores implement one layout and protocol (docs/design/10-core-spec.md). These
// tests hold them to it: identical offsets for every config, and byte-identical regions
// after the same random sequence of operations, with identical results at every step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createRegion, coreLimits } = require('../../dist/core/backend.js');
const { plan } = require('../../dist/core/layout.js');
const { rustPlanner } = require('../../dist/wasm/module.js');

const u = (x) => x >>> 0;
const configs = [
  { slots: 1, workers: 1, workerHistograms: false, spinCapUs: 0, slotBytes: 8, stackBytes: 16 },
  { slots: 8, workers: 2, workerHistograms: true, spinCapUs: 50, slotBytes: 256, stackBytes: 32768 },
  { slots: 33, workers: 40, workerHistograms: true, spinCapUs: 7, slotBytes: 64, stackBytes: 1024 },
  { slots: 1100, workers: 64, workerHistograms: false, spinCapUs: 50, slotBytes: 256, stackBytes: 32768 }
];

test('both cores accept the same limits', () => {
  const p = rustPlanner();
  assert.deepStrictEqual(coreLimits, { maxWorkers: u(p.vortex_max_workers()), maxSlots: u(p.vortex_max_slots()) });
});

test('both cores reject and size configs identically', () => {
  const p = rustPlanner();
  const bad = [{ slots: 0 }, { slots: 0xFFF1 }, { workers: 0 }, { workers: 4096 }, { slotBytes: 12 }, { stackBytes: 8 }];
  for (const c of [...configs, ...bad.map((b) => ({ ...configs[1], ...b }))]) {
    const rust = u(p.vortex_plan_bytes(c.slots, c.workers, c.workerHistograms ? 1 : 0, c.spinCapUs, c.slotBytes, c.stackBytes));
    assert.strictEqual(plan(c)?.total ?? 0, rust, JSON.stringify(c));
  }
});

test('every address the shim uses is at the same offset from the base', () => {
  for (const c of configs) {
    const js = createRegion('js', c);
    const rust = createRegion('rust', c);
    const rel = (r, f) => u(f(r.api, r.base)) - r.base;
    for (const f of [(a, b) => a.vortex_arena(b), (a, b) => a.vortex_out(b), (a, b) => a.vortex_seq_addr(b)]) {
      assert.strictEqual(rel(js, f), rel(rust, f), JSON.stringify(c));
    }
    for (let w = 0; w < c.workers; w++) {
      assert.strictEqual(rel(js, (a, b) => a.vortex_park_word(b, w)), rel(rust, (a, b) => a.vortex_park_word(b, w)));
    }
  }
});

/** Deterministic PRNG (mulberry32), so a failure names a reproducible seed. */
function rng (seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bytes from the base to the arena: Meta, both word arrays and the out buffer. */
const regionBytes = (r) => Buffer.from(r.memory.buffer, r.base, plan(configOf(r)).arenaOff);
const configOf = (r) => r.config;

const EMPTY = 0xFFFFFFFF;
const INELIGIBLE = 0xFFFFFFFE;

/** Out-buffer words of a core (drain and recover write there). */
const outWords = (r, n) => Array.from(new Uint32Array(r.memory.buffer, u(r.api.vortex_out(r.base)), n));

/** One random step that follows the shim's protocol, so sequences run long. The model
 * is updated from the first core's results, which the step asserts the second matches. */
function step (cores, m, pick) {
  const any = (list) => (list.length === 0 ? undefined : list[pick(list.length)]);
  const w = pick(m.workers);
  const x = pick(5000);
  const placedStaged = [...m.placed].filter(([, p]) => p.staged).map(([t]) => t);
  const choices = [
    ['reserve', (a, b) => u(a.vortex_reserve(b)), (r) => { if (r !== EMPTY) m.reserved.push(r); }],
    ['assign', any(m.reserved), (t) => (a, b) => a.vortex_assign(b, t, w, 0), (t) => place(m, t, w, false)],
    ['stage', any(m.reserved), (t) => (a, b) => a.vortex_stage(b, t, w, 0), (t) => place(m, t, w, true)],
    ['unstage', any(placedStaged), (t) => (a, b) => u(a.vortex_unstage(b, t, m.placed.get(t).w)), (t, r) => { if (r === 1) { m.withdrawn.set(t, m.placed.get(t)); m.placed.delete(t); } }],
    ['reclaim', any([...m.withdrawn.keys()]), (t) => (a, b) => u(a.vortex_reclaim(b, t, m.withdrawn.get(t).w)), (t, r) => { if (r === 1) m.withdrawn.delete(t); }],
    ['next', (a, b) => u(a.vortex_next(b, w, x % 2)), (r) => { if (r !== EMPTY && r !== INELIGIBLE) { m.placed.delete(r); m.running.set(r, w); } }],
    ['finish', any([...m.running.keys()]), (t) => (a, b) => u(a.vortex_finish_assigned(b, m.running.get(t), t, 3 + x, x % 3)), (t) => m.running.delete(t)],
    ['drain', (a, b, r) => {
      const n = u(a.vortex_drain(b));
      const ts = outWords(r, n);
      if (x % 2 === 0) ts.forEach((t) => a.vortex_release(b, t));
      else a.vortex_release_drained(b, n);
      return ts.join(',');
    }, () => {}],
    ['arm', (a, b) => a.vortex_arm(b) + ':' + a.vortex_prepare_wait(b, w), () => {}],
    ['recover', (a, b, r) => {
      a.vortex_withdraw(b, w);
      const n = u(a.vortex_recover(b, w));
      const pairs = outWords(r, 2 * n);
      for (let k = 0; k < n; k++) if (pairs[2 * k + 1] === 2) a.vortex_release(b, pairs[2 * k]);
      return pairs.join(',');
    }, () => { for (const map of [m.placed, m.running, m.withdrawn]) for (const [t, p] of map) if ((p.w ?? p) === w) map.delete(t); }],
    ['hist', (a, b) => { a.vortex_hist_record(b, x % 2, 1 + x, x % 5 === 0 ? 1 + (x % 3) : 0); return a.vortex_hist_percentile(b, 0, 50) + ':' + a.vortex_hist_count(b, 1) + ':' + a.vortex_hist_max(b, x % 2); }, () => {}]
  ];
  const [name, ...rest] = choices[pick(choices.length)];
  let op = rest[0];
  let after = rest[1];
  let ticket;
  if (rest.length === 3) {
    ticket = rest[0];
    if (ticket === undefined) return null;
    op = rest[1](ticket);
    after = (r) => rest[2](ticket, r);
  }
  const results = cores.map((r) => {
    try { return String(op(r.api, r.base, r)); } catch (e) { return `throw ${e.message}`; }
  });
  return { name, results, apply: () => after(Number(results[0])) };
}

function place (m, t, w, staged) {
  m.reserved.splice(m.reserved.indexOf(t), 1);
  m.placed.set(t, { w, staged });
}

function run (seed, c, steps) {
  const cores = ['js', 'rust'].map((kind) => ({ ...createRegion(kind, c), config: c }));
  const next = rng(seed);
  const pick = (n) => Math.floor(next() * n);
  const m = { workers: c.workers, reserved: [], placed: new Map(), withdrawn: new Map(), running: new Map() };
  let done = 0;
  while (done < steps) {
    const s = step(cores, m, pick);
    if (s === null) continue;
    assert.strictEqual(s.results[0], s.results[1], `seed ${seed} step ${done} ${s.name}`);
    assert.ok(!s.results[0].startsWith('throw'), `seed ${seed} step ${done} ${s.name}: ${s.results[0]}`);
    assert.ok(regionBytes(cores[0]).equals(regionBytes(cores[1])), `seed ${seed} step ${done} ${s.name}: regions differ`);
    s.apply();
    done++;
  }
}

test('the same operations leave byte-identical regions and identical results', () => {
  for (let seed = 1; seed <= 40; seed++) run(seed, configs[seed % 2 === 0 ? 1 : 2], 400);
});
