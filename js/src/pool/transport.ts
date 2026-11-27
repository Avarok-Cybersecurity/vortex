// The main thread's side of the shared region: slots, worker records, task names and
// the completion loop. One `Atomics.waitAsync` is outstanding while tasks are in
// flight; when it resolves, every completed task is delivered in one batch.
import type { FilledOptions } from '../config/options';
import { MAX_IN_FLIGHT, RECORDS_PER_THREAD, SLOT_BYTES, SPIN_CAP_US, STACK_BYTES } from '../config/tuning';
import { Arena } from '../wasm/codec';
import { type CoreApi, NO_SLOT, u32, histWorker } from '../core/api';
import { coreLimits, createRegion, type Region, type RegionHandle } from '../core/backend';

/** Receives the completion of a ticket it was handed (see `Transport.assign`): `read`
 * takes the result while the slot is still held (null drops it), and `deliver` hands
 * it on after the drain released every drained slot in one call. */
export interface TicketOwner {
  read (ticket: number): Completed | null
  deliver (ticket: number, completed: Completed): void
}

export interface Completed { error: unknown, result: unknown }

const STATE_RUNNING = 2;
const STATE_STAGED = 5;

export class Transport {
  readonly region: Region;
  readonly arena: Arena;
  readonly records: number;
  readonly #freeRecords: number[];
  readonly #names = new Map<string, number>();
  #lastName: { filename: string, name: string, id: number } | null = null;
  readonly #owners = new Map<number, TicketOwner>();
  readonly #i32: Int32Array;
  readonly #seqIndex: number;
  readonly #outIndex: number;
  #armed = false;

  constructor (options: FilledOptions) {
    const { maxWorkers, maxSlots } = coreLimits;
    const threads = Math.ceil(options.maxThreads);
    if (threads * RECORDS_PER_THREAD > maxWorkers) {
      throw new RangeError(`vortex: maxThreads must not exceed ${Math.floor(maxWorkers / RECORDS_PER_THREAD)}`);
    }
    this.records = threads * RECORDS_PER_THREAD;
    const slots = Math.min(this.records * options.concurrentTasksPerWorker, MAX_IN_FLIGHT, maxSlots);
    this.region = createRegion(options.core, {
      slots,
      workers: this.records,
      workerHistograms: options.workerHistogram,
      spinCapUs: options.spin ? SPIN_CAP_US : 0,
      slotBytes: SLOT_BYTES,
      stackBytes: STACK_BYTES
    });
    const { api: v, base, memory } = this.region;
    this.arena = new Arena(memory, u32(v.vortex_arena(base)), SLOT_BYTES);
    this.#i32 = new Int32Array(memory.buffer);
    this.#seqIndex = u32(v.vortex_seq_addr(base)) >>> 2;
    this.#outIndex = u32(v.vortex_out(base)) >>> 2;
    this.#freeRecords = Array.from({ length: this.records }, (_, i) => this.records - 1 - i);
  }

  get v (): CoreApi { return this.region.api; }
  get base (): number { return this.region.base; }

  /** What a worker needs to attach to the region. */
  get handle (): RegionHandle {
    const { core, memory, base, module, stackTops } = this.region;
    return { core, memory, base, module, stackTops };
  }

  /** A free worker record, or null while every record belongs to a live or exiting worker. */
  takeRecord (withHistogram: boolean): number | null {
    const record = this.#freeRecords.pop();
    if (record === undefined) return null;
    if (withHistogram) this.v.vortex_hist_reset(this.base, histWorker(record));
    return record;
  }

  /** After the record's worker exited: frees the slots it still held, then the record. */
  releaseRecord (record: number): void {
    const n = u32(this.v.vortex_recover(this.base, record));
    const out = u32(this.v.vortex_out(this.base)) >>> 2;
    const lost: number[] = [];
    for (let i = 0; i < n; i++) {
      // Done-but-undelivered slots are still in the completion set; drain frees them.
      const state = u32(this.#i32[out + 2 * i + 1]!);
      if (state === STATE_RUNNING || state === STATE_STAGED) lost.push(u32(this.#i32[out + 2 * i]!));
    }
    for (const ticket of lost) this.release(ticket);
    this.#freeRecords.push(record);
  }

  /** Numeric id of a (filename, name) pair, stable for the pool's life. */
  nameId (filename: string, name: string): number {
    const last = this.#lastName;
    if (last !== null && last.filename === filename && last.name === name) return last.id;
    const key = `${filename}\0${name}`;
    let id = this.#names.get(key);
    if (id === undefined) {
      id = this.#names.size + 1;
      this.#names.set(key, id);
    }
    this.#lastName = { filename, name, id };
    return id;
  }

  reserve (): number | null {
    const ticket = u32(this.v.vortex_reserve(this.base));
    return ticket === NO_SLOT ? null : ticket;
  }

  /** Hands a written slot to a worker record; `owner` receives its completion. */
  assign (ticket: number, record: number, owner: TicketOwner): void {
    this.#owners.set(ticket, owner);
    this.v.vortex_assign(this.base, ticket, record, 0);
    this.#arm();
  }

  /** Queues a written slot behind a busy worker record's current task (prefetch). */
  stage (ticket: number, record: number, owner: TicketOwner): void {
    this.#owners.set(ticket, owner);
    this.v.vortex_stage(this.base, ticket, record, 0);
    this.#arm();
  }

  /** Takes a staged slot back. True: withdrawn and released; false: the worker started it. */
  unstage (ticket: number, record: number): boolean {
    if (u32(this.v.vortex_unstage(this.base, ticket, record)) === 0) return false;
    this.#owners.delete(ticket);
    return true;
  }

  release (ticket: number): void {
    this.#owners.delete(ticket);
    this.v.vortex_release(this.base, ticket);
  }

  /** Ensures one wake-up is pending while tickets are out. Completions found here are
   * delivered from a microtask, never re-entrantly inside the caller. */
  #arm (): void {
    if (this.#armed || this.#owners.size === 0) return;
    this.#armed = true;
    const expected = this.v.vortex_arm(this.base);
    const r = expected < 0 ? null : Atomics.waitAsync(this.#i32, this.#seqIndex, expected | 0);
    const wake = (): void => {
      this.#armed = false;
      this.drain();
    };
    if (r !== null && r.async) void r.value.then(wake);
    else queueMicrotask(wake);
  }

  /** Delivers every completed task, then re-arms: reads every result, releases every
   * drained slot in one call, then delivers (so freed slots are reusable meanwhile). */
  drain (): void {
    const n = u32(this.v.vortex_drain(this.base));
    if (n === 0) return this.#arm();
    const tickets = new Array<number>(n);
    const owners = new Array<TicketOwner | undefined>(n);
    const done = new Array<Completed | null>(n);
    for (let i = 0; i < n; i++) {
      const ticket = u32(this.#i32[this.#outIndex + i]!);
      const owner = this.#owners.get(ticket);
      this.#owners.delete(ticket);
      tickets[i] = ticket;
      owners[i] = owner;
      done[i] = owner === undefined ? null : owner.read(ticket);
    }
    this.v.vortex_release_drained(this.base, n);
    for (let i = 0; i < n; i++) {
      const completed = done[i];
      if (completed != null) owners[i]!.deliver(tickets[i]!, completed);
    }
    this.#arm();
  }
}
