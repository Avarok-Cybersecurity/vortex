// Lane 1 must be indistinguishable from structured clone for every value it accepts,
// and must decline everything it cannot carry exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Arena, LANE_ARENA, LANE_PORT } = require('../../dist/wasm/codec.js');
const { SLOT_BYTES } = require('../../dist/config/tuning.js');

const memory = new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true });
const arena = new Arena(memory, 64, SLOT_BYTES);
const room = SLOT_BYTES - 16;

const accepted = [undefined, null, true, false, 0, -0, NaN, Infinity, -Infinity, 1.5,
  Number.MAX_SAFE_INTEGER, 2 ** 53 + 2, '', 'ascii', 'héllo wörld', '日本語', '😀 emoji',
  'x'.repeat(room), 'é'.repeat(room / 2), '😀'.repeat(room / 4)];

for (const [i, value] of accepted.entries()) {
  test(`lane 1 round-trips ${typeof value} #${i} exactly like structuredClone`, () => {
    const ticket = (7 << 16) | (i % 4);
    assert.strictEqual(arena.write(ticket, value, 99), true);
    assert.strictEqual(arena.lane(ticket), LANE_ARENA);
    assert.strictEqual(arena.nameId(ticket), 99);
    assert.ok(Object.is(arena.read(ticket), structuredClone(value)));
  });
}

const declined = [{}, [], [1], { a: 1 }, 1n, new Date(0), new Map(), new Uint8Array(1),
  '\uD800', 'a\uDC00b', 'x'.repeat(room + 1), 'é'.repeat(room / 2 + 1), '😀'.repeat(room / 4 + 1)];

for (const [i, value] of declined.entries()) {
  test(`lane 1 declines ${Object.prototype.toString.call(value)} #${i}`, () => {
    assert.strictEqual(arena.write(3, value, 1), false);
  });
}

test('a declined value can be marked for the port lane', () => {
  arena.writePortLane(5, 12);
  assert.strictEqual(arena.lane(5), LANE_PORT);
  assert.strictEqual(arena.nameId(5), 12);
});
