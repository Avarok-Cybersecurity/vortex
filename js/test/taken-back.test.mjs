// A task staged behind a busy worker is taken back when another worker goes idle
// (js/src/pool/prefetch.ts). However often that happens while the busy worker looks at
// nothing, the pool keeps running and every task runs exactly once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { stress } from '../../scripts/stress.mjs';

const require = createRequire(import.meta.url);
const Vortex = require('../../dist/main.js');
const filename = fileURLToPath(new URL('../../compat/piscina-5.3.2/test/fixtures/eval.js', import.meta.url));

const busy = (ms) => `{const e=Date.now()+${ms};while(Date.now()<e);}`;
const ROUNDS = 300;

/** A pool whose tasks count their own runs, and `run(code)`, which numbers each task. */
function counting (core) {
  const counts = new Int32Array(new SharedArrayBuffer(4 * 2000));
  const pool = new Vortex({ filename, core, minThreads: 2, maxThreads: 2, workerData: counts.buffer });
  let n = 0;
  const run = (code, options) => {
    const i = n++;
    return pool.run(`Atomics.add(new Int32Array(require('worker_threads').workerData),${i},1);${code}${i}`, options);
  };
  return { pool, run, runs: () => [...counts.subarray(0, n)] };
}

for (const core of ['js', 'rust']) {
  test(`tasks taken back from a busy worker ${ROUNDS} times each run once (${core} core)`, async () => {
    const { pool, run, runs } = counting(core);
    await Promise.all([run(''), run('')]);
    let longDone = false;
    const long = run(busy(3000)).then(() => { longDone = true; });
    for (let i = 0; i < ROUNDS; i++) await Promise.all([run(busy(2)), run(''), run('')]);
    assert.strictEqual(longDone, false, 'the rounds ended while the long task ran');
    await long;
    assert.ok(runs().every((n) => n === 1), 'each task ran once');
    await pool.destroy();
  });

  test(`under aborts and dying workers no task is lost or runs twice (${core} core)`, async () => {
    const seen = await stress(core, 3, 7);
    assert.ok(seen.fulfilled > 0 && seen.aborted > 0 && seen.crashed > 0, JSON.stringify(seen));
  });
}
