// How much of its idle spin a worker uses, by how long its tasks take. A spin can save one
// wake-up, and it holds a CPU for as long as it lasts: next to tasks that take as long as the
// whole spin, the wake-up is a small part and the CPU is what the pool is short of
// (docs/design/11-start.md has the A/B: 50 µs tasks on as many threads as CPUs ran 1.18x
// piscina with the spin and 1.33x to 1.40x without).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SpinShare } = require('../../dist/worker/spin_share.js');
const { TASK_TIME_EVERY } = require('../../dist/config/tuning.js');

const CAP_US = 50;

/** A share over a clock the test sets, and the number of times the clock was read. */
function bench () {
  const clock = { ms: 100, reads: 0 };
  const share = new SpinShare(CAP_US, () => { clock.reads++; return clock.ms; });
  /** Runs one task that takes `us`; true if it was timed. */
  const task = (us) => {
    const at = share.begin();
    clock.ms += us / 1000;
    if (at >= 0) share.end(at);
    return at >= 0;
  };
  return { clock, share, task };
}

test('a worker that has run no task uses its whole spin', () => {
  assert.strictEqual(bench().share.share, 1);
});

test('tasks far shorter than the spin cap leave nearly all of it', () => {
  const { share, task } = bench();
  task(1);
  assert.ok(Math.abs(share.share - 0.98) < 1e-9, `share is ${share.share}`);
});

test('tasks half as long as the cap leave half', () => {
  const { share, task } = bench();
  task(25);
  assert.ok(Math.abs(share.share - 0.5) < 1e-9, `share is ${share.share}`);
});

for (const us of [50, 52, 5000]) {
  test(`tasks of ${us} µs, as long as the cap or longer, leave none`, () => {
    const { share, task } = bench();
    task(us);
    assert.ok(share.share < 1e-6, `share is ${share.share}`);
  });
}

test('one task in TASK_TIME_EVERY is timed, the first among them, and only those read the clock', () => {
  const { clock, share, task } = bench();
  const timed = [];
  for (let i = 0; i < 2 * TASK_TIME_EVERY; i++) timed.push(task(i === 0 ? 50 : 1));
  assert.deepStrictEqual(timed.flatMap((was, i) => was ? [i] : []), [0, TASK_TIME_EVERY]);
  assert.strictEqual(clock.reads, 4, 'two readings for each timed task');
  assert.ok(share.share > 0.9, 'the share follows the latest timed task');
});

test('tasks that overlap are each timed from their own start', () => {
  const { clock, share } = bench();
  const first = share.begin();
  clock.ms += 0.040;
  share.end(first);
  assert.ok(Math.abs(share.share - 0.2) < 1e-9, `share is ${share.share}`);
});
