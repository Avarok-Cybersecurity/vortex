// A pool starts its threads before it builds the region they share. A thread takes tens of
// milliseconds to come up and the region a tenth to a fifth of one, so building it first
// made every worker, and the first result, later by that much (docs/design/11-start.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const workerThreads = require('node:worker_threads');
const Vortex = require('../../dist/main.js');
const filename = fileURLToPath(new URL('./fixtures/thread.cjs', import.meta.url));

/** Runs `make` and returns, in order, each thread started and each shared memory made. */
async function orderOf (make) {
  const order = [];
  const RealWorker = workerThreads.Worker;
  const RealMemory = WebAssembly.Memory;
  workerThreads.Worker = class extends RealWorker { constructor (...args) { order.push('thread'); super(...args); } };
  WebAssembly.Memory = class extends RealMemory { constructor (...args) { order.push('memory'); super(...args); } };
  try {
    await make();
  } finally {
    workerThreads.Worker = RealWorker;
    WebAssembly.Memory = RealMemory;
  }
  return order;
}

for (const core of ['js', 'rust']) {
  test(`a pool of the ${core} core starts its first threads before it makes the shared memory`, async () => {
    const order = await orderOf(async () => {
      const pool = new Vortex({ filename, core, minThreads: 3, maxThreads: 4 });
      await pool.destroy();
    });
    assert.ok(order.includes('memory'), 'the pool made its memory through WebAssembly.Memory');
    assert.deepStrictEqual(order.slice(0, 4), ['thread', 'thread', 'thread', 'memory']);
    assert.strictEqual(order.filter((what) => what === 'thread').length, 3, 'no thread beyond minThreads');
  });
}

test('a pool that asks for more threads than a region holds starts none', async () => {
  const order = await orderOf(() => {
    assert.throws(() => new Vortex({ filename, minThreads: 2, maxThreads: 1e6 }), RangeError);
  });
  assert.deepStrictEqual(order, []);
});

test('a pool started this way runs tasks on every thread', async () => {
  const pool = new Vortex({ filename, minThreads: 3, maxThreads: 3 });
  try {
    const seen = await Promise.all(Array.from({ length: 12 }, () => pool.run({ main: require.resolve('../../dist/main.js') })));
    assert.ok(seen.every((s) => s.isWorkerThread === true));
    assert.strictEqual(pool.threads.length, 3);
  } finally {
    await pool.destroy();
  }
});
