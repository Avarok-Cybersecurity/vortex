// What the file a worker thread starts from (worker/entry.ts) hands to the worker's code,
// which it runs as one script (scripts/bundle-worker.mjs): `__boot` is that script's
// parameter, in scope for every module in it and read here only.
import type { StartupMessage } from '../protocol';

export interface Boot {
  /** The startup message, when it was on the port as the thread started. */
  startup: StartupMessage | undefined
  /** `import()` as a module loaded from a file has it. */
  importESM: (specifier: string) => Promise<unknown>
  /** Where this thread's code came from: compiled here from `source`, or a code cache made
   * by the `main` thread or by a `thread` that had run the code. */
  from: 'source' | 'main' | 'thread'
  /** This thread's code cache as it is by now. */
  cache: () => Uint8Array
}

declare const __boot: Boot;

export const boot: Boot = __boot;
