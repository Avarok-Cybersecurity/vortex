import type { MessagePort } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
import { AsyncResource } from 'node:async_hooks';

import type { Task, PiscinaTask } from './task_queue';
import { onabort, type AbortSignalAny } from '../abort';
import { isMovable } from '../common';
import { kTransferable, kValue, kQueueOptions } from '../symbols';

export type TaskCallback = (err: Error | null, result: unknown) => void;
export type TransferList = MessagePort extends {
  postMessage: (value: unknown, transferList: infer T) => unknown
} ? T : never;
export type TransferListItem = TransferList extends Array<infer T> ? T : never;

interface TaskInfoParameters {
  task: unknown
  transferList: TransferList
  filename: string
  name: string
  abortSignal: AbortSignalAny | null
  triggerAsyncId: number
}

let taskIdCounter = 0;

// An AsyncResource, so diagnostic tools see posting a task and receiving its result
// as related (resource type 'Piscina.Task', as in piscina).
export class TaskInfo extends AsyncResource implements Task {
  callback: TaskCallback;
  task: unknown;
  transferList: TransferList;
  filename: string;
  name: string;
  taskId: number;
  abortSignal: AbortSignalAny | null;
  /** Set when the task is handed to a worker. */
  workerInfo: object | null = null;
  ticket = -1;
  created: number;
  started: number;
  aborted = false;
  #abortListener: (() => void) | null = null;
  #abortCleaner: (() => void) | null = null;

  constructor (p: TaskInfoParameters, callback: TaskCallback) {
    super('Piscina.Task', { requireManualDestroy: true, triggerAsyncId: p.triggerAsyncId });
    this.callback = callback;
    this.task = p.task;
    this.transferList = p.transferList;
    // A Transferable from move() joins the transfer list automatically.
    if (isMovable(p.task)) {
      this.transferList = (this.transferList ?? []).concat(p.task[kTransferable] as TransferListItem);
      this.task = p.task[kValue];
    }
    this.filename = p.filename;
    this.name = p.name;
    this.taskId = taskIdCounter++;
    this.abortSignal = p.abortSignal;
    this.created = performance.now();
    this.started = 0;
  }

  onAbort (handler: () => void): void {
    this.#abortListener = () => {
      this.aborted = true;
      handler();
    };
  }

  setAbortListener (signal: AbortSignalAny): void {
    this.#abortCleaner = onabort(signal, this.#abortListener ?? (() => { this.aborted = true; }));
  }

  releaseTask (): unknown {
    const task = this.task;
    this.task = null;
    return task;
  }

  done (err: Error | null, result?: unknown): void {
    this.runInAsyncScope(this.callback, null, err, result);
    this.emitDestroy();
    this.#abortCleaner?.();
  }

  get [kQueueOptions] (): object | null {
    return (this.task as { [kQueueOptions]?: object } | null)?.[kQueueOptions] ?? null;
  }

  get interface (): PiscinaTask {
    return {
      taskId: this.taskId,
      filename: this.filename,
      name: this.name,
      created: this.created,
      isAbortable: this.abortSignal !== null,
      [kQueueOptions]: this[kQueueOptions]
    };
  }
}
