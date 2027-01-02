// A worker thread offers the main thread its code cache as it is after running the code: it
// also holds the functions compiled on first call, which the main thread's own cache
// (pool/worker_code.ts) cannot. One thread does it: the first in the process to have nothing
// to do claims the work through one shared word, so a thread that is running tasks never
// pays for it (about half a millisecond, once per process).
import { CODE_CLAIMED, CODE_WANTED } from '../protocol';

export class CodeOffer {
  #make: (() => Uint8Array) | null;

  constructor (readonly wanted: Int32Array, make: () => Uint8Array, readonly post: (cache: Uint8Array) => void) {
    this.#make = make;
  }

  /** Call when the thread has nothing to do. A thread tries once. */
  atIdle (): void {
    const make = this.#make;
    if (make === null) return;
    this.#make = null;
    if (Atomics.compareExchange(this.wanted, 0, CODE_WANTED, CODE_CLAIMED) !== CODE_WANTED) return;
    this.post(make());
  }
}
