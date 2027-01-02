// What a worker thread loads before its first task: one file of this package, which runs the
// worker's code as one script, and one built-in module beyond those a bare worker thread has:
// `vm`, which compiles that script from a code cache (js/test/worker-code.test.mjs). Each
// file costs about a third of a millisecond on a 4-CPU Linux runner, and 0.2.1 loaded 24 of
// them and 13 more built-in modules (docs/design/11-start.md).
// The script holds its own copy of modules the package also exposes, so the values that
// must be one per thread are checked from a task that requires the package itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../', import.meta.url));
const dist = join(root, 'dist') + sep;
const main = join(root, 'dist/main.js');
const Vortex = require(main);
const filename = fileURLToPath(new URL('./fixtures/thread.cjs', import.meta.url));

const bare = fileURLToPath(new URL('./fixtures/bare.cjs', import.meta.url));

/** The public built-in modules in a `process.moduleLoadList`. */
const publicModules = (list) => list.filter((name) => name.startsWith('NativeModule ') && !name.includes('internal/'));

function bareWorkerModules () {
  return new Promise((resolve, reject) => {
    const worker = new Worker(bare);
    worker.once('message', (list) => resolve(publicModules(list)));
    worker.once('error', reject);
  });
}

for (const core of ['js', 'rust']) {
  test(`a worker of the ${core} core loads one file of vortex and one extra built-in module, vm`, async () => {
    const pool = new Vortex({ filename, core, minThreads: 1, maxThreads: 1 });
    try {
      const { files, builtins } = await pool.run();
      assert.deepStrictEqual(files.filter((file) => file.startsWith(dist)), [join(root, 'dist/worker/entry.js')]);
      const bareWorker = await bareWorkerModules();
      assert.ok(bareWorker.includes('NativeModule worker_threads'), 'the bare worker reported its modules');
      assert.deepStrictEqual(publicModules(builtins).filter((name) => !bareWorker.includes(name)), ['NativeModule vm']);
    } finally {
      await pool.destroy();
    }
  });
}

test('inside a worker the package sees the thread it is in, and move() is honoured', async () => {
  const pool = new Vortex({ filename, minThreads: 1, maxThreads: 1, workerData: { tag: 'from the pool' } });
  try {
    const seen = await pool.run({ main });
    assert.strictEqual(seen.isMainThread, false);
    assert.strictEqual(seen.isWorkerThread, true);
    assert.strictEqual(seen.sameWorkerData, true);
    assert.deepStrictEqual(seen.workerData, { tag: 'from the pool' });
    // A value marked by the package's own move() is unwrapped by the worker entry's copy:
    // without one shared marker the wrapper itself would arrive, as an empty object.
    const moved = await pool.run({ main, move: true });
    assert.ok(moved instanceof ArrayBuffer, `moved arrived as ${JSON.stringify(moved)}`);
    assert.deepStrictEqual([...new Uint8Array(moved)], [1, 2, 3]);
  } finally {
    await pool.destroy();
  }
});

// The startup message is posted when the worker is constructed, long before its thread runs:
// the file a worker starts from takes it off the port, instead of waiting for the event that
// would deliver it one turn of the event loop later (0.65 ms on a 4-CPU Linux runner). With
// the message in hand no listener is installed at all (0.17 ms).
const { deliverStartup } = require(join(root, 'dist/worker/startup.js'));

test('a startup message already on the port starts the worker at once, with no listener', () => {
  const started = [];
  const listeners = [];
  const port = { on: (event, handler) => listeners.push([event, handler]) };
  deliverStartup(port, 'startup', (msg) => started.push(msg));
  assert.deepStrictEqual(started, ['startup']);
  assert.deepStrictEqual(listeners, []);
});

test('a worker whose startup message is not there yet starts when it arrives', () => {
  const started = [];
  const listeners = [];
  const port = { on: (event, handler) => listeners.push([event, handler]) };
  deliverStartup(port, undefined, (msg) => started.push(msg));
  assert.deepStrictEqual(started, []);
  assert.deepStrictEqual(listeners.map(([event]) => event), ['message']);
  listeners[0][1]('later');
  assert.deepStrictEqual(started, ['later']);
});
