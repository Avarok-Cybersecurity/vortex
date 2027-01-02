// The code cache for worker threads (docs/design/11-start.md). A thread compiles the worker
// code from source (about 2 ms of a 25 ms start on a 4-CPU Linux runner). The first thread
// of a process with nothing to do hands the compiled form to the main thread, and every
// worker started after that begins from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { Worker } from 'node:worker_threads';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../', import.meta.url));
const Vortex = require(join(root, 'dist/main.js'));
const { CodeOffer } = require(join(root, 'dist/worker/code_offer.js'));
const { WorkerCodeStore } = require(join(root, 'dist/pool/worker_code.js'));
const { CODE_HAVE, CODE_WANTED, CODE_CLAIMED } = require(join(root, 'dist/protocol.js'));
const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

const word = (value) => { const w = new Int32Array(new SharedArrayBuffer(4)); w[0] = value; return w; };

test('the first idle thread claims the work, makes the code once and posts it', () => {
  const wanted = word(CODE_WANTED);
  const posted = [];
  let made = 0;
  const offer = new CodeOffer(wanted, () => { made++; return { source: 'src', cache: new Uint8Array([7]) }; }, (code) => posted.push(code));
  offer.atIdle();
  assert.strictEqual(wanted[0], CODE_CLAIMED);
  assert.deepStrictEqual(posted, [{ source: 'src', cache: new Uint8Array([7]) }]);
  wanted[0] = CODE_WANTED;
  offer.atIdle();
  assert.strictEqual(made, 1, 'a thread tries once');
});

for (const state of [CODE_HAVE, CODE_CLAIMED]) {
  test(`a thread makes nothing when the word says ${state === CODE_HAVE ? 'the main thread has the code' : 'another thread is making it'}`, () => {
    const wanted = word(state);
    const offer = new CodeOffer(wanted, () => assert.fail('made'), () => assert.fail('posted'));
    offer.atIdle();
    assert.strictEqual(wanted[0], state);
  });
}

test('the store wants code until it is offered some, and keeps the first offer in shared memory', () => {
  const store = new WorkerCodeStore();
  assert.strictEqual(store.wanted[0], CODE_WANTED);
  assert.strictEqual(store.code, null);
  store.offer('söurce', new Uint8Array([1, 2, 3]));
  assert.strictEqual(store.wanted[0], CODE_HAVE);
  assert.ok(store.code.source.buffer instanceof SharedArrayBuffer);
  assert.ok(store.code.cache.buffer instanceof SharedArrayBuffer);
  assert.strictEqual(Buffer.from(store.code.source).toString('utf8'), 'söurce');
  assert.deepStrictEqual([...store.code.cache], [1, 2, 3]);
  store.offer('other', new Uint8Array([9]));
  assert.deepStrictEqual([...store.code.cache], [1, 2, 3]);
});

test('when a worker exits before any code arrived, the work can be claimed again', () => {
  const store = new WorkerCodeStore();
  store.wanted[0] = CODE_CLAIMED;
  store.workerExited();
  assert.strictEqual(store.wanted[0], CODE_WANTED);
  store.offer('src', new Uint8Array([1]));
  store.workerExited();
  assert.strictEqual(store.wanted[0], CODE_HAVE);
});

// The file a worker starts from runs whatever body its startup message carries.
const BODY = '(function (require, __dirname, __boot) { require("node:worker_threads").parentPort.postMessage({ cached: __boot.cached, startup: __boot.startup.tag }); })';
const shared = (bytes) => { const view = new Uint8Array(new SharedArrayBuffer(bytes.length)); view.set(bytes); return view; };

function startFrom (cache) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(root, 'dist/worker/entry.js'));
    worker.postMessage({ tag: 'mine', code: { source: shared(Buffer.from(BODY, 'utf8')), cache: shared(cache) } });
    worker.once('message', (m) => { void worker.terminate(); resolve(m); });
    worker.once('error', reject);
  });
}

test('a worker given source and its code cache runs from the cache', async () => {
  assert.deepStrictEqual(await startFrom(new Script(BODY).createCachedData()), { cached: true, startup: 'mine' });
});

test('a worker given a cache the engine rejects compiles the source it was given', async () => {
  assert.deepStrictEqual(await startFrom(new Uint8Array(64).fill(1)), { cached: false, startup: 'mine' });
});

/** Makes pools, as a process that keeps making them does, until one's worker began from the
 * cache; how many it took. The code arrives from a thread of an earlier pool, a moment after. */
async function poolsUntilCached () {
  for (let made = 1; made <= 200; made++) {
    const pool = new Vortex({ filename: fixture('cached.cjs'), minThreads: 2, maxThreads: 2 });
    try {
      if (await pool.run()) return made;
      await sleep(10);
    } finally {
      await pool.destroy();
    }
  }
  return assert.fail('no worker began from the code cache in 200 pools');
}

test('workers started after the first ones begin from the code cache, for both kinds of task file', async () => {
  assert.ok(await poolsUntilCached() > 1, 'the first pool of a process compiles the source');
  for (const core of ['js', 'rust']) {
    const later = new Vortex({ filename: fixture('cached.cjs'), core, minThreads: 2, maxThreads: 2 });
    try {
      assert.deepStrictEqual(await Promise.all([later.run(), later.run(), later.run()]), [true, true, true]);
      assert.deepStrictEqual(await later.run(undefined, { filename: fixture('cached.mjs') }), { esm: true, cached: true });
    } finally {
      await later.destroy();
    }
  }
});

test('an error thrown in a worker that began from the cache names the worker file and line', async () => {
  await poolsUntilCached();
  const pool = new Vortex({ filename: fixture('missing-handler.cjs'), minThreads: 1, maxThreads: 1 });
  try {
    await assert.rejects(pool.run(), (err) => /body\.js:\d+/.test(err.stack));
  } finally {
    await pool.destroy();
  }
});
