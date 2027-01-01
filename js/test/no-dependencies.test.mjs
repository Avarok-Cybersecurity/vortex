// vortex installs no other package. `niceIncrement` uses @napi-rs/nice, which the user installs;
// without it the option is refused with an error that says how, and every other option works.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../', import.meta.url));
const filename = join(root, 'compat/piscina-5.3.2/test/fixtures/eval.js');
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

// A copy of the built package where a user would have it, with nothing beside it but `beside`.
function installedCopy (t, beside = []) {
  const dir = mkdtempSync(join(tmpdir(), 'vortex-installed-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, 'node_modules/@avarok/vortex');
  cpSync(join(root, 'dist'), join(home, 'dist'), { recursive: true });
  cpSync(join(root, 'package.json'), join(home, 'package.json'));
  for (const name of beside) {
    const link = join(dir, 'node_modules', name);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(join(root, 'node_modules', name), link, 'junction');
  }
  return require(join(home, 'dist/main.js'));
}

test('the manifest installs nothing, and names @napi-rs/nice as an optional peer without a range', () => {
  assert.deepStrictEqual(Object.keys(manifest.dependencies ?? {}), []);
  assert.deepStrictEqual(Object.keys(manifest.optionalDependencies ?? {}), []);
  // A range here would make npm refuse a project that has another version for its own use.
  assert.strictEqual(manifest.peerDependencies, undefined);
  assert.deepStrictEqual(manifest.peerDependenciesMeta, { '@napi-rs/nice': { optional: true } });
});

test('without @napi-rs/nice, niceIncrement is refused and the error says what to install', (t) => {
  const Vortex = installedCopy(t);
  assert.throws(() => new Vortex({ filename, niceIncrement: 5 }), (error) => {
    const version = manifest.devDependencies['@napi-rs/nice'];
    assert.match(error.message, /options\.niceIncrement needs the package @napi-rs\/nice/);
    assert.ok(error.message.includes(`npm install --save-exact @napi-rs/nice@${version}`), error.message);
    assert.strictEqual(error.cause.code, 'MODULE_NOT_FOUND');
    return true;
  });
});

test('without @napi-rs/nice, an invalid niceIncrement is still the TypeError of piscina', (t) => {
  const Vortex = installedCopy(t);
  assert.throws(() => new Vortex({ filename, niceIncrement: '5' }), TypeError);
});

test('without @napi-rs/nice, a pool that does not ask for it runs on both cores', async (t) => {
  const Vortex = installedCopy(t);
  for (const options of [{}, { niceIncrement: 0 }, { niceIncrement: undefined }, { core: 'rust' }]) {
    const pool = new Vortex({ filename, maxThreads: 1, ...options });
    assert.strictEqual(await pool.run('6 * 7'), 42);
    await pool.destroy();
  }
});

test('with @napi-rs/nice beside it, niceIncrement works', async (t) => {
  const Vortex = installedCopy(t, ['@napi-rs/nice']);
  const pool = new Vortex({ filename, maxThreads: 1, niceIncrement: 1 });
  assert.strictEqual(await pool.run('6 * 7'), 42);
  await pool.destroy();
});
