// The code cache for worker threads (docs/design/11-start.md). Compiling the worker's code
// from source, and again the functions its start-up runs, took a thread about 2 ms of a
// 25 ms start on a 4-CPU Linux runner. The main thread now compiles it once per process,
// while the first threads are still coming up, and every worker begins from that.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { Worker } from 'node:worker_threads';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../', import.meta.url));
const Vortex = require(join(root, 'dist/main.js'));
const { WorkerCodeStore } = require(join(root, 'dist/pool/worker_code.js'));
const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

test('the store reads and compiles the worker code once, on first use, into shared memory', () => {
  const calls = [];
  const store = new WorkerCodeStore({
    read: () => { calls.push('read'); return 'söurce'; },
    compile: (source) => { calls.push(`compile ${source}`); return new Uint8Array([1, 2, 3]); }
  });
  assert.deepStrictEqual(calls, [], 'nothing is done until a pool asks');
  const code = store.get();
  assert.deepStrictEqual(calls, ['read', 'compile söurce']);
  assert.ok(code.source.buffer instanceof SharedArrayBuffer);
  assert.ok(code.cache.buffer instanceof SharedArrayBuffer);
  assert.strictEqual(Buffer.from(code.source).toString('utf8'), 'söurce');
  assert.deepStrictEqual([...code.cache], [1, 2, 3]);
  assert.strictEqual(store.get(), code);
  assert.deepStrictEqual(calls, ['read', 'compile söurce']);
});

// A code cache holds the code that was compiled when it was made. The main thread makes it
// without running the script, so every module's function is written in parentheses, which
// the engine compiles with the script instead of on first call (0.63 ms against 1.09 ms for a
// worker to compile and run its code from the cache, on macOS).
test('every module of the worker code is compiled with the script', () => {
  const body = readFileSync(join(root, 'dist/worker/body.js'), 'utf8');
  const modules = body.match(/^"[^"\n]+\.js": .*$/gm);
  assert.ok(modules.length > 20, `found ${modules.length} modules`);
  assert.deepStrictEqual(modules.filter((line) => !/^"[^"]+": \(function \(module, exports, __local, __filename, __dirname\) \{$/.test(line)), []);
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

for (const core of ['js', 'rust']) {
  test(`the first workers of a process (${core} core) begin from the cache, for both kinds of task file`, async () => {
    const pool = new Vortex({ filename: fixture('cached.cjs'), core, minThreads: 2, maxThreads: 2 });
    try {
      assert.deepStrictEqual(await Promise.all([pool.run(), pool.run(), pool.run()]), [true, true, true]);
      assert.deepStrictEqual(await pool.run(undefined, { filename: fixture('cached.mjs') }), { esm: true, cached: true });
    } finally {
      await pool.destroy();
    }
  });
}

// A worker started while every record is held gets its startup message later, as an event:
// with no message on the port, the thread compiles dist/worker/body.js itself and waits.
test('a worker with no startup message yet compiles the file itself and waits for one', async () => {
  const worker = new Worker(join(root, 'dist/worker/entry.js'));
  try {
    const outcome = await new Promise((resolve, reject) => {
      worker.once('error', reject);
      worker.once('exit', () => resolve('exited'));
      worker.once('online', () => setTimeout(() => resolve('waiting'), 200));
    });
    assert.strictEqual(outcome, 'waiting');
  } finally {
    await worker.terminate();
  }
});

test('an error thrown in a worker names the worker file and line', async () => {
  const pool = new Vortex({ filename: fixture('missing-handler.cjs'), minThreads: 1, maxThreads: 1 });
  try {
    await assert.rejects(pool.run(), (err) => /body\.js:\d+/.test(err.stack));
  } finally {
    await pool.destroy();
  }
});
