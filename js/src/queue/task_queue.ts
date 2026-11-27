import type { kQueueOptions } from '../symbols';

export interface Task {
  readonly [kQueueOptions]: object | null
}

export interface TaskQueue {
  readonly size: number
  shift (): Task | null
  remove (task: Task): void
  push (task: Task): void
  unshift? (task: Task): void
}

/** What a custom `taskQueue` and `loadBalancer` see of a task. */
export interface PiscinaTask extends Task {
  taskId: number
  filename: string
  name: string
  created: number
  isAbortable: boolean
}

export function isTaskQueue (value: unknown): value is TaskQueue {
  if (typeof value !== 'object' || value === null) return false;
  const q = value as Partial<TaskQueue>;
  return 'size' in q &&
    typeof q.shift === 'function' &&
    typeof q.remove === 'function' &&
    typeof q.push === 'function';
}
