// The JS core: CoreApi over one region, operation for operation the Rust core's push
// mode (crates/vortex-core/src/pool.rs, pool_push.rs, pool_idle.rs, slot_stage.rs).
// `base` arguments are accepted for interface parity; a JsCore serves one region.
import type { CoreApi } from '../api';
import { EMPTY, INELIGIBLE, NO_SLOT } from '../api';
import { DONE_SEQ } from '../layout';
import * as hist from './hist';
import {
  allocate, armMain, clearParked, drainDone, inboxHasWork, inboxHolds, inboxPeek, inboxPop, inboxPush,
  inboxReset, markDone, notifyMain, park, parkTimed, prepare, releaseSlot, ringEmpty, wake, wakeOne
} from './parts';
import { CANCELLED, DONE, RUNNING, STAGED, Views, genOf, invariant, stateOf, word, workerOf } from './views';

/** The idle spin: checks the worker's inbox up to `iterations` times and returns how many
 * checks found nothing before one found work (`iterations` if none did). The spin and the
 * probe that times it run this one loop, so the engine optimises them together and the
 * rate the probe measures is the spin's. */
function spinUntilWork (v: Views, worker: number, iterations: number): number {
  for (let i = 0; i < iterations; i++) {
    if (inboxHasWork(v, worker)) return i;
  }
  return iterations;
}

const joinHalves = (lo: number, hi: number): number => (hi >>> 0) * 0x100000000 + (lo >>> 0);

export class JsCore implements CoreApi {
  constructor (readonly v: Views) {}

  // ---- main thread ----

  vortex_arena (): number { return this.v.base + this.v.plan.arenaOff; }
  vortex_out (): number { return this.v.base + this.v.plan.outOff; }
  vortex_seq_addr (): number { return this.v.addr(DONE_SEQ); }

  vortex_reserve (): number {
    return allocate(this.v) ?? NO_SLOT;
  }

  vortex_assign (_base: number, ticket: number, worker: number, flags: number): void {
    this.#place(ticket, worker, flags, RUNNING);
  }

  vortex_stage (_base: number, ticket: number, worker: number, flags: number): void {
    this.#place(ticket, worker, flags, STAGED);
  }

