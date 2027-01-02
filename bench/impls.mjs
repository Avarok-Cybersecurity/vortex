// Every implementation behind one shape: { ready, run(arg), close() }, `threads`
// workers fixed (min = max), each library's defaults otherwise.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { MiniPool } from './mini/pool.mjs';

const require = createRequire(import.meta.url);
const file = (fn) => fileURLToPath(new URL(`./workers/${fn}.cjs`, import.meta.url));

export const IMPLS = ['vortex', 'piscina', 'tinypool', 'workerpool', 'mini-wasm-push', 'mini-wasm-pull', 'mini-js-push'];
/** The ablation pools carry only lane-1 values (numbers, short strings). */
export const LANE1_ONLY = { has: (impl) => impl.startsWith('mini-') };

/** `vortex[@<label>][:<core>]`: a build snapshot in steps/<label>/dist (for paired A/B
 * runs) and the core it runs on (`js` or `rust`; absent: the build's default). */
function vortexBuild (impl) {
  const [name, core] = impl.split(':');
  const at = name.indexOf('@');
  const path = at === -1 ? '../dist/main.js' : `../steps/${name.slice(at + 1)}/dist/main.js`;
  return { path, extra: core === undefined ? {} : { core } };
}

export async function create (impl, fn, threads) {
  if (impl.startsWith('vortex') || impl.startsWith('piscina')) {
    // `piscina` is 5.3.2; `piscina@5.4.0` is that version, installed beside it.
    const build = impl.startsWith('piscina') ? { path: impl.replace('@', '-'), extra: {} } : vortexBuild(impl);
    const Pool = require(build.path);
    const pool = new Pool({ filename: file(fn), minThreads: threads, maxThreads: threads, ...build.extra });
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
  if (!impl.startsWith('mini-')) throw new Error(`unknown implementation: ${impl}`);
  // mini-<backend>[+pw][+pm]: wake an idle worker by port message (pw), deliver
  // completions to the main thread by port message (pm).
  const [backend, ...flags] = impl.slice('mini-'.length).split('+');
  const pool = new MiniPool({ backend, threads, fn, portWakeWorker: flags.includes('pw'), portWakeMain: flags.includes('pm') });
  return { ready: pool.ready, run: (a) => pool.run(a), close: () => pool.close() };
}
