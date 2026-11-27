// Primitive tasks must travel in shared memory, never as one message per task.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { MessagePort } from 'node:worker_threads';

const require = createRequire(import.meta.url);
const Vortex = require('../../dist/main.js');
const { MSG_TASK, MSG_NAME } = require('../../dist/protocol.js');
const filename = fileURLToPath(new URL('../../compat/piscina-5.3.2/test/fixtures/eval.js', import.meta.url));

function countPortMessages () {
  const counts = { [MSG_TASK]: 0, [MSG_NAME]: 0 };
  const original = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (message, transfer) {
    if (message !== null && typeof message === 'object' && message.k in counts) counts[message.k]++;
    return original.call(this, message, transfer);
  };
  return { counts, restore: () => { MessagePort.prototype.postMessage = original; } };
}

test('strings and numbers in, numbers out: no task message, one name message', async () => {
  const pool = new Vortex({ filename, minThreads: 1, maxThreads: 1 });
  const spy = countPortMessages();
  try {
    const results = await Promise.all(Array.from({ length: 200 }, (_, i) => pool.run(`${i} + 1`)));
    assert.deepStrictEqual(results, Array.from({ length: 200 }, (_, i) => i + 1));
  } finally {
    spy.restore();
    await pool.destroy();
  }
  assert.strictEqual(spy.counts[MSG_TASK], 0);
  assert.strictEqual(spy.counts[MSG_NAME], 1);
});

test('an object argument takes the port lane and arrives intact', async () => {
  const params = fileURLToPath(new URL('../../compat/piscina-5.3.2/test/fixtures/eval-params.js', import.meta.url));
  const pool = new Vortex({ filename: params, minThreads: 1, maxThreads: 1 });
  const spy = countPortMessages();
  try {
    assert.deepStrictEqual(await pool.run({ code: '({ seen: input.x })', x: [1, { y: 2 }] }), { seen: [1, { y: 2 }] });
  } finally {
    spy.restore();
    await pool.destroy();
  }
  assert.strictEqual(spy.counts[MSG_TASK], 1);
});
