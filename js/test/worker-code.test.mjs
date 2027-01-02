// The code cache for worker threads (docs/design/11-start.md). Compiling the worker's code
// from source, and again the functions its start-up runs, took a thread about 2 ms of a
// 25 ms start on a 4-CPU Linux runner. The main thread compiles it once per process, while
// the first threads are still coming up, and every worker begins from that. The first
// thread with nothing to do then hands back the cache as it is after running the code, which
// also holds the functions compiled on first call, for the workers started later.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { Worker } from 'node:worker_threads';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../', import.meta.url));
const Vortex = require(join(root, 'dist/main.js'));
const { WorkerCodeStore } = require(join(root, 'dist/pool/worker_code.js'));
const { CodeOffer } = require(join(root, 'dist/worker/code_offer.js'));
const { CODE_HAVE, CODE_WANTED, CODE_CLAIMED } = require(join(root, 'dist/protocol.js'));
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
  assert.strictEqual(code.ran, false);
  assert.strictEqual(store.wanted[0], CODE_WANTED, 'a cache from a thread that ran the code is wanted');
});

const storeOf = () => new WorkerCodeStore({ read: () => 'src', compile: () => new Uint8Array([1]) });

test('the first cache a thread offers replaces the main thread\'s, for the same source', () => {
  const store = storeOf();
  const first = store.get();
  store.offer(new Uint8Array([7, 8]));
  const code = store.get();
  assert.strictEqual(code.source, first.source);
  assert.ok(code.cache.buffer instanceof SharedArrayBuffer);
  assert.deepStrictEqual([...code.cache], [7, 8]);
  assert.strictEqual(code.ran, true);
  assert.strictEqual(store.wanted[0], CODE_HAVE);
  store.offer(new Uint8Array([9]));
  assert.deepStrictEqual([...store.get().cache], [7, 8]);
});

test('when a worker exits before its cache arrived, the work can be claimed again', () => {
  const store = storeOf();
  store.wanted[0] = CODE_CLAIMED;
  store.workerExited();
  assert.strictEqual(store.wanted[0], CODE_WANTED);
  store.offer(new Uint8Array([7]));
  store.workerExited();
  assert.strictEqual(store.wanted[0], CODE_HAVE);
});

const word = (value) => { const w = new Int32Array(new SharedArrayBuffer(4)); w[0] = value; return w; };

test('the first idle thread claims the work, makes the cache once and posts it', () => {
  const wanted = word(CODE_WANTED);
  const posted = [];
  let made = 0;
  const offer = new CodeOffer(wanted, () => { made++; return new Uint8Array([7]); }, (cache) => posted.push(cache));
  offer.atIdle();
  assert.strictEqual(wanted[0], CODE_CLAIMED);
  assert.deepStrictEqual(posted, [new Uint8Array([7])]);
  wanted[0] = CODE_WANTED;
  offer.atIdle();
  assert.strictEqual(made, 1, 'a thread tries once');
});

for (const state of [CODE_HAVE, CODE_CLAIMED]) {
  test(`a thread makes nothing when the word says ${state === CODE_HAVE ? 'the main thread has such a cache' : 'another thread is making it'}`, () => {
    const wanted = word(state);
    const offer = new CodeOffer(wanted, () => assert.fail('made'), () => assert.fail('posted'));
    offer.atIdle();
    assert.strictEqual(wanted[0], state);
  });
}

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
const BODY = '(function (require, __dirname, __boot) { require("node:worker_threads").parentPort.postMessage({ from: __boot.from, startup: __boot.startup.tag }); })';
const shared = (bytes) => { const view = new Uint8Array(new SharedArrayBuffer(bytes.length)); view.set(bytes); return view; };

function startFrom (cache, ran = false) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(root, 'dist/worker/entry.js'));
    worker.postMessage({ tag: 'mine', code: { source: shared(Buffer.from(BODY, 'utf8')), cache: shared(cache), ran } });
    worker.once('message', (m) => { void worker.terminate(); resolve(m); });
    worker.once('error', reject);
  });
}

test('a worker given source and its code cache runs from the cache, and knows who made it', async () => {
  assert.deepStrictEqual(await startFrom(new Script(BODY).createCachedData()), { from: 'main', startup: 'mine' });
  assert.deepStrictEqual(await startFrom(new Script(BODY).createCachedData(), true), { from: 'thread', startup: 'mine' });
});

test('a worker given a cache the engine rejects compiles the source it was given', async () => {
  assert.deepStrictEqual(await startFrom(new Uint8Array(64).fill(1)), { from: 'source', startup: 'mine' });
});

test('the first workers of a process begin from the main thread\'s cache', async () => {
  // A fresh process: in this one an earlier test's worker may have offered its cache already.
  const script = `const P = require(${JSON.stringify(join(root, 'dist/main.js'))});
    const pool = new P({ filename: ${JSON.stringify(fixture('cached.cjs'))}, minThreads: 2, maxThreads: 2 });
    Promise.all([pool.run(), pool.run()]).then((from) => { console.log(from.join()); return pool.destroy(); });`;
  const out = execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' });
  assert.strictEqual(out.trim(), 'main,main');
});

/** Makes pools, as a process that keeps making them does, until one's worker began from a
 * cache made by a thread; how many it took. That cache arrives a moment after a thread idles. */
async function poolsUntilThreadMade () {
  for (let made = 1; made <= 200; made++) {
    const pool = new Vortex({ filename: fixture('cached.cjs'), minThreads: 2, maxThreads: 2 });
    try {
      const from = await pool.run();
      if (from === 'thread') return made;
      assert.strictEqual(from, 'main');
      await sleep(10);
    } finally {
      await pool.destroy();
    }
  }
  return assert.fail('no worker began from a thread-made cache in 200 pools');
}

test('workers started later begin from the cache a thread made, on both cores and for both kinds of task file', async () => {
  await poolsUntilThreadMade();
  for (const core of ['js', 'rust']) {
    const later = new Vortex({ filename: fixture('cached.cjs'), core, minThreads: 2, maxThreads: 2 });
    try {
      assert.deepStrictEqual(await Promise.all([later.run(), later.run(), later.run()]), ['thread', 'thread', 'thread']);
      assert.deepStrictEqual(await later.run(undefined, { filename: fixture('cached.mjs') }), { esm: true, from: 'thread' });
    } finally {
      await later.destroy();
    }
  }
});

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
