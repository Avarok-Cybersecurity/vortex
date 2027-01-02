// Push prefetch: while every worker is busy, the head of the queue is staged in a busy
// worker's inbox so it starts the moment that worker's current task ends, without a
// round trip through the main thread. A staged task is still queued as far as piscina's
// semantics go: it counts in queueSize, and it becomes the worker's task (started, its
// wait time recorded) when the task ahead of it settles. Until the worker claims it, it
// can be withdrawn (core: slot_stage), which happens when another worker goes idle with
// nothing queued, and when its worker is removed.
//
// Only with the default balancer (a custom one decides placement itself) and queue (a
// withdrawn task goes back to its head), one task per worker, and tasks without an
// abort signal or transfer list.
import { performance } from 'node:perf_hooks';

import type { TaskInfo } from '../queue/task_info';
import type { ThreadPool } from './thread_pool';
import type { WorkerInfo } from './worker_info';

/** Staged tasks per worker, behind its one running task. */
const STAGED_PER_WORKER = 1;

export function prefetchApplies (pool: ThreadPool): boolean {
  const o = pool.options;
  return o.loadBalancer === undefined && o.taskQueue === undefined && o.concurrentTasksPerWorker === 1;
}

function stageable (task: TaskInfo): boolean {
  return task.abortSignal == null && (task.transferList ?? []).length === 0;
}

function target (pool: ThreadPool): WorkerInfo | null {
  for (const info of pool.workers.readyItems) {
    if (info.staged.length < STAGED_PER_WORKER && info.taskInfos.size === 1 &&
        !info.terminating && !info.destroyed && info.record !== null &&
        !info.isRunningAbortableTask() && pool.transport.canStage(info.record)) return info;
  }
  return null;
}

/** Stages queued tasks while a busy worker has room. */
export function stageQueued (pool: ThreadPool): void {
  if (!pool.prefetch || pool.skipQueue.length > 0 || pool.closingUp || pool.destroying) return;
  while (pool.taskQueue.size > 0) {
    const head = pool.taskQueue.shift() as TaskInfo;
    const info = stageable(head) ? target(pool) : null;
    const ticket = info !== null ? pool.transport.reserve() : null;
    if (info === null || ticket === null) {
      unshiftTask(pool, head);
      return;
    }
    if (info.stageTask(head, ticket)) pool.staged++;
  }
}

/** A task of `info` settled: the task staged behind it is now its running task. */
export function promoteStaged (pool: ThreadPool, info: WorkerInfo): void {
  const task = info.promoteStaged();
  if (task === null) return;
  pool.staged--;
  const now = performance.now();
  pool.histogram?.recordWaitTime(now - task.created);
  task.started = now;
}

/** Puts `info`'s unclaimed staged tasks back at the head of the queue, in order. */
export function withdrawStaged (pool: ThreadPool, info: WorkerInfo): void {
  if (info.staged.length === 0) return;
  const before = info.staged.length;
  const withdrawn = info.withdrawStaged();
  pool.staged -= before;
  for (const task of withdrawn) unshiftTask(pool, task);
}

/** `idle` has nothing to do and nothing is queued: take back a task staged elsewhere. */
export function stealStaged (pool: ThreadPool, idle: WorkerInfo): boolean {
  if (pool.taskQueue.size > 0 || idle.currentUsage() !== 0) return false;
  for (const info of pool.workers.readyItems) {
    if (info !== idle && info.staged.length > 0) {
      withdrawStaged(pool, info);
      return pool.taskQueue.size > 0;
    }
  }
  return false;
}

function unshiftTask (pool: ThreadPool, task: TaskInfo): void {
  if (pool.taskQueue.unshift != null) pool.taskQueue.unshift(task);
  else pool.taskQueue.push(task);
}
