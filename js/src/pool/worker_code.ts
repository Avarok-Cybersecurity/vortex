// The worker's code as the main thread compiled it, once per process, for every worker
// (worker/entry.ts). A thread that compiles dist/worker/body.js itself spends about 2 ms of
// its start on it; beginning from this cache it spends about a third of that. The main
// thread pays about 1 ms, once, while the first threads are still coming up. One per copy
// of this package in a process: the cache belongs to the source it was made from, and both
// go to a worker together, in shared memory, so that giving them copies nothing.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { WorkerCode } from '../protocol';

export interface CodeSource {
  read: () => string
  /** The engine's code cache for `source` as a script. */
  compile: (source: string) => Uint8Array
}

function shared (bytes: Uint8Array): Uint8Array {
  const view = new Uint8Array(new SharedArrayBuffer(bytes.length));
  view.set(bytes);
  return view;
}

export class WorkerCodeStore {
  #code: WorkerCode | null = null;

  constructor (readonly from: CodeSource) {}

  /** Read and compiled on first use. */
  get (): WorkerCode {
    if (this.#code === null) {
      const source = this.from.read();
      this.#code = { source: shared(Buffer.from(source, 'utf8')), cache: shared(this.from.compile(source)) };
    }
    return this.#code;
  }
}

const BODY = join(__dirname, '..', 'worker', 'body.js');

export const workerCode = new WorkerCodeStore({
  read: () => readFileSync(BODY, 'utf8'),
  // `node:vm` loads here, with the first pool, not with the package.
  compile: (source) => new (require('node:vm') as typeof import('node:vm')).Script(source, { filename: BODY }).createCachedData()
});
