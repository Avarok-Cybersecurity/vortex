// A worker's task loop. Tasks arrive through its shared-memory inbox; results go back
// through the slot arena (lane 1) or the port (lane 3), then the core marks them done.
import { performance } from 'node:perf_hooks';
import type { Transferable } from 'node:worker_threads';

import type { StartupMessage } from '../protocol';
import { MSG_RESULT, MSG_WAKE, type ResultMessage, type ToWorker } from '../protocol';
import { Errors } from '../errors';
import { isMovable } from '../common';
import { kTransferable, kValue } from '../symbols';
import { Arena, LANE_ARENA } from '../wasm/codec';
import { EMPTY, FINISH_MAIN_WOKEN, INELIGIBLE, u32, type VortexExports } from '../wasm/exports';
import { instantiate } from '../wasm/module';
import { getHandler } from './handler';
import { WorkerPort } from './port';

type TransferItem = Transferable;

async function drainStdio (): Promise<void> {
  // Let console output reach the parent before this thread may block (piscina).
  if (process.stdout.writableLength > 0) await new Promise((resolve) => process.stdout.write('', resolve));
  if (process.stderr.writableLength > 0) await new Promise((resolve) => process.stderr.write('', resolve));
}

export class WorkerRuntime {
  readonly #v: VortexExports;
  readonly #base: number;
  readonly #record: number;
  readonly #arena: Arena;
  readonly #port: WorkerPort;
  readonly #i32: Int32Array;
  readonly #parkIndex: number;
  #inFlight = 0;
  #pumping = false;
  #armed = false;

  /** `blocking`: idle waits block the thread (`atomics: 'sync'`). */
  constructor (msg: StartupMessage, readonly blocking: boolean) {
    const { module, memory, base, epochMs } = msg.region;
    this.#v = instantiate(module, memory, epochMs);
    this.#v.__stack_pointer.value = msg.stackTop;
    this.#base = base;
    this.#record = msg.record;
    this.#arena = new Arena(memory, msg.arena, msg.slotBytes);
    this.#port = new WorkerPort(msg.port);
    this.#i32 = new Int32Array(memory.buffer);
    this.#parkIndex = u32(this.#v.vortex_park_word(base, msg.record)) >>> 2;
    msg.port.on('message', (m: ToWorker) => { if (this.#port.absorb(m)) this.pump(); });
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
        if (this.blocking) {
          this.#v.vortex_idle_wait_assigned(this.#base, this.#record);
          continue;
        }
        if (this.#armWait()) return;
      }
    } finally {
      this.#pumping = false;
    }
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
    const start = performance.now();
    let result: unknown = null;
    let error: unknown = null;
    let transfer: TransferItem[] = [];
    try {
      const handler = await getHandler(filename, name);
      if (handler === null) throw Errors.NoHandler(filename);
      result = await handler(task);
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
      this.#respond(ticket, result, error, transfer, (performance.now() - start) * 1000);
      this.pump();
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
    const finished = u32(this.#v.vortex_finish_assigned(this.#base, this.#record, ticket, runUs));
    if (finished === FINISH_MAIN_WOKEN) this.#port.port.postMessage({ k: MSG_WAKE });
  }
}
