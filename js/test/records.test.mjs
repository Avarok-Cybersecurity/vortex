// A terminated worker keeps its record until it exits; replacements must wait for a
// record rather than reuse one a dying thread may still touch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const Vortex = require('../../dist/main.js');
const { RECORDS_PER_THREAD } = require('../../dist/config/tuning.js');
const filename = fileURLToPath(new URL('../../compat/piscina-5.3.2/test/fixtures/eval.js', import.meta.url));

test('aborting running tasks faster than workers exit never strands the pool', async () => {
  const pool = new Vortex({ filename, minThreads: 1, maxThreads: 1 });
  const rounds = RECORDS_PER_THREAD * 4;
  for (let i = 0; i < rounds; i++) {
    const controller = new AbortController();
    const running = pool.run('while (true) {}', { signal: controller.signal });
    // Let the worker start the task, then abort: the worker is terminated.
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    await assert.rejects(running, { name: 'AbortError' });
  }
  assert.strictEqual(await pool.run('"still serving"'), 'still serving');
  await pool.destroy();
});

test('maxThreads beyond the core record limit is refused up front', () => {
  assert.throws(() => new Vortex({ filename, maxThreads: 5000 }), {
    name: 'RangeError',
    message: /^vortex: maxThreads must not exceed \d+$/
  });
});

test('version is vortex\'s own; compatibleWith names the matched piscina', () => {
  const pkg = require('../../package.json');
  assert.strictEqual(Vortex.version, pkg.version);
  assert.strictEqual(Vortex.compatibleWith, '5.3.2');
});
