// With `atomics: 'disabled'` piscina starts every task from a port message, so timers
// that came due while a worker was busy usually run before its next task. A worker that
// started the next task in the same turn as the last one's result broke that whenever
// the thread was descheduled between tasks: piscina's suite (test-is-buffer-transferred)
// failed that way on a 2-CPU CI runner, on both cores. Vortex now guarantees the order;
// piscina is not asserted here, because a task message that arrives while the worker is
// still in its poll callback is delivered in that callback, and on Linux CI it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const Vortex = require('../../dist/main.js');
const filename = fileURLToPath(new URL('../../compat/piscina-5.3.2/test/fixtures/eval.js', import.meta.url));

const busy = (ms) => `{const e=Date.now()+${ms};while(Date.now()<e);}`;
const cores = ['js', 'rust'];

for (const core of cores) {
  test(`a timer due during a task fires before the next task starts (${core} core)`, async () => {
    const pool = new Vortex({ filename, minThreads: 1, maxThreads: 1, atomics: 'disabled', core });
    try {
      for (let round = 0; round < 3; round++) {
        // The second task is queued (or staged in the worker's inbox) before the first ends.
        const first = pool.run(`globalThis.fired=false;setTimeout(()=>{globalThis.fired=true},1);${busy(20)};${round}`);
        const second = pool.run('globalThis.fired');
        assert.strictEqual(await first, round);
        assert.strictEqual(await second, true, 'the next task ran ahead of a due timer');
      }
    } finally {
      await pool.destroy();
    }
  });
}
