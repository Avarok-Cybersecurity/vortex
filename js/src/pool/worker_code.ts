// The worker's code, compiled once per process for every worker (worker/entry.ts). A thread
// that compiles dist/worker/body.js itself spends about 2 ms of its start on it; beginning
// from a cache it spends about a third of that. The main thread makes the first cache, about
// 1 ms, when the first pool is constructed and its threads are still coming up. The first
// thread with nothing to do then offers its own (worker/code_offer.ts), which also holds
// the functions compiled on first call, and workers started later begin from that one.
// One store per copy of this package in a process: a cache belongs to the source it was
// made from, and both go to a worker together, in shared memory, so giving them copies
// nothing.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CODE_HAVE, CODE_WANTED, type WorkerCode } from '../protocol';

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
  /** One shared word, given to every worker: CODE_WANTED, CODE_CLAIMED or CODE_HAVE. */
  readonly wanted = new Int32Array(new SharedArrayBuffer(4));
  #code: WorkerCode | null = null;

  constructor (readonly from: CodeSource) {
    Atomics.store(this.wanted, 0, CODE_WANTED);
  }

  /** Read and compiled on first use. */
  get (): WorkerCode {
    if (this.#code === null) {
      const source = this.from.read();
      this.#code = { source: shared(Buffer.from(source, 'utf8')), cache: shared(this.from.compile(source)), ran: false };
    }
    return this.#code;
  }

  /** A thread's cache, made after it ran the code. The first one is kept. */
  offer (cache: Uint8Array): void {
    const code = this.get();
    if (code.ran) return;
    this.#code = { source: code.source, cache: shared(cache), ran: true };
    Atomics.store(this.wanted, 0, CODE_HAVE);
  }

  /** A worker exited. It may be the one that had claimed the work: let another claim it. */
  workerExited (): void {
    if (this.#code === null || !this.#code.ran) Atomics.store(this.wanted, 0, CODE_WANTED);
  }
}

const BODY = join(__dirname, '..', 'worker', 'body.js');

export const workerCode = new WorkerCodeStore({
  read: () => readFileSync(BODY, 'utf8'),
  // `node:vm` loads here, with the first pool, not with the package.
  compile: (source) => new (require('node:vm') as typeof import('node:vm')).Script(source, { filename: BODY }).createCachedData()
});
