// Node can lose a worker.terminate(): with source maps on, a termination that lands while
// V8 compiles an `eval` string is consumed and the thread spins on (piscina's thread-count
// test hung that way, on both cores and on piscina itself; docs/design/08-node-shim.md
// 8.8). The loss happens about once per hundred pools, so this test makes it certain:
// the first terminate() of every worker is dropped, which is the state Node leaves behind.
// Justified mock: it replaces only that first call; the pool, its workers and their exit
// are real. destroy() must still settle, because the pool repeats the request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

const require = createRequire(import.meta.url);
const Vortex = require('../../dist/main.js');
const filename = fileURLToPath(new URL('../../compat/piscina-5.3.2/test/fixtures/eval.js', import.meta.url));

/** Drops the first terminate() of each worker; later calls reach Node. */
function loseFirstTerminate () {
  const terminate = Worker.prototype.terminate;
  const asked = new WeakSet();
  Worker.prototype.terminate = function (...args) {
    if (asked.has(this)) return terminate.apply(this, args);
    asked.add(this);
    return new Promise(() => {});
  };
  return () => { Worker.prototype.terminate = terminate; };
}

for (const core of ['js', 'rust']) {
  test(`destroy() settles when a worker's first terminate() is lost (${core} core)`, async () => {
    const restore = loseFirstTerminate();
    try {
      const pool = new Vortex({ filename, minThreads: 2, maxThreads: 2, core });
      const spins = [pool.run('while(true) {}'), pool.run('while(true) {}')];
      for (const s of spins) s.catch(() => {});
      let timer;
      const stuck = new Promise((resolve) => { timer = setTimeout(() => resolve('stuck'), 5000); });
      const outcome = await Promise.race([pool.destroy().then(() => 'settled'), stuck]);
      clearTimeout(timer);
      assert.strictEqual(outcome, 'settled', 'a worker whose terminate() was lost kept running');
      assert.strictEqual(pool.threads.length, 0);
      for (const s of spins) await assert.rejects(s);
    } finally {
      restore();
    }
  });
}
