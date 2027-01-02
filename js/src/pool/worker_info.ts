// The main thread's record of one worker thread (piscina's WorkerInfo), with tasks
// carried through the shared region instead of one message per task.
import assert from 'node:assert';
import { Worker, receiveMessageOnPort, type MessagePort, type WorkerOptions } from 'node:worker_threads';

import { TERMINATE_REPEAT_MS } from '../config/tuning';
import { Errors } from '../errors';
import { MSG_CODE, MSG_DROP, MSG_NAME, MSG_NUDGE, MSG_TASK, MSG_WAKE, type ResultMessage, type StartupMessage, type ToMain } from '../protocol';
import type { TaskInfo } from '../queue/task_info';
import { kWorkerData } from '../symbols';
import { LANE_ARENA } from '../wasm/codec';
import { histWorker } from '../core/api';
import { summarize, type PiscinaHistogramSummary } from './histogram';
import { AsynchronouslyCreatedResource } from './resource';
import { terminateUntilExit } from './terminate';
import type { Completed, TicketOwner, Transport } from './transport';
import { workerCode } from './worker_code';

export interface PiscinaWorker {
  id: number
  currentUsage: number
  isRunningAbortableTask: boolean
  histogram: PiscinaHistogramSummary | null
  terminating: boolean
  destroyed: boolean
  [kWorkerData]: WorkerInfo
}

export type TaskResultHandler = (worker: WorkerInfo, ticket: number, error: unknown, result: unknown) => void;

export class WorkerInfo extends AsynchronouslyCreatedResource implements TicketOwner {
  readonly worker: Worker;
  readonly taskInfos = new Map<number, TaskInfo>();
  /** Tasks queued in this worker's inbox behind its current one (see prefetch.ts). */
  readonly staged: TaskInfo[] = [];
  idleTimeout: NodeJS.Timeout | null = null;
  terminating = false;
  destroyed = false;
  record: number | null = null;
  readonly #names = new Set<number>();
  readonly #results = new Map<number, ResultMessage>();

  constructor (
    workerOptions: { filename: string } & WorkerOptions,
    readonly port: MessagePort,
    readonly transport: Transport,
    readonly enableHistogram: boolean,
    readonly onResult: TaskResultHandler
  ) {
    super();
    const { filename, ...options } = workerOptions;
    this.worker = new Worker(filename, options);
    this.port.on('message', (m: ToMain) => {
      if (m.k === MSG_WAKE) this.transport.wake();
      else if (m.k === MSG_CODE) workerCode.offer(m.source, m.cache);
      else this.#results.set(m.ticket, m);
    });
  }

  get id (): number { return this.worker.threadId; }

  onWorkerMessage (handler: (msg: unknown) => void): void { this.worker.on('message', handler); }
  onWorkerError (handler: (err: Error) => void): void { this.worker.on('error', handler); }
  onWorkerExit (handler: (code: number) => void): void { this.worker.on('exit', handler); }
  onPortClose (handler: () => void): void { this.port.on('close', handler); }

  /** Sends the startup message once a record is available for this worker. */
  start (record: number, msg: Omit<StartupMessage, 'record'>): void {
    this.record = record;
    const startup: StartupMessage = { ...msg, record };
    this.worker.postMessage(startup, [msg.port]);
  }

  workerRef (): this { this.worker.ref(); return this; }
  workerUnref (): this { this.worker.unref(); return this; }
  ref (): this { this.port.ref(); return this; }
  unref (): this { this.port.unref(); return this; }

  destroy (): void {
    if (this.terminating || this.destroyed) return;
    this.terminating = true;
    this.clearIdleTimeout();
    terminateUntilExit(this.worker, TERMINATE_REPEAT_MS);
    this.port.close();
    for (const taskInfo of this.taskInfos.values()) taskInfo.done(Errors.ThreadTermination());
    this.taskInfos.clear();
    this.terminating = false;
    this.destroyed = true;
    this.markAsDestroyed();
  }

  setIdleTimeout (handler: () => void, ms: number): void {
    this.idleTimeout = setTimeout(handler, ms).unref();
  }

  clearIdleTimeout (): void {
    if (this.idleTimeout != null) {
      clearTimeout(this.idleTimeout);
      this.idleTimeout = null;
    }
  }

