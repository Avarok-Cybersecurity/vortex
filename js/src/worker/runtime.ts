// A worker's task loop. Tasks arrive through its shared-memory inbox; results go back
// through the slot arena (lane 1) or the port (lane 3), then the core marks them done.
import type { Transferable } from 'node:worker_threads';

import type { StartupMessage } from '../protocol';
import { MSG_CODE, MSG_RESULT, MSG_WAKE, type ResultMessage, type ToWorker } from '../protocol';
import { Errors } from '../errors';
import { isMovable } from '../common';
import { kTransferable, kValue } from '../symbols';
import { Arena, LANE_ARENA } from '../wasm/codec';
import { type CoreApi, EMPTY, FINISH_MAIN_WOKEN, INELIGIBLE, halves, u32 } from '../core/api';
import { attachRegion } from '../core/attach';
import { META_WORDS, planFromMeta } from '../core/layout';
import { boot } from './boot';
import { CodeOffer } from './code_offer';
import { getHandler } from './handler';
import { WorkerPort } from './port';
import { SpinRate } from './spin_rate';
import { SpinShare } from './spin_share';

type TransferItem = Transferable;

async function drainStdio (): Promise<void> {
  // Let console output reach the parent before this thread may block (piscina).
  if (process.stdout.writableLength > 0) await new Promise((resolve) => process.stdout.write('', resolve));
  if (process.stderr.writableLength > 0) await new Promise((resolve) => process.stderr.write('', resolve));
}

/** The clock the spin is timed with. `process.hrtime` is part of every thread from its
 * start; `performance` would load a dozen modules the first time it is read. */
function monotonicMs (): number {
  const [seconds, nanoseconds] = process.hrtime();
  return seconds * 1e3 + nanoseconds / 1e6;
}

export class WorkerRuntime {
  readonly #v: CoreApi;
  readonly #base: number;
  readonly #record: number;
  readonly #arena: Arena;
  readonly #port: WorkerPort;
  readonly #i32: Int32Array;
  readonly #parkIndex: number;
  #inFlight = 0;
  #pumping = false;
  #armed = false;
  /** Until this thread first has nothing to do: its code cache, for later workers. */
  #offer: CodeOffer | null;
  /** Times this thread's idle spin (blocking mode with the spin on; null otherwise). */
  readonly #spin: SpinRate | null;
  /** How much of the spin this worker's tasks leave it (with #spin). */
  readonly #share: SpinShare | null;
  /** Non-blocking mode: the next task waits for a turn of the event loop (see #next). */
  #turnPending = false;
  /** Whether this worker's run times are recorded (`workerHistogram`); the clock is read,
   * and the modules behind `performance` are loaded, only then. */
  readonly #timed: boolean;

