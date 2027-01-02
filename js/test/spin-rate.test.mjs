// The idle spin is counted in iterations, so a worker has to know how many checks it makes per
// microsecond. 0.2.1 measured that for 2 ms before the first task, while the engine was still
// running the check in its slowest tier: on x86-64 Linux the JS core's rate came out at 3-8
// per µs against 50-57 once warm, so its spin lasted a tenth of its budget and never caught a
// task (docs/design/11-start.md). SpinRate measures when a worker first has nothing to do, and
// again at every doubling of its idle waits; each measurement is itself a spin over the inbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SpinRate } = require('../../dist/worker/spin_rate.js');
const tuning = require('../../dist/config/tuning.js');

/** A probe that runs at `perUs()` checks per µs on a clock it advances itself. */
function bench (perUs, found = () => 0) {
  const state = { ms: 1000, calls: [] };
  const probe = (iterations) => {
    state.calls.push(iterations);
    state.ms += iterations / perUs() / 1000;
    return found(iterations);
  };
  return { state, rate: new SpinRate(probe, () => state.ms) };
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

test('a probe that finds work says so and is not used as a measurement', () => {
  const { rate } = bench(() => 50, (iterations) => iterations - 3);
  assert.strictEqual(rate.beforeWait(), true);
  assert.strictEqual(rate.perUs, 0);
});

test('the interval between measurements stops growing at SPIN_PROBE_MAX_INTERVAL', () => {
  const { state, rate } = bench(() => 50);
  const limit = tuning.SPIN_PROBE_MAX_INTERVAL;
  for (let idle = 1; idle <= 4 * limit; idle++) rate.beforeWait();
  const doublings = Math.log2(limit) + 1;
  assert.strictEqual(state.calls.length, doublings + 3);
});
