// The vortex push-mode core written in plain JS Atomics over a SharedArrayBuffer:
// same slot words, inbox rings, completion bitmap, park mask + futex words, main
// waiter and adaptive spin as crates/vortex-core. Benchmark ablation only.
import { performance } from 'node:perf_hooks';

const FREE = 0, RUNNING = 2, DONE = 3;
const SEQ = 0, WAITING = 1, TOP = 2, HDR = 3;
const nowUs = () => performance.now() * 1000;

export function jsCoreWords ({ slots, workers }) {
  const cap = 1 << Math.ceil(Math.log2(slots));
  const dw = Math.ceil(slots / 32);
  return HDR + slots * 2 + dw + Math.ceil(dw / 32) + Math.ceil(workers / 32) + workers * 5 + workers * cap;
}

export class JsCore {
  constructor (sab, { slots, workers, spinCapUs }) {
    const a = this.a = new Int32Array(sab);
    this.slots = slots;
    this.cap = 1 << Math.ceil(Math.log2(slots));
    this.spinCapUs = spinCapUs;
    const dw = Math.ceil(slots / 32);
    let o = HDR;
    const take = (n) => { const s = o; o += n; return s; };
    this.states = take(slots); this.free = take(slots); this.done = take(dw);
    this.summary = take(Math.ceil(dw / 32)); this.dw = dw;
    this.mask = take(Math.ceil(workers / 32)); this.words = take(workers);
    this.spin = take(workers); this.heads = take(workers); this.tails = take(workers);
    this.cells = take(workers * this.cap);
    void a;
  }

  init () {
    for (let i = 0; i < this.slots; i++) this.a[this.free + i] = this.slots - 1 - i;
    this.a[TOP] = this.slots;
  }

  // ---- main ----
  reserve () {
    const a = this.a;
    const top = a[TOP];
    if (top === 0) return -1;
    a[TOP] = top - 1;
    const slot = a[this.free + top - 1];
    const gen = ((Atomics.load(a, this.states + slot) >>> 16) + 1) & 0xFFFF;
    return ((gen << 16) | slot) >>> 0;
  }

  assign (t, w) {
    const a = this.a;
    const slot = t & 0xFFFF;
    Atomics.store(a, this.states + slot, ((t >>> 16) << 16) | (w << 4) | RUNNING);
    const tail = a[this.tails + w];
    a[this.cells + w * this.cap + (tail & (this.cap - 1))] = t;
    Atomics.store(a, this.tails + w, tail + 1);
    const bit = 1 << (w & 31);
    if ((Atomics.load(a, this.mask + (w >> 5)) & bit) !== 0 &&
        (Atomics.and(a, this.mask + (w >> 5), ~bit) & bit) !== 0) {
      Atomics.add(a, this.words + w, 1);
      Atomics.notify(a, this.words + w, 1);
    }
  }

  release (t) {
    const a = this.a;
    const slot = t & 0xFFFF;
    Atomics.store(a, this.states + slot, ((t >>> 16) << 16) | FREE);
    a[this.free + a[TOP]] = slot;
    a[TOP]++;
  }

  drain (cb) {
    const a = this.a;
    for (let si = 0; si < Math.ceil(this.dw / 32); si++) {
      let sbits = Atomics.exchange(a, this.summary + si, 0);
      while (sbits !== 0) {
        const sb = 31 - Math.clz32(sbits & -sbits);
        sbits &= sbits - 1;
        const wi = si * 32 + sb;
        let bits = Atomics.exchange(a, this.done + wi, 0);
        while (bits !== 0) {
          const b = 31 - Math.clz32(bits & -bits);
          bits &= bits - 1;
          const slot = wi * 32 + b;
          cb((((Atomics.load(a, this.states + slot) >>> 16) << 16) | slot) >>> 0);
        }
      }
    }
  }

  seqIndex () { return SEQ; }

  arm () {
    const a = this.a;
    const expected = Atomics.load(a, SEQ);
    Atomics.store(a, WAITING, 1);
    for (let si = 0; si < Math.ceil(this.dw / 32); si++) {
      if (Atomics.load(a, this.summary + si) !== 0) { Atomics.store(a, WAITING, 0); return -1; }
    }
    return expected;
  }

  // ---- worker ----
  next (w) {
    const a = this.a;
    const head = a[this.heads + w];
    if (head === Atomics.load(a, this.tails + w)) return -1;
    const t = a[this.cells + w * this.cap + (head & (this.cap - 1))];
    Atomics.store(a, this.heads + w, head + 1);
    return t >>> 0;
  }

  finish (w, t) {
    const a = this.a;
    const slot = t & 0xFFFF;
    const gen = (t >>> 16) << 16;
    if (Atomics.compareExchange(a, this.states + slot, gen | (w << 4) | RUNNING, gen | (w << 4) | DONE) !==
        (gen | (w << 4) | RUNNING)) return false;
    Atomics.or(a, this.done + (slot >> 5), 1 << (slot & 31));
    Atomics.or(a, this.summary + (slot >> 10), 1 << ((slot >> 5) & 31));
    Atomics.add(a, SEQ, 1);
    if (Atomics.load(a, WAITING) !== 0 && Atomics.exchange(a, WAITING, 0) !== 0) Atomics.notify(a, SEQ, 1);
    return true;
  }

  idleWait (w) {
    const a = this.a;
    const hasWork = () => Atomics.load(a, this.heads + w) !== Atomics.load(a, this.tails + w);
    const current = a[this.spin + w];
    const start = nowUs();
    while (nowUs() - start < current) {
      if (hasWork()) { a[this.spin + w] = Math.min(current * 2, this.spinCapUs); return; }
    }
    const before = nowUs();
    const ticket = Atomics.load(a, this.words + w);
    const bit = 1 << (w & 31);
    Atomics.or(a, this.mask + (w >> 5), bit);
    if (!hasWork()) Atomics.wait(a, this.words + w, ticket);
    Atomics.and(a, this.mask + (w >> 5), ~bit);
    const slept = nowUs() - before;
    a[this.spin + w] = slept < this.spinCapUs ? Math.min(Math.max(slept * 2, 1), this.spinCapUs) : current >> 1;
  }
}
