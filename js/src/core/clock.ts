// The pool clock: milliseconds on one epoch shared by every thread of the process.
import { performance } from 'node:perf_hooks';

export function nowMs (): number {
  return performance.timeOrigin + performance.now();
}
