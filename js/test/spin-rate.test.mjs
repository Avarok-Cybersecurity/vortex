// The idle spin is counted in iterations, so a worker has to know how many checks it makes per
// microsecond. 0.2.1 measured that for 2 ms before the first task, while the engine was still
// running the check in its slowest tier: on x86-64 Linux the JS core's rate came out at 3-8
// per µs against 50-57 once warm, so its spin lasted a tenth of its budget and never caught a
// task (docs/design/11-start.md). SpinRate measures when a worker first has nothing to do, and
// again every few idle waits; each measurement is itself a spin over the inbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SpinRate } = require('../../dist/worker/spin_rate.js');
const tuning = require('../../dist/config/tuning.js');

/** A probe that runs at `perUs()` checks per µs on a clock it advances itself; `found` says
 * how many of a probe's checks see work, and those that do take no time (the spin stops at
 * the first). Every reading of the clock costs `readUs`. */
function bench (perUs, found = () => 0, readUs = 0) {
  const state = { ms: 1000, calls: [] };
  const probe = (iterations) => {
    state.calls.push(iterations);
    const seen = found(iterations);
    state.ms += (iterations - seen) / perUs() / 1000;
    return seen;
  };
  const now = () => { state.ms += readUs / 1000; return state.ms; };
  return { state, rate: new SpinRate(probe, now) };
}

test('nothing is measured until a worker first has nothing to do', () => {
  const { state, rate } = bench(() => 50);
  assert.strictEqual(rate.perUs, 0);
  assert.deepStrictEqual(state.calls, []);
});

test('the first idle wait measures, and the rate is checks per microsecond', () => {
  const { state, rate } = bench(() => 50);
  assert.strictEqual(rate.beforeWait(), false);
  assert.strictEqual(rate.perUs, 50);
  assert.deepStrictEqual(state.calls, [tuning.SPIN_PROBE_ITERATIONS]);
});

test('a probe too short to time is repeated with more iterations, at once', () => {
  const { state, rate } = bench(() => 2400);
  rate.beforeWait();
  assert.strictEqual(rate.perUs, 2400);
  const [first, ...more] = state.calls;
  assert.strictEqual(first, tuning.SPIN_PROBE_ITERATIONS);
  assert.ok(more.length >= 1 && more.every((n, i) => n > (more[i - 1] ?? first)), `probes: ${state.calls}`);
  assert.ok(state.calls.at(-1) / 2400 >= tuning.SPIN_PROBE_MIN_US, 'the probe that counted lasted long enough');
});

test('it measures again at every doubling of the idle waits, and keeps the fastest rate', () => {
  let perUs = 5;
  const { state, rate } = bench(() => perUs);
  const measuredAt = [];
  for (let idle = 1; idle <= 40; idle++) {
    const before = state.calls.length;
    rate.beforeWait();
    if (state.calls.length > before) measuredAt.push(idle);
    if (idle === 3) perUs = 55; // the engine optimised the check
    if (idle === 20) perUs = 20; // a slow spell must not shorten the spin
  }
  assert.deepStrictEqual(measuredAt, [1, 2, 4, 8, 16, 32]);
  assert.strictEqual(rate.perUs, 55);
});

test('a probe lasts about SPIN_PROBE_TARGET_US once the rate is known', () => {
  const { state, rate } = bench(() => 55);
  rate.beforeWait();
  rate.beforeWait();
  assert.strictEqual(state.calls.at(-1), 55 * tuning.SPIN_PROBE_TARGET_US);
});

test('a probe that finds work at once says so and is not a measurement', () => {
  const { rate } = bench(() => 50, (iterations) => iterations - 3);
  assert.strictEqual(rate.beforeWait(), true);
  assert.strictEqual(rate.perUs, 0);
});

// One task at a time, the next task arrives 10-20 µs after the last: a probe long enough to
// time is usually cut short by it. The checks made until then are a measurement all the same.
test('a probe cut short by work still measures the checks it made', () => {
  // Every probe finds work after 800 checks: 10 µs at 80 checks per µs.
  const { rate } = bench(() => 80, (iterations) => Math.max(iterations - 800, 0));
  assert.strictEqual(rate.beforeWait(), true);
  assert.strictEqual(rate.perUs, 80);
});

// The clock is read a few times per worker, so its code is never warm: a reading can cost a
// few µs, a third of a short probe. The cost of one reading is measured beside the probe.
test('the time the clock itself takes is not counted as spin time', () => {
  const { rate } = bench(() => 50, () => 0, 3);
  rate.beforeWait();
  assert.strictEqual(rate.perUs, 50);
});

test('the interval between measurements stops growing at SPIN_PROBE_MAX_INTERVAL', () => {
  const { state, rate } = bench(() => 50);
  const limit = tuning.SPIN_PROBE_MAX_INTERVAL;
  for (let idle = 1; idle <= 4 * limit; idle++) rate.beforeWait();
  const doublings = Math.log2(limit) + 1;
  assert.strictEqual(state.calls.length, doublings + 3);
});

// The engine moves the check through its tiers while the pool is already at work: on x86-64
// the JS core's check went from 3-8 to 50-57 per µs. A spin counted with the old rate lasts
// a tenth of its budget, every wait in between sleeps, and those round trips are the slowest
// percent. With measurements at doubling intervals only, thousands of waits ran that way.
test('a check that got faster is measured again within a few idle waits, however late', () => {
  let perUs = 5;
  const { rate } = bench(() => perUs);
  let stale = 0;
  for (let idle = 1; idle <= 6000; idle++) {
    if (idle === 1100 || idle === 4500) perUs *= 3;
    rate.beforeWait();
    if (rate.perUs < perUs / 2) stale++;
  }
  assert.ok(stale <= 2 * tuning.SPIN_PROBE_MAX_INTERVAL && tuning.SPIN_PROBE_MAX_INTERVAL <= 64, `${stale} idle waits spun at less than half the real rate`);
});