  /** Flags before state, then the inbox, then the wake (pool_push.rs assign/stage). */
  #place (ticket: number, worker: number, flags: number, state: number): void {
    const v = this.v;
    const slot = ticket & 0xFFFF;
    Atomics.store(v.w32, v.plan.flags + slot, flags);
    Atomics.store(v.w32, v.plan.states + slot, word(ticket >>> 16, worker, state));
    inboxPush(v, worker, ticket);
    wake(v, worker);
  }

  vortex_unstage (_base: number, ticket: number, worker: number): number {
    const v = this.v;
    const staged = word(ticket >>> 16, worker, STAGED);
    const cancelled = word(ticket >>> 16, worker, CANCELLED);
    if (Atomics.compareExchange(v.w32, v.plan.states + (ticket & 0xFFFF), staged, cancelled) !== staged) return 0;
    return 1;
  }

  vortex_reclaim (_base: number, ticket: number, worker: number): number {
    const v = this.v;
    const held = Atomics.load(v.w32, v.plan.states + (ticket & 0xFFFF));
    invariant(held === word(ticket >>> 16, worker, CANCELLED), 'reclaimed a task that was not withdrawn');
    if (inboxHolds(v, worker, ticket)) return 0;
    releaseSlot(v, ticket);
    return 1;
  }

  vortex_drain (): number {
    const v = this.v;
    let n = 0;
    drainDone(v, (slot) => {
      const w = Atomics.load(v.w32, v.plan.states + slot);
      invariant(stateOf(w) === DONE, 'completion bit for a slot that is not done');
      v.out[n++] = ((genOf(w) << 16) | slot) >>> 0;
    });
    return n;
  }

  vortex_release (_base: number, ticket: number): void {
    releaseSlot(this.v, ticket);
  }

  vortex_release_drained (_base: number, n: number): void {
    const v = this.v;
    invariant(n <= v.plan.config.slots, 'more releases than slots');
    for (let i = 0; i < n; i++) releaseSlot(v, v.out[i]!);
  }

  vortex_recover (_base: number, worker: number): number {
    const v = this.v;
    clearParked(v, worker);
    inboxReset(v, worker);
    let n = 0;
    for (let slot = 0; slot < v.plan.config.slots; slot++) {
      const w = Atomics.load(v.w32, v.plan.states + slot);
      const s = stateOf(w);
      if (workerOf(w) === worker && (s === RUNNING || s === DONE || s === STAGED || s === CANCELLED)) {
        v.out[2 * n] = ((genOf(w) << 16) | slot) >>> 0;
        v.out[2 * n + 1] = s === DONE ? 3 : 2;
        n++;
      }
    }
    if (!ringEmpty(v)) wakeOne(v);
    return n;
  }

  vortex_arm (): number { return armMain(this.v); }

  // ---- worker ----

  vortex_next (_base: number, worker: number, busy: number): number {
    const v = this.v;
    for (let ticket = inboxPeek(v, worker); ticket !== null; ticket = inboxPeek(v, worker)) {
      const index = v.plan.states + (ticket & 0xFFFF);
      const w = Atomics.load(v.w32, index);
      const current = genOf(w) === ticket >>> 16;
      if (current && stateOf(w) === STAGED && workerOf(w) === worker) {
        if (busy !== 0) return INELIGIBLE;
        inboxPop(v, worker);
        const running = word(ticket >>> 16, worker, RUNNING);
        if (Atomics.compareExchange(v.w32, index, w, running) === w) return ticket;
        continue;
      }
      inboxPop(v, worker);
      if (current && stateOf(w) === RUNNING && workerOf(w) === worker) return ticket;
    }
    return EMPTY;
  }

  vortex_finish_assigned (_base: number, worker: number, ticket: number, runUsLo: number, runUsHi: number): number {
    const v = this.v;
    const running = word(ticket >>> 16, worker, RUNNING);
    const done = word(ticket >>> 16, worker, DONE);
    if (Atomics.compareExchange(v.w32, v.plan.states + (ticket & 0xFFFF), running, done) !== running) return 0;
    if (v.plan.config.workerHistograms) hist.record(v, 2 + worker, joinHalves(runUsLo, runUsHi));
    markDone(v, ticket & 0xFFFF);
    return notifyMain(v) ? 2 : 1;
  }

  /** pool_idle.rs idle_wait_until over the worker's inbox: a spin counted in
   * iterations, then a sleep whose first wait is bounded by the cap. */
  vortex_idle_wait_assigned (_base: number, worker: number, spinsPerUs: number): void {
    const v = this.v;
    const hasWork = (): boolean => inboxHasWork(v, worker);
    const cap = v.plan.config.spinCapUs;
    const budget = v.plan.spinBudget + worker;
    const current = Atomics.load(v.w32, budget);
    const spins = current * spinsPerUs;
    if (spinUntilWork(v, worker, spins) < spins) {
      Atomics.store(v.w32, budget, Math.min(current * 2, cap));
      return;
    }
    if (cap === 0) {
      park(v, worker, hasWork);
      return;
    }
    Atomics.store(v.w32, budget, parkTimed(v, worker, cap, hasWork) ? current >>> 1 : cap);
  }

  /** Only this worker takes from its inbox, so once a check finds work every later one
   * would too: the count the Rust core returns, without running them. */
  vortex_spin_probe (_base: number, worker: number, iterations: number): number {
    return iterations - spinUntilWork(this.v, worker, iterations);
  }

  vortex_prepare_wait (_base: number, worker: number): number {
    return prepare(this.v, worker, () => inboxHasWork(this.v, worker));
  }

  vortex_withdraw (_base: number, worker: number): void { clearParked(this.v, worker); }

  vortex_park_word (_base: number, worker: number): number {
    return this.v.addr(this.v.plan.parkWords + worker);
  }

  // ---- statistics ----

  vortex_hist_count (_base: number, id: number): number { return hist.count(this.v, id); }
  vortex_hist_min (_base: number, id: number): number { return hist.min(this.v, id); }
  vortex_hist_max (_base: number, id: number): number { return hist.max(this.v, id); }
  vortex_hist_mean (_base: number, id: number): number { return hist.mean(this.v, id); }
  vortex_hist_variance (_base: number, id: number): number { return hist.variance(this.v, id); }
  vortex_hist_percentile (_base: number, id: number, p: number): number { return hist.percentile(this.v, id, p); }
  vortex_hist_record (_base: number, id: number, usLo: number, usHi: number): void { hist.record(this.v, id, joinHalves(usLo, usHi)); }
  vortex_hist_reset (_base: number, id: number): void { hist.reset(this.v, id); }
}
