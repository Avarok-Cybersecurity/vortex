// With `atomics: 'disabled'` piscina starts every task from a port message, so timers
// that came due while a worker was busy run before its next task. A worker that starts
// the next task in the same turn as the last one's result breaks that, and does so on a
// loaded machine whenever the thread is descheduled between tasks: piscina's suite
// (test-is-buffer-transferred) failed that way on a 2-CPU CI runner, on both cores.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const Vortex = require('../../dist/main.js');
const Piscina = require('piscina');
const filename = fileURLToPath(new URL('../../compat/piscina-5.3.2/test/fixtures/eval.js', import.meta.url));

const busy = (ms) => `{const e=Date.now()+${ms};while(Date.now()<e);}`;
const impls = [['piscina', Piscina, {}], ['vortex js core', Vortex, { core: 'js' }], ['vortex rust core', Vortex, { core: 'rust' }]];

for (const [label, Pool, extra] of impls) {
  test(`a timer due during a task fires before the next task starts (${label})`, async () => {
    const pool = new Pool({ filename, minThreads: 1, maxThreads: 1, atomics: 'disabled', ...extra });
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
