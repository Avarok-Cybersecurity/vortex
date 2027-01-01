// The public class: piscina 5.3.2's interface over the vortex core.
import { EventEmitterAsyncResource } from 'node:events';
import { performance } from 'node:perf_hooks';
import { types } from 'node:util';
import type { Worker, MessagePort } from 'node:worker_threads';

import type { AbortSignalAny } from './abort';
import { closeDefaults, runDefaults } from './config/defaults';
import { fillOptions, validateOptions, type FilledOptions, type Options } from './config/options';
import { commonState, isTransferable, markMovable, withNullPrototype, type Transferable } from './common';
import { ArrayTaskQueue } from './queue/array_queue';
import { FixedQueue } from './queue/fixed_queue';
import type { TransferList, TransferListItem } from './queue/task_info';
import { requireNiceFor } from './nice';
import { runTask } from './pool/admission';
import { close, destroy } from './pool/shutdown';
import { ThreadPool } from './pool/thread_pool';
import type { PiscinaHistogram } from './pool/histogram';
import { kQueueOptions, kTransferable, kValue } from './symbols';
import { buildHistogram, DirectlyTransferable, ArrayBufferViewTransferable } from './public_helpers';
import { version } from './version';

export interface RunOptions {
  transferList?: TransferList
  filename?: string | null
  signal?: AbortSignalAny | null
  name?: string | null
}

export interface CloseOptions { force?: boolean }

export default class Piscina<T = unknown, R = unknown> extends EventEmitterAsyncResource {
  #pool: ThreadPool;
  #histogram: PiscinaHistogram | null = null;

  constructor (options: Options = {}) {
    const opts = withNullPrototype(options);
    super(withNullPrototype(opts as object, { name: 'Piscina' }));
    validateOptions(opts);
    const filled = fillOptions(opts);
    requireNiceFor(filled.niceIncrement);
    this.#pool = new ThreadPool(this, filled);
  }

  run (task: T, options: RunOptions = runDefaults): Promise<R> {
    if (options === null || typeof options !== 'object') {
      return Promise.reject(new TypeError('options must be an object'));
    }
    // The frozen defaults are already safe to read; any other object is copied first.
    const o = options === runDefaults ? runDefaults : withNullPrototype(options);
    const transferList = o.transferList;
    const signal = o.signal ?? null;
    const filename = o.filename ?? null;
    const name = o.name ?? null;
    if (transferList !== undefined && !Array.isArray(transferList)) {
      return Promise.reject(new TypeError('transferList argument must be an Array'));
    }
    if (filename != null && typeof filename !== 'string') {
      return Promise.reject(new TypeError('filename argument must be a string'));
    }
    if (name != null && typeof name !== 'string') {
      return Promise.reject(new TypeError('name argument must be a string'));
    }
    if (signal != null && typeof signal !== 'object') {
      return Promise.reject(new TypeError('signal argument must be an object'));
    }
    return runTask(this.#pool, task, { transferList, filename, name, signal }, this.asyncResource.asyncId()) as Promise<R>;
  }

  async close (options: CloseOptions = closeDefaults): Promise<void> {
    if (options === null || typeof options !== 'object') throw TypeError('options must be an object');
    const { force } = withNullPrototype(options);
    if (force !== undefined && typeof force !== 'boolean') {
      return Promise.reject(new TypeError('force argument must be a boolean'));
    }
    return close(this.#pool, force ?? closeDefaults.force);
  }

  destroy (): Promise<void> {
    return destroy(this.#pool);
  }

  [Symbol.dispose] (): void {
    void this.close();
  }

  [Symbol.asyncDispose] (): Promise<void> {
    return this.close();
  }

  get maxThreads (): number { return this.#pool.options.maxThreads; }
  get minThreads (): number { return this.#pool.options.minThreads; }
  get options (): FilledOptions { return this.#pool.options; }

  get threads (): Worker[] {
    return [...this.#pool.workers].map((info) => info.worker);
  }

  get idleThreads (): number {
    let count = 0;
    for (const info of this.#pool.workers.readyItems) if (info.currentUsage() === 0) count++;
    return count;
  }

  get queueSize (): number {
    const pool = this.#pool;
    return Math.max(pool.queued + pool.skipQueue.length - pool.pendingCapacity(), 0);
  }

  get completed (): number { return this.#pool.completed; }

  get histogram (): PiscinaHistogram {
    this.#histogram ??= buildHistogram(this.#pool.histogram);
    return this.#histogram;
  }

  get utilization (): number {
    const h = this.#pool.histogram;
    if (h == null) return 0;
    const count = h.runTimeCount;
    if (count === 0) return 0;
    // Realized compute time (mean run time × samples) over the pool's capacity so far.
    const capacity = this.duration * this.#pool.options.maxThreads;
    return (h.runTimeSummary.mean / 1000) * count / capacity;
  }

  get duration (): number { return performance.now() - this.#pool.start; }
  get needsDrain (): boolean { return this.#pool.needsDrain; }

  static get isWorkerThread (): boolean { return commonState.isWorkerThread; }
  static get workerData (): unknown { return commonState.workerData; }
  /** Vortex's own version (owner decision Q6). */
  static get version (): string { return version; }
  /** The piscina release whose interface and test suite vortex matches. */
  static get compatibleWith (): string { return '5.3.2'; }
  static get Piscina (): typeof Piscina { return Piscina; }
  static get FixedQueue (): typeof FixedQueue { return FixedQueue; }
  static get ArrayTaskQueue (): typeof ArrayTaskQueue { return ArrayTaskQueue; }

  static move (val: Transferable | TransferListItem | ArrayBufferView | ArrayBuffer | MessagePort): unknown {
    if (val != null && typeof val === 'object' && typeof val !== 'function') {
      let moved: object = val;
      if (!isTransferable(val)) {
        moved = types.isArrayBufferView(val)
          ? new ArrayBufferViewTransferable(val as ArrayBufferView)
          : new DirectlyTransferable(val);
      }
      markMovable(moved);
      return moved;
    }
    return val;
  }

  static get transferableSymbol (): typeof kTransferable { return kTransferable; }
  static get valueSymbol (): typeof kValue { return kValue; }
  static get queueOptionsSymbol (): typeof kQueueOptions { return kQueueOptions; }
}
