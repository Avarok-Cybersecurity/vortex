// The ONLY module holding implicit defaults (owner decision Q5). Each piscina value
// is copied from piscina 5.3.2 (src/index.ts kDefaultOptions / kDefaultRunOptions /
// kDefaultCloseOptions) and checked value by value against it by
// js/test/defaults.test.mjs. The vortex-owned defaults (spin, core) are last.
import { getAvailableParallelism } from '../common';

const cpuParallelism: number = getAvailableParallelism();

export const piscinaDefaults = Object.freeze({
  filename: null,
  name: 'default',
  minThreads: Math.max(Math.floor(cpuParallelism / 2), 1),
  maxThreads: cpuParallelism * 1.5,
  idleTimeout: 0,
  maxQueue: Infinity,
  concurrentTasksPerWorker: 1,
  atomics: 'sync',
  niceIncrement: 0,
  trackUnmanagedFds: true,
  closeTimeout: 30000,
  recordTiming: true,
  stricterFIFO: false,
  workerHistogram: false
} as const);

/** `maxQueue: 'auto'` resolves to this function of the (adjusted) maxThreads. */
export function autoMaxQueue (maxThreads: number): number {
  return maxThreads ** 2;
}

export const runDefaults = Object.freeze({
  transferList: undefined,
  filename: null,
  signal: null,
  name: null
} as const);

export const closeDefaults = Object.freeze({ force: false } as const);

/** Signal reason used for tasks submitted while the pool closes or is destroyed. */
export const closingAbortReason = 'queue is being terminated';
/** AbortError cause for queued tasks dropped by `close({ force: true })`. */
export const forceCloseAbortReason = 'pool is closed';

/** Vortex options. `spin` (Q7): bounded adaptive spin before a worker sleeps, on by
 * default, decaying to zero while idle; `spin: false` disables it. `core` (owner,
 * 2026-11-27): the JS core by default; `core: 'rust'` opts into the wasm core. */
export const vortexDefaults = Object.freeze({ spin: true, core: 'js' } as const);
