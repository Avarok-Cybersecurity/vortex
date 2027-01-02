// Task admission and distribution, with piscina 5.3.2's rules: a FIFO task queue,
// a skip queue for abortable tasks a busy pool cannot place, eager spawning up to
// maxThreads, and maxQueue limits counted against workers still starting.
import { performance } from 'node:perf_hooks';

import { AbortError, abortReason, type AbortSignalAny } from '../abort';
import { closingAbortReason } from '../config/defaults';
import { maybeFileURLToPath, promiseResolvers } from '../common';
import { Errors } from '../errors';
import { TaskInfo, type TransferList } from '../queue/task_info';
import { kWorkerData } from '../symbols';
import type { ThreadPool } from './thread_pool';
import type { PiscinaWorker, WorkerInfo } from './worker_info';
import { stageQueued, stealStaged } from './prefetch';

export interface TaskRequest {
  filename: string | null
  name: string | null
  transferList: TransferList | undefined
  signal: AbortSignalAny | null
}

export function onWorkerAvailable (pool: ThreadPool, info: WorkerInfo): void {
  distributeQueued(pool);
  if (pool.prefetch) {
    if (stealStaged(pool, info)) distributeQueued(pool);
    stageQueued(pool);
  }
  if (pool.options.idleTimeout === Infinity) return;
  if (info.currentUsage() === 0 && pool.workers.size > pool.options.minThreads) {
    info.setIdleTimeout(() => {
      // Work arrived meanwhile: the timeout is set again when it finishes.
      if (info.currentUsage() !== 0) return;
      if (pool.workers.size > pool.options.minThreads) pool.removeWorker(info);
    }, pool.options.idleTimeout);
  }
}

/** With the default balancer, no task can be placed while every worker is at its limit;
 * walking the queue then only shifts and re-queues its head. */
function anyWorkerHasRoom (pool: ThreadPool): boolean {
  for (const w of pool.workers) if (w.currentUsage() < pool.options.concurrentTasksPerWorker) return true;
  return false;
}

export function distributeQueued (pool: ThreadPool): void {
  if (pool.prefetch && pool.workers.size >= pool.options.maxThreads && !anyWorkerHasRoom(pool)) return;
  let workers: PiscinaWorker[] | null = null;
  while (pool.taskQueue.size > 0 || pool.skipQueue.length > 0) {
    // Tasks skipped earlier go first.
    const taskInfo = pool.skipQueue.shift() ?? pool.taskQueue.shift() as TaskInfo;
    workers ??= [...pool.workers].map((w) => w.interface);
    if (distributeTask(pool, taskInfo, workers)) continue;
    if (pool.workers.size < pool.options.maxThreads) {
      pool.addNewWorker();
      continue;
    }
    break;
  }
}

function distributeTask (pool: ThreadPool, task: TaskInfo, workers: PiscinaWorker[]): boolean {
  if (task.aborted) return true;
  const candidate = pool.balancer(task.interface, workers);
  // Without a free slot the placement cannot happen yet (see docs/COMPAT.md).
  const target = candidate?.[kWorkerData];
  const ticket = target != null && target.record !== null ? pool.transport.reserve() : null;
  if (candidate != null && ticket !== null) {
    const now = performance.now();
    pool.histogram?.recordWaitTime(now - task.created);
    task.started = now;
    target!.postTask(task, ticket);
    pool.scheduleMaybeDrain();
    return true;
  }
  returnUndistributedTask(pool, task, !pool.options.stricterFIFO);
  return false;
}

function returnUndistributedTask (pool: ThreadPool, task: TaskInfo, toTail: boolean): void {
  if (task.abortSignal != null) {
    if (toTail) pool.skipQueue.push(task);
    else pool.skipQueue.unshift(task);
  } else if (toTail) {
    pool.taskQueue.push(task);
  } else if (pool.taskQueue.unshift != null) {
    pool.taskQueue.unshift(task);
  } else {
    pool.taskQueue.push(task);
  }
}

export function runTask (pool: ThreadPool, task: unknown, request: TaskRequest, triggerAsyncId: number): Promise<unknown> {
  const filenameOrNull = request.filename ?? pool.options.filename;
  const name = request.name ?? pool.options.name;
  if (typeof filenameOrNull !== 'string') return Promise.reject(Errors.FilenameNotProvided());
  const filename = maybeFileURLToPath(filenameOrNull);

  let signal: AbortSignalAny | null;
  if (pool.closingUp || pool.destroying) {
    const controller = new AbortController();
    controller.abort(closingAbortReason);
    signal = controller.signal;
  } else {
    signal = request.signal;
  }

  const { promise, resolve, reject } = promiseResolvers<unknown>();
  const taskInfo: TaskInfo = new TaskInfo({
    task,
    transferList: request.transferList ?? [],
    filename,
    name,
    abortSignal: signal,
    triggerAsyncId
  }, (err, result) => {
    pool.completed++;
    if (taskInfo.started) pool.histogram?.recordRunTime(performance.now() - taskInfo.started);
    if (err !== null) reject(err);
    else resolve(result);
    pool.scheduleMaybeDrain();
  });

  if (signal != null) {
    if ((signal as { aborted?: boolean }).aborted) {
      reject(new AbortError(abortReason(signal)));
      return promise;
    }
    taskInfo.onAbort(() => {
      // Reject first, so the AbortError wins over the termination error below.
      reject(new AbortError(abortReason(signal)));
      if (taskInfo.workerInfo != null) {
        pool.removeWorker(taskInfo.workerInfo as WorkerInfo);
        pool.ensureMinimumWorkers();
      } else {
        pool.removeTaskFromQueue(taskInfo);
      }
    });
    taskInfo.setAbortListener(signal);
  }

  if (pool.queued > 0) {
    const totalCapacity = pool.options.maxQueue + pool.pendingCapacity();
    if (pool.queued >= totalCapacity) {
      reject(pool.options.maxQueue === 0 ? Errors.NoTaskQueueAvailable() : Errors.TaskQueueAtLimit());
    } else {
      pool.taskQueue.push(taskInfo);
      // Spawn eagerly so a cold pool does not serialize the first burst.
      if (pool.workers.size < pool.options.maxThreads) pool.addNewWorker();
      stageQueued(pool);
    }
    pool.scheduleMaybeDrain();
    return promise;
  }

  const workers = [...pool.workers.readyItems].map((w) => w.interface);
  if (!distributeTask(pool, taskInfo, workers)) {
    if (pool.workers.size < pool.options.maxThreads) pool.addNewWorker();
    if (pool.options.maxQueue <= 0 && pool.pendingCapacity() === 0) {
      reject(Errors.NoTaskQueueAvailable());
    }
    stageQueued(pool);
  }
  pool.scheduleMaybeDrain();
  return promise;
}
