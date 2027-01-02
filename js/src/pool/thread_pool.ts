// The pool's state and worker lifecycle (piscina's ThreadPool). Task admission and
// distribution live in admission.ts, close/destroy in shutdown.ts.
import { MessageChannel, Worker } from 'node:worker_threads';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { EventEmitterAsyncResource } from 'node:events';

import type { FilledOptions } from '../config/options';
import { Errors } from '../errors';
import { READY, type StartupMessage } from '../protocol';
import { workerCode } from './worker_code';
import { FixedQueue } from '../queue/fixed_queue';
import type { TaskQueue } from '../queue/task_queue';
import type { TaskInfo } from '../queue/task_info';
import { LeastBusyBalancer, type PiscinaLoadBalancer } from './balancer';
import { PiscinaHistogramHandler } from './histogram';
import { AsynchronouslyCreatedResourcePool } from './resource';
import { Transport } from './transport';
import { WorkerInfo } from './worker_info';
import { distributeQueued, onWorkerAvailable } from './admission';
import { prefetchApplies, promoteStaged, withdrawStaged } from './prefetch';

/** The worker's modules in one file (scripts/bundle-worker.mjs), from js/src/worker.ts. */
const WORKER_ENTRY = resolve(__dirname, '..', 'worker', 'entry.js');
const RESOLVED = Promise.resolve();

export class ThreadPool {
  readonly workers: AsynchronouslyCreatedResourcePool<WorkerInfo>;
  readonly taskQueue: TaskQueue;
  readonly transport: Transport;
  readonly histogram: PiscinaHistogramHandler | null;
  readonly balancer: PiscinaLoadBalancer;
  readonly maxCapacity: number;
  readonly start = performance.now();
  /** Threads started by the constructor that no worker of the pool owns yet. */
  readonly #started: Worker[] = [];
  readonly #awaitingRecord: WorkerInfo[] = [];
  readonly #startups = new Map<WorkerInfo, Omit<StartupMessage, 'record'>>();
  skipQueue: TaskInfo[] = [];
  readonly prefetch: boolean;
  /** Tasks staged in workers' inboxes; still queued for piscina's accounting. */
  staged = 0;
  completed = 0;
  needsDrain = false;
  startingUp = false;
  closingUp = false;
  workerFailsDuringBootstrap = false;
  destroying = false;

  constructor (readonly publicInterface: EventEmitterAsyncResource, readonly options: FilledOptions) {
    this.taskQueue = options.taskQueue ?? new FixedQueue();
    // The first threads start before the region is built: a thread takes tens of milliseconds
    // to come up, and it has its startup message long before it can read it.
    Transport.recordsFor(options);
    for (let i = 0; i < options.minThreads; i++) this.#started.push(this.#startThread());
    try {
      // Compiled now, while the threads started above come up.
      workerCode.get();
      this.transport = new Transport(options);
    } catch (error) {
      for (const worker of this.#started) void worker.terminate();
      throw error;
    }
    this.histogram = options.recordTiming
      ? new PiscinaHistogramHandler(this.transport.v, this.transport.base)
      : null;
    this.balancer = options.loadBalancer ??
      LeastBusyBalancer({ maximumUsage: options.concurrentTasksPerWorker });
    this.workers = new AsynchronouslyCreatedResourcePool<WorkerInfo>(options.concurrentTasksPerWorker);
    this.workers.onTaskDone((w) => onWorkerAvailable(this, w));
    this.maxCapacity = options.maxThreads * options.concurrentTasksPerWorker;
    this.prefetch = prefetchApplies(this);
    this.startingUp = true;
    this.ensureMinimumWorkers();
    this.startingUp = false;
  }

  ensureMinimumWorkers (): void {
    if (this.closingUp || this.destroying) return;
    while (this.workers.size < this.options.minThreads) this.addNewWorker();
  }

  #startThread (): Worker {
    const o = this.options;
    return new Worker(WORKER_ENTRY, {
      env: o.env,
      argv: o.argv,
      execArgv: o.execArgv,
      resourceLimits: o.resourceLimits,
      workerData: o.workerData,
      trackUnmanagedFds: o.trackUnmanagedFds
    });
  }

