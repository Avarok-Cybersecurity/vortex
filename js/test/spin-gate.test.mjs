// An idle worker spins only while every thread of the pool that is awake, the main thread
// included, can have a CPU to itself. With as many workers as CPUs, a spinning worker held the
// CPU the main thread needed to hand it work: `spin50` at 4 threads on 4 CPUs ran at 0.69x the
// rate of the same pool without an effective spin (docs/design/11-start.md). The gate reads
// how many workers are live and how many are parked, straight from the shared region.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SpinGate } = require('../../dist/worker/spin_gate.js');

function gate ({ live, parked, cpus, records = 8 }) {
  const words = new Int32Array(new SharedArrayBuffer(4 * Math.ceil(records / 32)));
  for (const record of parked) words[record >>> 5] |= 1 << (record & 31);
  const liveWord = new Int32Array(new SharedArrayBuffer(4));
  liveWord[0] = live;
  return { gate: new SpinGate(words, liveWord, cpus), words, liveWord };
}

test('a worker may spin while the awake workers and the main thread fit the CPUs', () => {
  // 4 CPUs: the main thread and up to 3 awake workers.
  assert.strictEqual(gate({ live: 2, parked: [], cpus: 4 }).gate.allows(), true);
  assert.strictEqual(gate({ live: 3, parked: [], cpus: 4 }).gate.allows(), true);
  assert.strictEqual(gate({ live: 4, parked: [1], cpus: 4 }).gate.allows(), true);
  assert.strictEqual(gate({ live: 8, parked: [0, 2, 3, 5, 7], cpus: 4 }).gate.allows(), true);
});

test('it may not when they are one thread too many', () => {
  assert.strictEqual(gate({ live: 4, parked: [], cpus: 4 }).gate.allows(), false);
  assert.strictEqual(gate({ live: 8, parked: [0, 2, 3, 5], cpus: 4 }).gate.allows(), false);
  assert.strictEqual(gate({ live: 1, parked: [], cpus: 1 }).gate.allows(), false);
});

test('parked workers are counted across every word of the mask', () => {
  const parked = [0, 31, 32, 63, 64];
  assert.strictEqual(gate({ live: 8, parked, cpus: 4, records: 96 }).gate.allows(), true);
  assert.strictEqual(gate({ live: 9, parked, cpus: 4, records: 96 }).gate.allows(), false);
});

test('the answer follows the region as workers park, wake and are replaced', () => {
  const { gate: g, words, liveWord } = gate({ live: 4, parked: [], cpus: 4 });
  assert.strictEqual(g.allows(), false);
  Atomics.or(words, 0, 1 << 2);
  assert.strictEqual(g.allows(), true);
  Atomics.add(liveWord, 0, 1);
  assert.strictEqual(g.allows(), false);
});
