// After tsc: copies the core into dist/, writes the one file a worker thread starts from,
// and generates the ESM wrapper from the CJS entry's own property names (as gen-esm-wrapper
// does for piscina), so the two can never list different exports.
import { copyFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { bundleWorker } from './bundle-worker.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
copyFileSync(join(root, 'target/wasm/wasm32-unknown-unknown/release/vortex_wasm.wasm'), join(dist, 'vortex_wasm.wasm'));

const worker = bundleWorker(dist);
console.log(`worker entry: ${worker.modules.length} modules in one file`);

const mod = createRequire(import.meta.url)(join(dist, 'main.js'));
const names = Object.getOwnPropertyNames(mod)
  .filter((k) => !['prototype', 'length', 'name'].includes(k))
  .sort();
const lines = ['import mod from "./main.js";', '', 'export default mod;',
  ...names.map((k) => `export const ${k} = mod.${k};`), ''];
writeFileSync(join(dist, 'esm-wrapper.mjs'), lines.join('\n'));
console.log(`esm-wrapper: ${names.length} named exports`);
