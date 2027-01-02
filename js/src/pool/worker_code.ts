// The worker code as one thread of this process compiled it, kept for the workers started
// later (worker/entry.ts, worker/code_offer.ts). One per copy of this package in a process:
// the cache belongs to the source next to it, and both go to a worker together.
import { CODE_HAVE, CODE_WANTED, type WorkerCode } from '../protocol';

function shared (bytes: Uint8Array): Uint8Array {
  const view = new Uint8Array(new SharedArrayBuffer(bytes.length));
  view.set(bytes);
  return view;
}

export class WorkerCodeStore {
  /** One shared word, given to every worker: CODE_WANTED, CODE_CLAIMED or CODE_HAVE. */
  readonly wanted = new Int32Array(new SharedArrayBuffer(4));
  #code: WorkerCode | null = null;

  constructor () {
    Atomics.store(this.wanted, 0, CODE_WANTED);
  }

  get code (): WorkerCode | null { return this.#code; }

  /** The first offer is kept, in shared memory, so giving it to a worker copies nothing. */
  offer (source: string, cache: Uint8Array): void {
    if (this.#code !== null) return;
    this.#code = { source: shared(Buffer.from(source, 'utf8')), cache: shared(cache) };
    Atomics.store(this.wanted, 0, CODE_HAVE);
  }

  /** A worker exited. It may be the one that had claimed the work: let another claim it. */
  workerExited (): void {
    if (this.#code === null) Atomics.store(this.wanted, 0, CODE_WANTED);
  }
}

export const workerCode = new WorkerCodeStore();
