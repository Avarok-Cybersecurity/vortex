import type { Worker, ResourceLimits as WorkerResourceLimits } from 'node:worker_threads';

import type { TaskQueue } from '../queue/task_queue';
import { isTaskQueue } from '../queue/task_queue';
import type { PiscinaLoadBalancer } from '../pool/balancer';
import type { CoreKind } from '../core/api';
import { maybeFileURLToPath, withNullPrototype } from '../common';
import { autoMaxQueue, piscinaDefaults, vortexDefaults } from './defaults';

export type ResourceLimits = WorkerResourceLimits;
export type EnvSpecifier = typeof Worker extends {
  new (filename: never, options?: { env: infer T }): Worker
} ? T : never;

export interface Options {
  filename?: string | null
  name?: string
  minThreads?: number
  maxThreads?: number
  idleTimeout?: number
  maxQueue?: number | 'auto'
  concurrentTasksPerWorker?: number
  atomics?: 'sync' | 'async' | 'disabled'
  resourceLimits?: ResourceLimits
  argv?: string[]
  execArgv?: string[]
  env?: EnvSpecifier
  workerData?: unknown
  taskQueue?: TaskQueue
  niceIncrement?: number
  trackUnmanagedFds?: boolean
  closeTimeout?: number
  recordTiming?: boolean
  stricterFIFO?: boolean
  loadBalancer?: PiscinaLoadBalancer
  workerHistogram?: boolean
  /** Vortex: bounded adaptive spin before an idle worker sleeps. */
  spin?: boolean
  /** Vortex: which core runs the pool: the JS core or the Rust core compiled to wasm. */
  core?: CoreKind
}

export interface FilledOptions extends Options {
  filename: string | null
  name: string
  minThreads: number
  maxThreads: number
  idleTimeout: number
  maxQueue: number
  concurrentTasksPerWorker: number
  atomics: 'sync' | 'async' | 'disabled'
  niceIncrement: number
  trackUnmanagedFds: boolean
  closeTimeout: number
  recordTiming: boolean
  stricterFIFO: boolean
  workerHistogram: boolean
  spin: boolean
  core: CoreKind
}

type Check = [(o: Options) => boolean, () => Error];
const nonNeg = (v: unknown): boolean => typeof v !== 'number' || v < 0;
const checks: Check[] = [
  [o => typeof o.filename !== 'string' && o.filename != null, () => new TypeError('options.filename must be a string or null')],
  [o => typeof o.name !== 'string' && o.name != null, () => new TypeError('options.name must be a string or null')],
  [o => o.minThreads !== undefined && nonNeg(o.minThreads), () => new TypeError('options.minThreads must be a non-negative integer')],
  [o => o.maxThreads !== undefined && (typeof o.maxThreads !== 'number' || o.maxThreads < 1), () => new TypeError('options.maxThreads must be a positive integer')],
  [o => o.minThreads !== undefined && o.maxThreads !== undefined && o.minThreads > o.maxThreads, () => new RangeError('options.minThreads and options.maxThreads must not conflict')],
  [o => o.idleTimeout !== undefined && nonNeg(o.idleTimeout), () => new TypeError('options.idleTimeout must be a non-negative integer')],
  [o => o.maxQueue !== undefined && o.maxQueue !== 'auto' && nonNeg(o.maxQueue), () => new TypeError('options.maxQueue must be a non-negative integer')],
  [o => o.concurrentTasksPerWorker !== undefined && (typeof o.concurrentTasksPerWorker !== 'number' || o.concurrentTasksPerWorker < 1), () => new TypeError('options.concurrentTasksPerWorker must be a positive integer')],
  [o => o.atomics != null && (typeof o.atomics !== 'string' || !['sync', 'async', 'disabled'].includes(o.atomics)), () => new TypeError('options.atomics should be a value of sync, sync or disabled.')],
  [o => o.resourceLimits !== undefined && (typeof o.resourceLimits !== 'object' || o.resourceLimits === null), () => new TypeError('options.resourceLimits must be an object')],
  [o => o.taskQueue !== undefined && !isTaskQueue(o.taskQueue), () => new TypeError('options.taskQueue must be a TaskQueue object')],
  [o => o.niceIncrement !== undefined && (typeof o.niceIncrement !== 'number' || (o.niceIncrement < 0 && process.platform !== 'win32')), () => new TypeError('options.niceIncrement must be a non-negative integer on Unix systems')],
  [o => o.trackUnmanagedFds !== undefined && typeof o.trackUnmanagedFds !== 'boolean', () => new TypeError('options.trackUnmanagedFds must be a boolean value')],
  [o => o.closeTimeout !== undefined && nonNeg(o.closeTimeout), () => new TypeError('options.closeTimeout must be a non-negative integer')],
  [o => o.loadBalancer !== undefined && (typeof o.loadBalancer !== 'function' || o.loadBalancer.length < 1), () => new TypeError('options.loadBalancer must be a function with at least two args')],
  [o => o.workerHistogram !== undefined && typeof o.workerHistogram !== 'boolean', () => new TypeError('options.workerHistogram must be a boolean')],
  [o => o.stricterFIFO !== undefined && typeof o.stricterFIFO !== 'boolean', () => new TypeError('options.stricterFIFO must be a boolean')],
  [o => o.spin !== undefined && typeof o.spin !== 'boolean', () => new TypeError('options.spin must be a boolean')],
  [o => o.core !== undefined && o.core !== 'js' && o.core !== 'rust', () => new TypeError("options.core must be 'js' or 'rust'")]
];

/** Throws piscina's error for the first invalid option (same order as piscina). */
export function validateOptions (opts: Options): void {
  for (const [invalid, error] of checks) {
    if (invalid(opts)) throw error();
  }
}

/** Fills defaults and applies piscina's min/max adjustments. `opts` is validated. */
export function fillOptions (opts: Options): FilledOptions {
  const filename = opts.filename ? maybeFileURLToPath(opts.filename) : null;
  const filled = withNullPrototype({
    ...piscinaDefaults,
    ...vortexDefaults,
    ...opts,
    filename,
    maxQueue: 0
  }) as FilledOptions;
  if (opts.maxThreads !== undefined && filled.minThreads >= opts.maxThreads) {
    filled.minThreads = opts.maxThreads;
  }
  if (opts.minThreads !== undefined && filled.maxThreads <= opts.minThreads) {
    filled.maxThreads = opts.minThreads;
  }
  filled.maxQueue = opts.maxQueue === 'auto'
    ? autoMaxQueue(filled.maxThreads)
    : opts.maxQueue ?? piscinaDefaults.maxQueue;
  return filled;
}
