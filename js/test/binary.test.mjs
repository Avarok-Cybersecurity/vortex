import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { memoryImportLimits } = require('../../dist/wasm/binary.js');
const bytes = readFileSync(new URL('../../dist/vortex_wasm.wasm', import.meta.url));
const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

test('reads the imported memory limits the build chose', () => {
  const maxBytes = Number(/build-wasm\.sh (\d+)/.exec(pkg.scripts['build:wasm'])[1]);
  const { minPages, maxPages } = memoryImportLimits(bytes);
  assert.strictEqual(maxPages, maxBytes / 65536);
  assert.ok(minPages >= 1 && minPages < maxPages);
});

test('a truncated binary is refused, not misread', () => {
  assert.throws(() => memoryImportLimits(bytes.subarray(0, 12)), /truncated wasm binary/);
});

test('a module without a memory import is refused', () => {
  const empty = Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0);
  assert.throws(() => memoryImportLimits(empty), /imports no memory/);
});
