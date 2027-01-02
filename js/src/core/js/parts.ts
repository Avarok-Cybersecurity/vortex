// The shared structures of spec §5-§8, one function per Rust method: free list
// (freelist.rs), inboxes (inbox.rs), completion set (done.rs), parking and the main
// waiter (park.rs). Every function takes the region's views.
import { DONE_SEQ, FREE_TOP, HEAD, MAIN_WAITING, TAIL } from '../layout';
import { WAKE_STEP } from '../api';
import { FREE, Views, genOf, invariant, stateOf, word } from './views';

// ---- free list (main thread only) ----

export function initFree (v: Views): void {
  const { slots } = v.plan.config;
  for (let i = 0; i < slots; i++) Atomics.store(v.w32, v.plan.freeItems + i, slots - 1 - i);
  Atomics.store(v.w32, FREE_TOP, slots);
}

/** A free slot with its generation advanced, as a ticket; null when none is free. */
export function allocate (v: Views): number | null {
  const top = Atomics.load(v.w32, FREE_TOP);
  if (top === 0) return null;
  Atomics.store(v.w32, FREE_TOP, top - 1);
  const slot = Atomics.load(v.w32, v.plan.freeItems + top - 1);
  const w = Atomics.load(v.w32, v.plan.states + slot);
  invariant(stateOf(w) === FREE, 'allocated a slot that is not free');
  return (((genOf(w) + 1) & 0xFFFF) << 16 | slot) >>> 0;
}

export function releaseSlot (v: Views, ticket: number): void {
  const slot = ticket & 0xFFFF;
  Atomics.store(v.w32, v.plan.states + slot, word(ticket >>> 16, 0, FREE));
  const top = Atomics.load(v.w32, FREE_TOP);
  invariant(top < v.plan.config.slots, 'slot released twice');
  Atomics.store(v.w32, v.plan.freeItems + top, slot);
  Atomics.store(v.w32, FREE_TOP, top + 1);
}

// ---- inboxes (main pushes, the owning worker pops) ----

function cell (v: Views, worker: number, index: number): number {
  const cap = v.plan.inboxCapacity;
  return v.plan.inboxCells + worker * cap + (index & (cap - 1));
}

export function inboxPush (v: Views, worker: number, ticket: number): void {
  const tail = Atomics.load(v.w32, v.plan.inboxTails + worker);
  const head = Atomics.load(v.w32, v.plan.inboxHeads + worker);
  invariant(((tail - head) >>> 0) < v.plan.inboxCapacity, 'inbox full: more tickets than slots');
  Atomics.store(v.w32, cell(v, worker, tail), ticket);
  Atomics.store(v.w32, v.plan.inboxTails + worker, (tail + 1) >>> 0);
}

/** Main thread: whether `ticket` is still in the worker's inbox (inbox.rs holds). */
export function inboxHolds (v: Views, worker: number, ticket: number): boolean {
  const tail = Atomics.load(v.w32, v.plan.inboxTails + worker);
  for (let at = Atomics.load(v.w32, v.plan.inboxHeads + worker); at !== tail; at = (at + 1) >>> 0) {
    if (Atomics.load(v.w32, cell(v, worker, at)) >>> 0 === ticket) return true;
  }
  return false;
}

/** The oldest ticket, left in place; null when empty. */
export function inboxPeek (v: Views, worker: number): number | null {
  const head = Atomics.load(v.w32, v.plan.inboxHeads + worker);
  if (head === Atomics.load(v.w32, v.plan.inboxTails + worker)) return null;
  return Atomics.load(v.w32, cell(v, worker, head));
}

export function inboxPop (v: Views, worker: number): void {
  const head = Atomics.load(v.w32, v.plan.inboxHeads + worker);
  Atomics.store(v.w32, v.plan.inboxHeads + worker, (head + 1) >>> 0);
}

export function inboxHasWork (v: Views, worker: number): boolean {
  return Atomics.load(v.w32, v.plan.inboxHeads + worker) !== Atomics.load(v.w32, v.plan.inboxTails + worker);
}

export function inboxReset (v: Views, worker: number): void {
  Atomics.store(v.w32, v.plan.inboxHeads + worker, Atomics.load(v.w32, v.plan.inboxTails + worker));
}

// ---- completion set ----

export function markDone (v: Views, slot: number): void {
  const wi = slot >>> 5;
  Atomics.or(v.w32, v.plan.doneWords + wi, (1 << (slot & 31)) >>> 0);
  Atomics.or(v.w32, v.plan.doneSummary + (wi >>> 5), (1 << (wi & 31)) >>> 0);
}

/** Calls `f` once per slot marked since the last drain; returns how many. */
export function drainDone (v: Views, f: (slot: number) => void): number {
  let n = 0;
  for (let si = 0; si < v.plan.doneSummaryCount; si++) {
    let pending = Atomics.exchange(v.w32, v.plan.doneSummary + si, 0);
    while (pending !== 0) {
      const wi = si * 32 + (31 - Math.clz32(pending & -pending));
      pending = (pending & (pending - 1)) >>> 0;
      let bits = Atomics.exchange(v.w32, v.plan.doneWords + wi, 0);
      while (bits !== 0) {
        f(wi * 32 + (31 - Math.clz32(bits & -bits)));
        bits = (bits & (bits - 1)) >>> 0;
        n++;
      }
    }
  }
  return n;
}

