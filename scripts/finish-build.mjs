// After tsc: copies the core into dist/, writes the two files threads load (scripts/bundle.mjs),
// and generates the ESM wrapper from the CJS entry's own property names (as gen-esm-wrapper
// does for piscina), so the two can never list different exports.
import { copyFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { bundleMain, bundleWorker } from './bundle.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
copyFileSync(join(root, 'target/wasm/wasm32-unknown-unknown/release/vortex_wasm.wasm'), join(dist, 'vortex_wasm.wasm'));

console.log(`worker body: ${bundleWorker(dist).length} modules in one file`);
console.log(`main: ${bundleMain(dist).length} modules in one file`);

const mod = createRequire(import.meta.url)(join(dist, 'main.js'));
const names = Object.getOwnPropertyNames(mod)
  .filter((k) => !['prototype', 'length', 'name'].includes(k))
  .sort();
const lines = ['import mod from "./main.js";', '', 'export default mod;',
  ...names.map((k) => `export const ${k} = mod.${k};`), ''];
writeFileSync(join(dist, 'esm-wrapper.mjs'), lines.join('\n'));
console.log(`esm-wrapper: ${names.length} named exports`);
