// Typed-array views over one region, built from its Meta (spec §2). All shared words
// are accessed with Atomics; JS Atomics are sequentially consistent, which is at least
// as strong as every ordering the Rust core uses (its SeqCst fences included).
import { META_WORDS, planFromMeta, type Plan } from '../layout';

/** State bits of a slot word `[generation:16][worker:12][state:4]` (spec §4). */
export const FREE = 0;
export const RUNNING = 2;
export const DONE = 3;
export const CANCELLED = 4;
export const STAGED = 5;

export const word = (generation: number, worker: number, state: number): number =>
  ((generation << 16) | ((worker & 0xFFF) << 4) | state) >>> 0;
export const genOf = (w: number): number => w >>> 16;
export const workerOf = (w: number): number => (w >>> 4) & 0xFFF;
export const stateOf = (w: number): number => w & 0xF;

/** Fail fast: a broken core invariant is fatal (the Rust core traps). */
export function invariant (ok: boolean, message: string): void {
  if (!ok) throw new Error(`vortex core: ${message}`);
}

export class Views {
  readonly plan: Plan;
  readonly w32: Uint32Array;
  /** The same words as `w32`, for Atomics.wait / Atomics.notify. */
  readonly i32: Int32Array;
  readonly w64: BigUint64Array;
  readonly out: Uint32Array;

  constructor (readonly memory: WebAssembly.Memory, readonly base: number, readonly nowUs: () => number) {
    const buffer = memory.buffer;
    this.plan = planFromMeta(new Uint32Array(buffer, base, META_WORDS));
    const p = this.plan;
    this.w32 = new Uint32Array(buffer, base + p.w32Off, p.w32Len);
    this.i32 = new Int32Array(buffer, base + p.w32Off, p.w32Len);
    this.w64 = new BigUint64Array(buffer, base + p.w64Off, p.w64Len);
    this.out = new Uint32Array(buffer, base + p.outOff, 2 * p.config.slots);
  }

  /** Byte address of w32 word `index` in the memory (for the shim's own waits). */
  addr (index: number): number {
    return this.base + this.plan.w32Off + index * 4;
  }
}