  /** Writes the task into its reserved slot and hands it to this worker. */
  postTask (taskInfo: TaskInfo, ticket: number): void {
    if (!this.#write(taskInfo, ticket, taskInfo.releaseTask())) return;
    const busy = this.taskInfos.size > 0;
    if (this.idleTimeout !== null) queueMicrotask(() => this.clearIdleTimeout());
    taskInfo.workerInfo = this;
    taskInfo.ticket = ticket;
    this.taskInfos.set(ticket, taskInfo);
    this.ref();
    this.transport.assign(ticket, this.record!, this);
    // A worker with tasks in flight is not parked: it learns of new work by message.
    if (busy) this.port.postMessage({ k: MSG_NUDGE });
  }

  /** Writes the task into its reserved slot and queues it behind the current task. The
   * argument stays on the task until it starts, so a withdrawn task can be placed again.
   * False: it could not be written and has been rejected. */
  stageTask (taskInfo: TaskInfo, ticket: number): boolean {
    if (!this.#write(taskInfo, ticket, taskInfo.task)) return false;
    taskInfo.ticket = ticket;
    this.staged.push(taskInfo);
    this.transport.stage(ticket, this.record!, this);
    return true;
  }

  /** The oldest staged task starts next on this worker: it becomes one of its tasks. */
  promoteStaged (): TaskInfo | null {
    const taskInfo = this.staged.shift();
    if (taskInfo === undefined) return null;
    taskInfo.releaseTask();
    taskInfo.workerInfo = this;
    this.taskInfos.set(taskInfo.ticket, taskInfo);
    return taskInfo;
  }

  /** Takes back every staged task the worker has not claimed, newest first; a task it
   * already claimed becomes one of its tasks. */
  withdrawStaged (): TaskInfo[] {
    const withdrawn: TaskInfo[] = [];
    while (this.staged.length > 0) {
      const taskInfo = this.staged.pop()!;
      if (this.transport.unstage(taskInfo.ticket, this.record!)) {
        this.port.postMessage({ k: MSG_DROP, ticket: taskInfo.ticket });
        taskInfo.ticket = -1;
        withdrawn.push(taskInfo);
      } else {
        taskInfo.releaseTask();
        taskInfo.workerInfo = this;
        this.taskInfos.set(taskInfo.ticket, taskInfo);
      }
    }
    return withdrawn;
  }

  /** False when the task could not be written (it has been rejected, the slot freed). */
  #write (taskInfo: TaskInfo, ticket: number, task: unknown): boolean {
    assert(!this.terminating && !this.destroyed);
    assert(this.record !== null, 'a worker receives tasks only once it has a record');
    const t = this.transport;
    const nameId = t.nameId(taskInfo.filename, taskInfo.name);
    try {
      if (!this.#names.has(nameId)) {
        this.port.postMessage({ k: MSG_NAME, id: nameId, filename: taskInfo.filename, name: taskInfo.name });
        this.#names.add(nameId);
      }
      const transfer = taskInfo.transferList ?? [];
      if (transfer.length > 0 || !t.arena.write(ticket, task, nameId)) {
        this.port.postMessage({ k: MSG_TASK, ticket, task }, transfer);
        t.arena.writePortLane(ticket, nameId);
      }
    } catch (err) {
      // Unserializable argument or invalid transfer list (piscina rejects the task).
      t.release(ticket);
      taskInfo.done(err as Error);
      return false;
    }
    return true;
  }

  read (ticket: number): Completed | null {
    if (this.destroyed) return null;
    const arena = this.transport.arena;
    if (arena.lane(ticket) === LANE_ARENA) return { error: null, result: arena.read(ticket) };
    return this.#takeResult(ticket);
  }

  deliver (ticket: number, completed: Completed): void {
    this.onResult(this, ticket, completed.error, completed.result);
    if (this.taskInfos.size === 0) this.unref();
  }

  #takeResult (ticket: number): ResultMessage {
    for (;;) {
      const stashed = this.#results.get(ticket);
      if (stashed !== undefined) {
        this.#results.delete(ticket);
        return stashed;
      }
      const entry = receiveMessageOnPort(this.port);
      if (entry === undefined) throw new Error('vortex: a completed result is missing from the port');
      const m = entry.message as ToMain;
      if (m.k === MSG_WAKE) this.transport.wakeSeen();
      else if (m.k === MSG_CODE) workerCode.offer(m.source, m.cache);
      else this.#results.set(m.ticket, m);
    }
  }

  isRunningAbortableTask (): boolean {
    if (this.taskInfos.size !== 1) return false;
    const [task] = this.taskInfos.values();
    return task!.abortSignal != null;
  }

  currentUsage (): number {
    return this.isRunningAbortableTask() ? Infinity : this.taskInfos.size;
  }

  popTask (ticket: number): TaskInfo | null {
    const task = this.taskInfos.get(ticket) ?? null;
    if (task != null) this.taskInfos.delete(ticket);
    return task;
  }

  histogramSummary (): PiscinaHistogramSummary | null {
    if (!this.enableHistogram || this.record === null) return null;
    return summarize(this.transport.v, this.transport.base, histWorker(this.record));
  }

  #interface: PiscinaWorker | null = null;

  /** The balancer's view of this worker: live getters, built once per worker. */
  get interface (): PiscinaWorker {
    if (this.#interface !== null) return this.#interface;
    const worker = this;
    this.#interface = {
      get id () { return worker.worker.threadId; },
      get currentUsage () { return worker.currentUsage(); },
      get isRunningAbortableTask () { return worker.isRunningAbortableTask(); },
      get histogram () { return worker.histogramSummary(); },
      get terminating () { return worker.terminating; },
      get destroyed () { return worker.destroyed; },
      [kWorkerData]: worker
    };
    return this.#interface;
  }
}
