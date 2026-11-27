// close() and destroy() with piscina 5.3.2's semantics.
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

import { AbortError } from '../abort';
import { forceCloseAbortReason } from '../config/defaults';
import { Errors } from '../errors';
import type { TaskInfo } from '../queue/task_info';
import type { ThreadPool } from './thread_pool';
import type { WorkerInfo } from './worker_info';
import { withdrawStaged } from './prefetch';

/** Staged tasks have not started: they go back to the queue before it is flushed. */
function unstageAll (pool: ThreadPool): void {
  for (const info of pool.workers) withdrawStaged(pool, info);
}

export async function destroy (pool: ThreadPool): Promise<void> {
  pool.destroying = true;
  unstageAll(pool);
  while (pool.skipQueue.length > 0) {
    (pool.skipQueue.shift() as TaskInfo).done(Errors.ThreadTermination());
  }
  while (pool.taskQueue.size > 0) {
    (pool.taskQueue.shift() as TaskInfo).done(Errors.ThreadTermination());
  }
  const exits: Array<Promise<unknown[]>> = [];
  while (pool.workers.size > 0) {
    const [info] = pool.workers;
    exits.push(once(info!.worker, 'exit'));
    pool.removeWorker(info!);
  }
  await Promise.allSettled(exits);
  pool.destroying = false;
}

/** Drops tasks no worker has started; started ones stay queued for the flush. */
function abortUnstarted (pool: ThreadPool): void {
  unstageAll(pool);
  const skipped = pool.skipQueue.length;
  for (let i = 0; i < skipped; i++) {
    const taskInfo = pool.skipQueue.shift() as TaskInfo;
    if (taskInfo.workerInfo === null) taskInfo.done(new AbortError(forceCloseAbortReason));
    else pool.skipQueue.push(taskInfo);
  }
  const queued = pool.taskQueue.size;
  for (let i = 0; i < queued; i++) {
    const taskInfo = pool.taskQueue.shift() as TaskInfo;
    if (taskInfo.workerInfo === null) taskInfo.done(new AbortError(forceCloseAbortReason));
    else pool.taskQueue.push(taskInfo);
  }
}

function poolFlushed (pool: ThreadPool): Promise<void> {
  return new Promise<void>((resolve) => {
    const total = pool.workers.size;
    if (total === 0) {
      resolve();
      return;
    }
    let done = 0;
    const check = (info: WorkerInfo): void => {
      if (info.taskInfos.size === 0) done++;
      if (total === done) resolve();
    };
    pool.workers.onTaskDone(check);
    for (const info of pool.workers) {
      check(info);
      pool.workers.onTaskDone(check);
    }
  });
}

async function timeout (ms: number): Promise<never> {
  await sleep(ms, null, { ref: false });
  throw Errors.CloseTimeout();
}

export async function close (pool: ThreadPool, force: boolean): Promise<void> {
  pool.closingUp = true;
  if (force) abortUnstarted(pool);
  try {
    await Promise.race([poolFlushed(pool), timeout(pool.options.closeTimeout)]);
  } catch (error) {
    pool.publicInterface.emit('error', error);
  } finally {
    await destroy(pool);
    pool.publicInterface.emit('close');
    pool.closingUp = false;
  }
}
