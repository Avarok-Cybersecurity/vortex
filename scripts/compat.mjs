// Runs piscina 5.3.2's own test suite, unmodified, against a target implementation.
// Usage: node scripts/compat.mjs <vortex|vortex-rust|piscina> <concurrency> [test-file-substring...]
// `vortex` runs the default (JS) core; `vortex-rust` the same build with every pool
// constructed with `core: 'rust'` (injected here, so the tests stay unmodified).
// The vendored tests import '..', '../dist', '../dist/<module>' and '../package.json';
// this script generates exactly those paths (plus a `piscina` package link for the
// bare-specifier ESM test) so that they resolve to the chosen target.
import { mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const [target, concurrencyArg, ...filters] = process.argv.slice(2);
if (!['vortex', 'vortex-rust', 'piscina'].includes(target) || !concurrencyArg) {
  throw new Error('usage: compat.mjs <vortex|vortex-rust|piscina> <concurrency> [filters...]');
}
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const suite = join(root, 'compat', 'piscina-5.3.2');
const require = createRequire(join(root, 'package.json'));

// piscina's `exports` hides package.json, so locate it from its main entry (dist/main.js).
const targetDist = target === 'piscina' ? dirname(require.resolve('piscina')) : join(root, 'dist');
const targetVersion = JSON.parse(readFileSync(join(targetDist, '..', 'package.json'), 'utf8')).version;

const generated = ['dist', 'node_modules', 'package.json'];
for (const g of generated) rmSync(join(suite, g), { recursive: true, force: true });

writeFileSync(join(suite, 'package.json'), JSON.stringify({
  name: 'piscina',
  version: targetVersion,
  main: './dist/main.js',
  exports: { import: './dist/esm-wrapper.mjs', require: './dist/main.js' }
}, null, 2));

mkdirSync(join(suite, 'dist'));
for (const mod of ['main', 'index', 'symbols', 'common', 'worker_pool']) {
  const path = JSON.stringify(join(targetDist, mod));
  writeFileSync(join(suite, 'dist', `${mod}.js`), `module.exports = require(${path});\n`);
}
const esm = JSON.stringify(join(targetDist, 'esm-wrapper.mjs'));
writeFileSync(join(suite, 'dist', 'esm-wrapper.mjs'),
  `export * from ${esm};\nexport { default } from ${esm};\n`);
if (target === 'vortex-rust') injectRustCore();

/** Replaces the generated entry points with ones whose class constructs every pool
 * with `core: 'rust'`; everything else (statics, instanceof, subclasses) is the class. */
function injectRustCore () {
  const main = JSON.stringify(join(targetDist, 'main'));
  writeFileSync(join(suite, 'dist', 'main.js'), `const Base = require(${main});
const withCore = (o) => o === undefined ? { core: 'rust' } : (typeof o === 'object' && o !== null ? { ...o, core: 'rust' } : o);
const P = new Proxy(Base, {
  construct: (t, [o, ...rest], nt) => Reflect.construct(t, [withCore(o), ...rest], nt === P ? t : nt),
  get: (t, k, r) => (k === 'Piscina' || k === 'default') ? P : Reflect.get(t, k, r)
});
module.exports = P;
`);
  const index = JSON.stringify(join(targetDist, 'index'));
  writeFileSync(join(suite, 'dist', 'index.js'),
    `const P = require('./main.js');\nmodule.exports = { ...require(${index}), Piscina: P, default: P };\nObject.defineProperty(module.exports, '__esModule', { value: true });\n`);
  // The target's ESM wrapper imports "./main.js": a copy here imports the wrapped class.
  writeFileSync(join(suite, 'dist', 'esm-wrapper.mjs'), readFileSync(join(targetDist, 'esm-wrapper.mjs'), 'utf8'));
}

mkdirSync(join(suite, 'node_modules'));
symlinkSync(suite, join(suite, 'node_modules', 'piscina'), 'dir');

const files = readdirSync(join(suite, 'test'))
  .filter((f) => f.endsWith('.test.ts'))
  .filter((f) => filters.length === 0 || filters.some((s) => f.includes(s)))
  .sort()
  .map((f) => join('test', f));

const tap = join(root, 'target', `compat-${target}.tap`);
mkdirSync(dirname(tap), { recursive: true });
const result = spawnSync(process.execPath, [
  '--enable-source-maps', '--import=tsx', '--test',
  `--test-concurrency=${Number(concurrencyArg)}`,
  '--test-reporter=spec', '--test-reporter-destination=stdout',
  '--test-reporter=tap', `--test-reporter-destination=${tap}`,
  ...files
], { cwd: suite, stdio: 'inherit' });
process.stdout.write(`\ncompat target=${target} version=${targetVersion} files=${files.length} exit=${result.status} tap=${tap}\n`);
process.exitCode = result.status ?? 1;