export function anyDone (v: Views): boolean {
  for (let si = 0; si < v.plan.doneSummaryCount; si++) {
    if (Atomics.load(v.w32, v.plan.doneSummary + si) !== 0) return true;
  }
  return false;
}

// ---- parking ----

const bit = (worker: number): number => (1 << (worker & 31)) >>> 0;

function setParked (v: Views, worker: number): void {
  Atomics.or(v.w32, v.plan.parkMask + (worker >>> 5), bit(worker));
}

/** Clears the worker's parked bit; true if it was set (the caller owns that wake). */
export function clearParked (v: Views, worker: number): boolean {
  return (Atomics.and(v.w32, v.plan.parkMask + (worker >>> 5), ~bit(worker) >>> 0) & bit(worker)) !== 0;
}

function isParked (v: Views, worker: number): boolean {
  return (Atomics.load(v.w32, v.plan.parkMask + (worker >>> 5)) & bit(worker)) !== 0;
}

/** Producer, after giving `worker` work through its inbox: wakes it only if parked. */
export function wake (v: Views, worker: number): void {
  if (!isParked(v, worker) || !clearParked(v, worker)) return;
  Atomics.add(v.w32, v.plan.parkWords + worker, WAKE_STEP);
  Atomics.notify(v.i32, v.plan.parkWords + worker, 1);
}

/** Wakes the lowest parked worker, if any (recovery passes queued work on). */
export function wakeOne (v: Views): void {
  const words = Math.ceil(v.plan.config.workers / 32);
  for (let mi = 0; mi < words; mi++) {
    let m = Atomics.load(v.w32, v.plan.parkMask + mi);
    while (m !== 0) {
      const low = (m & -m) >>> 0;
      if ((Atomics.and(v.w32, v.plan.parkMask + mi, ~low >>> 0) & low) !== 0) {
        const w = mi * 32 + (31 - Math.clz32(low));
        Atomics.add(v.w32, v.plan.parkWords + w, WAKE_STEP);
        Atomics.notify(v.i32, v.plan.parkWords + w, 1);
        return;
      }
      m = Atomics.load(v.w32, v.plan.parkMask + mi);
    }
  }
}

/** Blocks on the worker's futex word unless `hasWork` turns true once its bit is set. */
export function park (v: Views, worker: number, hasWork: () => boolean): void {
  const ticket = Atomics.load(v.w32, v.plan.parkWords + worker);
  setParked(v, worker);
  if (!hasWork()) Atomics.wait(v.i32, v.plan.parkWords + worker, ticket | 0);
  clearParked(v, worker);
}

/** `park` that first waits at most `timeoutUs`, then without limit; true if that first
 * wait timed out. */
export function parkTimed (v: Views, worker: number, timeoutUs: number, hasWork: () => boolean): boolean {
  const index = v.plan.parkWords + worker;
  const ticket = Atomics.load(v.w32, index);
  setParked(v, worker);
  let timedOut = false;
  if (!hasWork()) {
    timedOut = Atomics.wait(v.i32, index, ticket | 0, timeoutUs / 1000) === 'timed-out';
    if (timedOut && !hasWork()) Atomics.wait(v.i32, index, ticket | 0);
  }
  clearParked(v, worker);
  return timedOut;
}

/** Non-blocking `park`: the value to wait on, or -1 (bit withdrawn) if work is present. */
export function prepare (v: Views, worker: number, hasWork: () => boolean): number {
  const ticket = Atomics.load(v.w32, v.plan.parkWords + worker);
  setParked(v, worker);
  if (hasWork()) {
    clearParked(v, worker);
    return -1;
  }
  return ticket;
}

// ---- main waiter ----

export function armMain (v: Views): number {
  const expected = Atomics.load(v.w32, DONE_SEQ);
  Atomics.store(v.w32, MAIN_WAITING, 1);
  if (anyDone(v)) {
    Atomics.store(v.w32, MAIN_WAITING, 0);
    return -1;
  }
  return expected;
}

/** Worker, after markDone: true if the main thread was armed and this woke it. */
export function notifyMain (v: Views): boolean {
  if (Atomics.load(v.w32, MAIN_WAITING) !== 0 && Atomics.exchange(v.w32, MAIN_WAITING, 0) !== 0) {
    // DONE_SEQ advances only here, after the exchange (park.rs MainWaiter::notify).
    Atomics.add(v.w32, DONE_SEQ, WAKE_STEP);
    Atomics.notify(v.i32, DONE_SEQ, 1);
    return true;
  }
  return false;
}

export function ringEmpty (v: Views): boolean {
  return Atomics.load(v.w32, HEAD) === Atomics.load(v.w32, TAIL);
}