  addNewWorker (): void {
    if (this.closingUp) return;
    const o = this.options;
    const { port1, port2 } = new MessageChannel();
    const info = new WorkerInfo(this.#started.shift() ?? this.#startThread(), port1, this.transport, o.workerHistogram,
      (w, ticket, error, result) => this.#onResult(w, ticket, error, result));
    const startup: Omit<StartupMessage, 'record'> = {
      filename: o.filename,
      name: o.name,
      port: port2,
      atomics: o.atomics,
      niceIncrement: o.niceIncrement,
      region: this.transport.handle,
      arena: this.transport.arena.offset,
      slotBytes: this.transport.arena.slotBytes,
      // As it is now: a thread's cache once one has arrived (worker_code.ts).
      code: workerCode.get(),
      codeWanted: workerCode.wanted
    };

    info.onDestroy(() => { this.publicInterface.emit('workerDestroy', info.interface); });
    info.onWorkerMessage((message) => this.#onWorkerMessage(info, message));
    info.onWorkerError((err) => this.onError(info, err, false));
    info.onWorkerExit((code) => this.#onWorkerExit(info, code));
    info.onPortClose(() => { info.workerRef(); });

    if (this.startingUp) {
      // The initial workers count as ready at once; the event waits for listeners.
      info.markAsReady();
      queueMicrotask(() => {
        this.publicInterface.emit('workerCreate', info.interface);
        onWorkerAvailable(this, info);
      });
    } else {
      info.onReady(() => {
        this.publicInterface.emit('workerCreate', info.interface);
        onWorkerAvailable(this, info);
      });
    }

    const record = this.transport.takeRecord(o.workerHistogram);
    if (record === null) this.#awaitingRecord.push(info);
    else info.start(record, startup);
    info.workerUnref();
    this.workers.add(info);
    this.#startups.set(info, startup);
  }

  #onResult (info: WorkerInfo, ticket: number, error: unknown, result: unknown): void {
    promoteStaged(this, info);
    const taskInfo = info.popTask(ticket);
    this.workers.taskDone(info);
    if (taskInfo == null) {
      this.publicInterface.emit('error', new Error(`Unexpected result from Worker for slot ${ticket & 0xFFFF}`));
    } else {
      taskInfo.done(error as Error | null, result);
    }
  }

  #onWorkerMessage (info: WorkerInfo, message: unknown): void {
    if (typeof message === 'object' && message !== null && READY in message) {
      if (info.currentUsage() === 0) info.unref();
      if (!info.isReady()) info.markAsReady();
    } else {
      this.publicInterface.emit('message', message);
    }
  }

  #onWorkerExit (info: WorkerInfo, code: number): void {
    // Results completed before the exit are delivered first; the worker may have died
    // between clearing the main thread's mark and posting MSG_WAKE.
    this.transport.wake();
    workerCode.workerExited();
    if (!this.destroying) this.onError(info, Errors.WorkerExited(code), true);
    this.#startups.delete(info);
    const waiting = this.#awaitingRecord.indexOf(info);
    if (waiting !== -1) this.#awaitingRecord.splice(waiting, 1);
    if (info.record === null) return;
    this.transport.releaseRecord(info.record);
    if (this.transport.starved && !this.destroying) distributeQueued(this);
    const next = this.#awaitingRecord.shift();
    if (next === undefined) return;
    const record = this.transport.takeRecord(this.options.workerHistogram);
    next.start(record!, this.#startups.get(next)!);
  }

  onError (info: WorkerInfo, err: Error, onlyErrorUnfinishedTasks: boolean): void {
    withdrawStaged(this, info);
    const taskInfos = [...info.taskInfos.values()];
    info.taskInfos.clear();
    this.removeWorker(info);
    if (info.isReady() && !this.workerFailsDuringBootstrap) {
      this.ensureMinimumWorkers();
    } else {
      // Workers that fail while starting would fail again: do not respawn them.
      this.workerFailsDuringBootstrap = true;
    }
    if (taskInfos.length > 0) {
      for (const taskInfo of taskInfos) taskInfo.done(err, null);
    } else if (!onlyErrorUnfinishedTasks) {
      this.publicInterface.emit('error', err);
    }
  }

  removeWorker (info: WorkerInfo): void {
    withdrawStaged(this, info);
    info.destroy();
    this.workers.delete(info);
  }

  removeTaskFromQueue (taskInfo: TaskInfo): void {
    this.taskQueue.remove(taskInfo);
    const i = this.skipQueue.indexOf(taskInfo);
    if (i !== -1) this.skipQueue.splice(i, 1);
  }

  /** Tasks waiting to start, staged ones included. */
  get queued (): number {
    return this.taskQueue.size + this.staged;
  }

  pendingCapacity (): number {
    return this.workers.pendingItems.size * this.options.concurrentTasksPerWorker;
  }

  readonly #maybeDrain = (): void => { this.maybeDrain(); };

  /** maybeDrain from a microtask. Node's queueMicrotask allocates an AsyncResource per
   * call; a resolved promise's job runs on the same queue in the same order. */
  scheduleMaybeDrain (): void {
    void RESOLVED.then(this.#maybeDrain);
  }

  maybeDrain (): void {
    const usage = this.workers.getCurrentUsage();
    if (this.maxCapacity === usage) {
      this.needsDrain = true;
      queueMicrotask(() => this.publicInterface.emit('needsDrain'));
    } else if (this.maxCapacity > usage && this.needsDrain) {
      this.needsDrain = false;
      queueMicrotask(() => this.publicInterface.emit('drain'));
    }
  }
}
