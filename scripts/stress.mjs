// Mixed load on one pool: a long task keeps one worker busy while short tasks are staged
// behind it and taken back, tasks are aborted, and workers die. Every task writes a mark when it
// runs; after each wave every task must have settled, a fulfilled one must have run exactly once,
// and none may have run twice.
// Usage: node scripts/stress.mjs <js|rust> <seconds> <seed>
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const Vortex = require('../dist/main.js');
const filename = fileURLToPath(new URL('../compat/piscina-5.3.2/test/fixtures/eval.js', import.meta.url));
const MOST_TASKS = 1 << 18;

const busy = (ms) => `{const e=Date.now()+${ms};while(Date.now()<e);}`;

function rng (seed) {
  return (n) => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7FFFFFFF;
    return (seed >>> 8) % n;
  };
}

/** One wave; returns what became of its tasks. */
async function wave (pool, counts, pick) {
  const tasks = [];
  const run = (body, kind) => {
    const i = tasks.length;
    const code = `Atomics.add(new Int32Array(require('worker_threads').workerData),${i},1);${body}${i}`;
    const aborter = kind === 'abort' ? new AbortController() : null;
    const result = pool.run(code, aborter === null ? {} : { signal: aborter.signal });
    if (aborter !== null) setTimeout(() => aborter.abort(), pick(4));
    const task = { kind, settled: false, value: undefined };
    tasks.push(task);
    return result.then((value) => { task.value = value; }, () => { task.value = 'rejected'; })
      .then(() => { task.settled = true; });
  };
  let longDone = false;
  const long = run(busy(200 + pick(800)), 'plain').then(() => { longDone = true; });
  while (!longDone && tasks.length < MOST_TASKS - 8) {
    const round = Array.from({ length: 1 + pick(6) }, () => {
      const dice = pick(400);
      if (dice === 0) return run('process.exit(1);', 'crash');
      if (dice < 20) return run(busy(pick(3)), 'abort');
      return run(pick(4) === 0 ? busy(pick(3)) : '', 'plain');
    });
    await Promise.all(round);
  }
  await long;
  const seen = { tasks: tasks.length, fulfilled: 0, aborted: 0, crashed: 0 };
  tasks.forEach((task, i) => {
    const ran = Atomics.exchange(counts, i, 0);
    assert.ok(task.settled, `task ${i} settled`);
    assert.ok(ran <= 1, `task ${i} (${task.kind}) ran ${ran} times`);
    if (task.value === 'rejected') {
      assert.notStrictEqual(task.kind, 'plain', `task ${i} was rejected`);
      seen[task.kind === 'crash' ? 'crashed' : 'aborted']++;
    } else {
      assert.strictEqual(task.value, i);
      assert.strictEqual(ran, 1, `task ${i} ran`);
      seen.fulfilled++;
    }
  });
  return seen;
}

export async function stress (core, seconds, seed) {
  const counts = new Int32Array(new SharedArrayBuffer(4 * MOST_TASKS));
  const pool = new Vortex({ filename, core, minThreads: 3, maxThreads: 3, workerData: counts.buffer });
  const pick = rng(seed);
  const total = { waves: 0, tasks: 0, fulfilled: 0, aborted: 0, crashed: 0 };
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const seen = await wave(pool, counts, pick);
    total.waves++;
    for (const key of Object.keys(seen)) total[key] += seen[key];
  }
  assert.strictEqual(pool.queueSize, 0);
  await pool.destroy();
  return total;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [core, seconds, seed] = process.argv.slice(2);
  assert.ok(core && seconds && seed, 'usage: node scripts/stress.mjs <js|rust> <seconds> <seed>');
  console.log(core, process.version, JSON.stringify(await stress(core, Number(seconds), Number(seed))));
}
