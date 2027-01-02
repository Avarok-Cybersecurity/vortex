// Values that are one per thread however many copies of this package's modules the thread
// has loaded. A worker thread starts from one file that contains its own copy of the modules
// it needs (scripts/bundle-worker.mjs); a task that requires the package loads them again.
// Both copies must agree on who marked a value with move() and on the thread's own state,
// so those live on the thread's global object under one registered key.

export interface ThreadShared {
  kMovable: symbol
  kWorkerData: symbol
  /** Behind the `isWorkerThread` and `workerData` statics. */
  common: { isWorkerThread: boolean, workerData: unknown }
  /** In a worker thread of a pool: where its code came from (worker/boot.ts). */
  codeFrom: 'source' | 'main' | 'thread'
}

const KEY = Symbol.for('@avarok/vortex.thread');
const holder = globalThis as { [KEY]?: ThreadShared };

export const threadShared: ThreadShared = (holder[KEY] ??= {
  kMovable: Symbol('Piscina.kMovable'),
  kWorkerData: Symbol('Piscina.kWorkerData'),
  common: { isWorkerThread: false, workerData: undefined },
  codeFrom: 'source'
});
