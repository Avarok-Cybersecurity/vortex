// What `require('@avarok/vortex')` loads: one file of this package. 0.2.1 loaded 45, each
// about a third of a millisecond on a 4-CPU Linux runner before the first pool exists
// (docs/design/11-start.md). A fresh process reports what it loaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const main = join(root, 'dist/main.js');

test('requiring the package loads one file of it', () => {
  const script = `const Pool = require(${JSON.stringify(main)}); console.log(JSON.stringify({ files: Object.keys(require.cache), pool: typeof Pool, version: Pool.version }));`;
  const { files, pool, version } = JSON.parse(execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }));
  assert.deepStrictEqual(files.filter((file) => file.startsWith(join(root, 'dist') + sep)), [main]);
  assert.strictEqual(pool, 'function');
  assert.match(version, /^\d+\.\d+\.\d+/);
});
