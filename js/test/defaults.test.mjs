// Owner decision Q5: every piscina default lives in js/src/config/defaults.ts and is
// checked here, value by value, against piscina 5.3.2 itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const Vortex = require('../../dist/main.js');
const Piscina = require('piscina');
const { piscinaDefaults, vortexDefaults } = require('../../dist/config/defaults.js');
const filename = fileURLToPath(new URL('../../compat/piscina-5.3.2/test/fixtures/eval.js', import.meta.url));

async function filled (Impl, options) {
  const pool = new Impl({ filename, ...options });
  const copy = { ...pool.options };
  await pool.destroy();
  return copy;
}

// Each shape exercises a different adjustment in piscina's constructor.
const shapes = [{}, { maxThreads: 3 }, { minThreads: 5 }, { minThreads: 2, maxThreads: 2 },
  { maxQueue: 'auto' }, { maxQueue: 'auto', maxThreads: 3 }, { minThreads: 0 }];

for (const shape of shapes) {
  test(`filled options match piscina 5.3.2 for ${JSON.stringify(shape)}`, async () => {
    const [ours, theirs] = await Promise.all([filled(Vortex, shape), filled(Piscina, shape)]);
    for (const key of Object.keys(piscinaDefaults)) {
      assert.strictEqual(ours[key], theirs[key], `option ${key}`);
    }
    assert.strictEqual(ours.maxQueue, theirs.maxQueue, 'resolved maxQueue');
  });
}

test('the reference really is piscina 5.3.2', () => {
  // piscina's `exports` hides package.json; it sits next to dist/.
  const pkg = join(dirname(require.resolve('piscina')), '..', 'package.json');
  assert.strictEqual(JSON.parse(readFileSync(pkg, 'utf8')).version, '5.3.2');
});

test('run() and close() defaults behave as piscina: pool filename, name default, not forced', async () => {
  const pool = new Vortex({ filename });
  assert.strictEqual(await pool.run('42'), 42);
  await pool.close();
});

test('vortex spin default is on (Q7) and can be disabled', async () => {
  assert.strictEqual(vortexDefaults.spin, true);
  const pool = new Vortex({ filename, spin: false, maxThreads: 1 });
  assert.strictEqual(pool.options.spin, false);
  assert.strictEqual(await pool.run('6 * 7'), 42);
  await pool.destroy();
  assert.throws(() => new Vortex({ filename, spin: 'yes' }), { message: 'options.spin must be a boolean' });
});
