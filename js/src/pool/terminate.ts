// Stopping a worker thread. Node can lose a `worker.terminate()`: with source maps
// enabled, a termination that lands while V8 compiles code from a string (`eval`,
// `new Function`) is consumed in Node's code-generation hook and the thread runs on, so
// a task stuck in `while (true)` never exits (docs/design/08-node-shim.md 8.8). A
// second `terminate()` stops such a thread, so the request repeats until 'exit'.
import type { Worker } from 'node:worker_threads';

/** A worker whose thread has exited reports threadId -1. */
const EXITED = -1;

export function terminateUntilExit (worker: Worker, everyMs: number): void {
  if (worker.threadId === EXITED) return;
  void worker.terminate();
  const again = setInterval(() => { void worker.terminate(); }, everyMs);
  // Only the request repeats; whatever keeps the process alive for the exit still does.
  again.unref();
  worker.once('exit', () => clearInterval(again));
}
