// A worker thread that compiled its code from source offers the compiled form to the main
// thread, for the workers started after it (worker/entry.ts). One thread does it: the first
// in the process to have nothing to do claims the work through one shared word, so a thread
// that is running tasks never pays for it (about half a millisecond, once per process).
import { CODE_CLAIMED, CODE_WANTED } from '../protocol';

interface Code { source: string, cache: Uint8Array }

export class CodeOffer {
  #make: (() => Code) | null;

  constructor (readonly wanted: Int32Array, make: () => Code, readonly post: (code: Code) => void) {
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
