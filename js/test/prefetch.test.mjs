// Push prefetch (js/src/pool/prefetch.ts): a task staged behind a busy worker's current
// one still behaves as queued — it runs exactly once, counts in queueSize, is rejected
// by destroy, and moves to a worker that goes idle first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const Vortex = require('../../dist/main.js');
const Piscina = require('piscina');
const filename = fileURLToPath(new URL('../../compat/piscina-5.3.2/test/fixtures/eval.js', import.meta.url));

const busy = (ms) => `{const e=Date.now()+${ms};while(Date.now()<e);}`;
const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Over lane 1's 240 bytes, so the argument travels by port instead of the slot.
const PORT_PAD = `/*${'x'.repeat(300)}*/`;

for (const [lane, pad] of [['slot', ''], ['port', PORT_PAD]]) {
  test(`staged tasks of a worker that dies run exactly once elsewhere (${lane} lane)`, async () => {
    const counts = new Int32Array(new SharedArrayBuffer(4 * 12));
    const pool = new Vortex({ filename, minThreads: 2, maxThreads: 2, workerData: counts.buffer });
    const count = (i) => `${busy(5)}Atomics.add(new Int32Array(require('worker_threads').workerData),${i},1);${i}${pad}`;
    const CRASH = 4;
    const runs = Array.from({ length: 12 }, (_, i) => pool.run(i === CRASH ? `process.exit(1)${pad}` : count(i)));
    const settled = await Promise.allSettled(runs);
    settled.forEach((s, i) => {
      if (i === CRASH) assert.strictEqual(s.status, 'rejected');
      else assert.deepStrictEqual(s, { status: 'fulfilled', value: i });
    });
    assert.deepStrictEqual([...counts], counts.map((_, i) => (i === CRASH ? 0 : 1)).values().toArray());
    await pool.destroy();
  });
}

test('queueSize counts staged tasks as piscina counts queued ones', async () => {
  for (const Pool of [Piscina, Vortex]) {
    const pool = new Pool({ filename, minThreads: 1, maxThreads: 1 });
    const runs = Array.from({ length: 4 }, () => pool.run(busy(150)));
    await tick(40);
    assert.strictEqual(pool.queueSize, 3, Pool.name);
    await Promise.all(runs);
    await pool.destroy();
  }
});

test('destroy rejects staged tasks as it rejects queued ones', async () => {
  const outcomes = [];
  for (const Pool of [Piscina, Vortex]) {
    const pool = new Pool({ filename, minThreads: 1, maxThreads: 1 });
    const settled = Promise.allSettled(Array.from({ length: 3 }, () => pool.run(busy(200))));
    await tick(40);
    await pool.destroy();
    outcomes.push((await settled).map((s) => `${s.status}:${s.reason?.message}`));
  }
  assert.deepStrictEqual(outcomes[1], outcomes[0]);
});

test('a task staged behind a long one moves to a worker that goes idle', async () => {
  const pool = new Vortex({ filename, minThreads: 2, maxThreads: 2 });
  await Promise.all([pool.run('0'), pool.run('0')]);
  const order = [];
  const runs = [['long', busy(400)], ['short', busy(20)], ['next', '1']]
    .map(([label, code]) => pool.run(code).then(() => order.push(label)));
  await Promise.all(runs);
  assert.deepStrictEqual(order, ['short', 'next', 'long']);
  await pool.destroy();
});

test('a task that cannot be staged is rejected and leaves no count behind', async () => {
  const pool = new Vortex({ filename, minThreads: 1, maxThreads: 1 });
  const running = pool.run(busy(150));
  await tick(20);
  await assert.rejects(pool.run(() => {}), { name: 'DataCloneError' });
  assert.strictEqual(pool.queueSize, 0);
  await running;
  assert.strictEqual(await pool.run('2'), 2);
  await pool.destroy();
});