  /** `blocking`: idle waits block the thread (`atomics: 'sync'`). */
  constructor (msg: StartupMessage, readonly blocking: boolean) {
    const { memory, base } = msg.region;
    this.#v = attachRegion(msg.region, msg.record);
    this.#base = base;
    this.#record = msg.record;
    this.#arena = new Arena(memory, msg.arena, msg.slotBytes);
    this.#port = new WorkerPort(msg.port);
    this.#offer = new CodeOffer(msg.codeWanted, boot.cache, (cache) => msg.port.postMessage({ k: MSG_CODE, cache }));
    this.#i32 = new Int32Array(memory.buffer);
    const { config } = planFromMeta(new Uint32Array(memory.buffer, base, META_WORDS));
    this.#timed = config.workerHistograms;
    this.#parkIndex = u32(this.#v.vortex_park_word(base, msg.record)) >>> 2;
    this.#spin = blocking && config.spinCapUs > 0
      ? new SpinRate((iterations) => this.#v.vortex_spin_probe(base, msg.record, iterations), monotonicMs)
      : null;
    this.#share = this.#spin === null ? null : new SpinShare(config.spinCapUs, monotonicMs);
    // Experiment: spin over the inbox for 2 ms before the first task, as 0.2.1's calibration did.
    if (this.#spin !== null) {
      const end = monotonicMs() + 2;
      while (monotonicMs() < end) this.#v.vortex_spin_probe(base, msg.record, 20000);
    }
    msg.port.on('message', (m: ToWorker) => { if (this.#port.absorb(m)) this.pump(); });
  }

  /** After a task: blocking mode goes on at once (piscina's atomics loop does too). Without
   * blocking, piscina starts each task from a port message, so timers that came due during
   * the task usually run first. Here the next task starts from an immediate queued by an immediate:
   * one queued during the check phase runs on the next iteration, after its timers phase. */
  #next (): void {
    if (this.blocking) {
      this.pump();
    } else if (!this.#turnPending) {
      this.#turnPending = true;
      setImmediate(() => setImmediate(() => { this.#turnPending = false; this.pump(); }));
    }
  }

  /** Starts every task in the inbox, then waits for more if nothing is in flight. */
  pump (): void {
    if (this.#pumping) return;
    this.#pumping = true;
    try {
      for (;;) {
        for (;;) {
          // A staged task waits until nothing is in flight (piscina starts it then).
          const t = u32(this.#v.vortex_next(this.#base, this.#record, this.#inFlight > 0 ? 1 : 0));
          if (t === EMPTY || t === INELIGIBLE) break;
          this.#start(t);
        }
        if (this.#inFlight > 0) return;
        if (this.#offer !== null) {
          this.#offer.atIdle();
          this.#offer = null;
        }
        if (this.blocking) {
          if (this.#spin !== null && this.#spin.beforeWait()) continue;
          this.#v.vortex_idle_wait_assigned(this.#base, this.#record, this.#spinsPerUs());
          continue;
        }
        if (this.#armWait()) return;
      }
    } finally {
      this.#pumping = false;
    }
  }

  /** The rate for the next idle wait, scaled by what this worker's tasks leave of the
   * spin; 0 (no spin, sleep at once) while the spin is off or its tasks are that long. */
  #spinsPerUs (): number {
    return this.#spin === null ? 0 : Math.round(this.#spin.perUs * this.#share!.share);
  }

  /** Arms one `Atomics.waitAsync` on this worker's futex word; false if work is present. */
  #armWait (): boolean {
    if (this.#armed) return true;
    const expected = this.#v.vortex_prepare_wait(this.#base, this.#record);
    if (expected < 0) return false;
    const r = Atomics.waitAsync(this.#i32, this.#parkIndex, expected | 0);
    if (!r.async) {
      this.#v.vortex_withdraw(this.#base, this.#record);
      return false;
    }
    this.#armed = true;
    void r.value.then(() => {
      this.#armed = false;
      this.#v.vortex_withdraw(this.#base, this.#record);
      this.pump();
    });
    return true;
  }

  #start (ticket: number): void {
    this.#inFlight++;
    const { filename, name } = this.#port.name(this.#arena.nameId(ticket));
    const task = this.#arena.lane(ticket) === LANE_ARENA ? this.#arena.read(ticket) : this.#port.task(ticket);
    void this.#run(ticket, filename, name, task);
  }

  async #run (ticket: number, filename: string, name: string, task: unknown): Promise<void> {
    const start = this.#timed ? performance.now() : 0;
    let result: unknown = null;
    let error: unknown = null;
    let transfer: TransferItem[] = [];
    try {
      const handler = await getHandler(filename, name);
      if (handler === null) throw Errors.NoHandler(filename);
      const timedFrom = this.#share === null ? -1 : this.#share.begin();
      result = await handler(task);
      if (timedFrom >= 0) this.#share!.end(timedFrom);
      if (isMovable(result)) {
        transfer = transfer.concat(result[kTransferable] as TransferItem);
        result = result[kValue];
      }
      if (this.blocking) await drainStdio();
    } catch (err) {
      result = null;
      error = err;
    }
    this.#inFlight--;
    try {
      this.#respond(ticket, result, error, transfer, this.#timed ? (performance.now() - start) * 1000 : 0);
      this.#next();
    } catch (err) {
      queueMicrotask(() => { throw err; });
    }
  }

  #respond (ticket: number, result: unknown, error: unknown, transfer: TransferItem[], runUs: number): void {
    if (error !== null || transfer.length > 0 || !this.#arena.write(ticket, result, 0)) {
      const message: ResultMessage = { k: MSG_RESULT, ticket, result, error };
      this.#port.port.postMessage(message, transfer);
      this.#arena.writePortLane(ticket, 0);
    }
    const [lo, hi] = halves(runUs);
    const finished = u32(this.#v.vortex_finish_assigned(this.#base, this.#record, ticket, lo, hi));
    if (finished === FINISH_MAIN_WOKEN) this.#port.port.postMessage({ k: MSG_WAKE });
  }
}
