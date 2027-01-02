// The main thread's side of the shared region: slots, worker records, task names and
// the completion loop. While tasks are in flight the core marks the main thread waiting;
// the worker whose completion finds that mark clears it and posts MSG_WAKE, and the
// main thread then delivers every completed task in one batch.
import type { FilledOptions } from '../config/options';
import { MAX_IN_FLIGHT, RECORDS_PER_THREAD, SLOT_BYTES, SPIN_CAP_US, STACK_BYTES } from '../config/tuning';
import { Arena } from '../wasm/codec';
import { type CoreApi, NO_SLOT, u32, histWorker } from '../core/api';
import type { RegionHandle } from '../core/attach';
import { coreLimits, createRegion, type Region } from '../core/backend';

/** Receives the completion of a ticket it was handed (see `Transport.assign`): `read`
 * takes the result while the slot is still held (null drops it), and `deliver` hands
 * it on after the drain released every drained slot in one call. */
export interface TicketOwner {
  read (ticket: number): Completed | null
  deliver (ticket: number, completed: Completed): void
}

export interface Completed { error: unknown, result: unknown }

/** `vortex_recover`'s code for a completed task whose result is not delivered yet. */
const STATE_DONE = 3;

export class Transport {
  readonly region: Region;
  readonly arena: Arena;
  readonly records: number;
  readonly #freeRecords: number[];
  /** One shared word: the records in use, which is the workers started and not yet exited.
   * Workers read it to decide whether a spin has a CPU to itself (worker/spin_gate.ts). */
  readonly live = new Int32Array(new SharedArrayBuffer(4));
  readonly #names = new Map<string, number>();
  #lastName: { filename: string, name: string, id: number } | null = null;
  readonly #owners = new Map<number, TicketOwner>();
  /** The withdrawn ticket a worker record has not passed yet; it keeps its slot. */
  readonly #withdrawn = new Map<number, number>();
  readonly #i32: Int32Array;
  readonly #outIndex: number;
  #armed = false;
  /** The last `reserve` found no slot: a task may wait for one to be released. */
  starved = false;
  /** A MSG_WAKE was read off a port while results were being taken (worker_info). */
  #wakeSeen = false;

  /** The records a pool with these options needs; throws if a region cannot hold them. */
  static recordsFor (options: FilledOptions): number {
    const threads = Math.ceil(options.maxThreads);
    if (threads * RECORDS_PER_THREAD > coreLimits.maxWorkers) {
      throw new RangeError(`vortex: maxThreads must not exceed ${Math.floor(coreLimits.maxWorkers / RECORDS_PER_THREAD)}`);
    }
    return threads * RECORDS_PER_THREAD;
  }

  constructor (options: FilledOptions) {
    this.records = Transport.recordsFor(options);
    const slots = Math.min(this.records * options.concurrentTasksPerWorker, MAX_IN_FLIGHT, coreLimits.maxSlots);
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
    Atomics.add(this.live, 0, 1);
    if (withHistogram) this.v.vortex_hist_reset(this.base, histWorker(record));
    return record;
  }

  /** After the record's worker exited: frees the slots it still held, then the record. */
  releaseRecord (record: number): void {
    this.#withdrawn.delete(record);
    const n = u32(this.v.vortex_recover(this.base, record));
    const out = u32(this.v.vortex_out(this.base)) >>> 2;
    const lost: number[] = [];
    for (let i = 0; i < n; i++) {
      // Done-but-undelivered slots are still in the completion set; drain frees them.
      const state = u32(this.#i32[out + 2 * i + 1]!);
      if (state !== STATE_DONE) lost.push(u32(this.#i32[out + 2 * i]!));
    }
    for (const ticket of lost) this.release(ticket);
    Atomics.sub(this.live, 0, 1);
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
    this.starved = ticket === NO_SLOT;
    if (!this.starved) return ticket;
    let released = false;
    for (const record of [...this.#withdrawn.keys()]) released = this.canStage(record) || released;
    return released ? this.reserve() : null;
  }

  /** Whether a slot may be staged for this record: not while a ticket taken back from it is
   * still in its inbox, where it holds a slot until the worker looks. */
  canStage (record: number): boolean {
    const ticket = this.#withdrawn.get(record);
    if (ticket === undefined) return true;
    if (u32(this.v.vortex_reclaim(this.base, ticket, record)) === 0) return false;
    this.#withdrawn.delete(record);
    return true;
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

  /** Takes a staged slot back. True: withdrawn; false: the worker started it. */
  unstage (ticket: number, record: number): boolean {
    if (u32(this.v.vortex_unstage(this.base, ticket, record)) === 0) return false;
    this.#owners.delete(ticket);
    this.#withdrawn.set(record, ticket);
    return true;
  }

  release (ticket: number): void {
    this.#owners.delete(ticket);
    this.v.vortex_release(this.base, ticket);
  }

  /** Ensures one wake-up is pending while tickets are out: the core marks the main
   * thread waiting, and the completion that finds the mark posts MSG_WAKE (`wake`).
   * Completions already pending are delivered from a microtask, never re-entrantly.
   * Every core notify of the main thread comes with a MSG_WAKE, so the main thread
   * does not also wait on DONE_SEQ (one wake path instead of two; see 08-node-shim
   * 8.8 for the measurement). */
  #arm (): void {
    if (this.#armed || this.#owners.size === 0) return;
    this.#armed = true;
    if (this.v.vortex_arm(this.base) < 0) queueMicrotask(this.#wakeTask);
  }

  readonly #wakeTask = (): void => { this.wake(); };

  /** The main thread's mark was cleared (MSG_WAKE, or a worker exited and may have
   * taken its MSG_WAKE with it): deliver, then mark again. */
  wake (): void {
    this.#armed = false;
    this.drain();
  }

  /** A MSG_WAKE taken off a port during a drain; that drain wakes again when it ends. */
  wakeSeen (): void {
    this.#wakeSeen = true;
  }

  /** Delivers every completed task, then re-arms: reads every result, releases every
   * drained slot in one call, then delivers (so freed slots are reusable meanwhile). */
  drain (): void {
    const n = u32(this.v.vortex_drain(this.base));
    if (n === 0) return this.#rearm();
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
    this.#rearm();
  }

  #rearm (): void {
    if (this.#wakeSeen) {
      this.#wakeSeen = false;
      this.#armed = true;
      queueMicrotask(this.#wakeTask);
      return;
    }
    this.#arm();
  }
}
