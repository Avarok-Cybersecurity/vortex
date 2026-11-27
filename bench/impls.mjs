// Every implementation behind one shape: { ready, run(arg), close() }, `threads`
// workers fixed (min = max), each library's defaults otherwise.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { MiniPool } from './mini/pool.mjs';

const require = createRequire(import.meta.url);
const file = (fn) => fileURLToPath(new URL(`./workers/${fn}.cjs`, import.meta.url));

export const IMPLS = ['vortex', 'piscina', 'tinypool', 'workerpool', 'mini-wasm-push', 'mini-wasm-pull', 'mini-js-push'];
/** The ablation pools carry only lane-1 values (numbers, short strings). */
export const LANE1_ONLY = new Set(['mini-wasm-push', 'mini-wasm-pull', 'mini-js-push']);

/** `vortex@<label>`: a build snapshot in steps/<label>/dist, for paired A/B runs. */
function vortexBuild (impl) {
  const at = impl.indexOf('@');
  return at === -1 ? '../dist/main.js' : `../steps/${impl.slice(at + 1)}/dist/main.js`;
}

export async function create (impl, fn, threads) {
  if (impl.startsWith('vortex') || impl === 'piscina') {
    const Pool = impl === 'piscina' ? require('piscina') : require(vortexBuild(impl));
    const pool = new Pool({ filename: file(fn), minThreads: threads, maxThreads: threads });
    return { ready: Promise.resolve(), run: (a) => pool.run(a), close: () => pool.destroy() };
  }
  if (impl === 'tinypool') {
    const { Tinypool } = await import('tinypool');
    const pool = new Tinypool({ filename: file(fn), minThreads: threads, maxThreads: threads });
    return { ready: Promise.resolve(), run: (a) => pool.run(a), close: () => pool.destroy() };
  }
  if (impl === 'workerpool') {
    const workerpool = require('workerpool');
    const pool = workerpool.pool(file('wp'), { minWorkers: threads, maxWorkers: threads, workerType: 'thread' });
    return { ready: Promise.resolve(), run: (a) => pool.exec(fn, [a]), close: () => pool.terminate(true) };
  }
  const backend = impl.slice('mini-'.length);
  const pool = new MiniPool({ backend, threads, fn });
  return { ready: pool.ready, run: (a) => pool.run(a), close: () => pool.close() };
}
