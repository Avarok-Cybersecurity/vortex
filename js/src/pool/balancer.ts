import type { PiscinaTask } from '../queue/task_queue';
import type { PiscinaWorker } from './worker_info';

/** Chooses the worker for a task, or null to leave it queued. */
export type PiscinaLoadBalancer = (task: PiscinaTask, workers: PiscinaWorker[]) => PiscinaWorker | null;

export interface LeastBusyBalancerOptions { maximumUsage: number }

/** piscina's default: an idle worker first, else the least busy one under the limit;
 * abortable tasks only ever go to an idle worker. */
export function LeastBusyBalancer (opts: LeastBusyBalancerOptions): PiscinaLoadBalancer {
  const { maximumUsage } = opts;
  return (task, workers) => {
    let candidate: PiscinaWorker | null = null;
    let checkpoint = maximumUsage;
    for (const worker of workers) {
      if (worker.currentUsage === 0) {
        candidate = worker;
        break;
      }
      if (worker.isRunningAbortableTask) continue;
      if (!task.isAbortable && worker.currentUsage < checkpoint) {
        candidate = worker;
        checkpoint = worker.currentUsage;
      }
    }
    return candidate;
  };
}
