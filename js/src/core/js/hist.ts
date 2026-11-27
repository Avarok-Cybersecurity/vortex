// Log-linear histograms of spec §9 (crates/vortex-core/src/hist.rs): count, min, max,
// then BUCKETS counters, all u64. Percentiles report a bucket's highest equivalent
// value; mean and variance use its median equivalent value.
import { BUCKETS, HALF_SUB, HIST_WORDS, SUB_COUNT } from '../layout';
import type { Views } from './views';
import { invariant } from './views';

const COUNT = 0;
const MIN = 1;
const MAX = 2;
const FIRST = 3;
const U64_MAX = 0xFFFFFFFFFFFFFFFFn;

export function bucketOf (value: number): number {
  const v = Math.min(value, 0xFFFFFFFF);
  if (v < SUB_COUNT) return v;
  const msb = 31 - Math.clz32(v);
  const shift = msb - 6;
  const sub = Math.floor(v / 2 ** shift);
  return SUB_COUNT + (shift - 1) * HALF_SUB + (sub - HALF_SUB);
}

export function bucketRange (index: number): [number, number] {
  if (index < SUB_COUNT) return [index, index];
  const rel = index - SUB_COUNT;
  const shift = Math.floor(rel / HALF_SUB) + 1;
  const low = (rel % HALF_SUB + HALF_SUB) * 2 ** shift;
  return [low, low + 2 ** shift - 1];
}

/** Word index of histogram `id` (0 run, 1 wait, 2 + w worker w). */
function at (v: Views, id: number): number {
  invariant(id < 2 || v.plan.config.workerHistograms, 'worker histograms are disabled');
  invariant(id < v.plan.histCount, 'histogram id out of range');
  return v.plan.histograms + id * HIST_WORDS;
}

/** Records µs from any thread; like the Rust core, a value truncates to an integer
 * and counts as at least 1. */
export function record (v: Views, id: number, us: number): void {
  const h = at(v, id);
  const n = us >= 1 ? Math.min(Math.trunc(us), Number.MAX_SAFE_INTEGER) : 1;
  const big = BigInt(n);
  const w = v.w64;
  Atomics.add(w, h + FIRST + bucketOf(n), 1n);
  let min = Atomics.load(w, h + MIN);
  while (big < min) {
    const seen = Atomics.compareExchange(w, h + MIN, min, big);
    if (seen === min) break;
    min = seen;
  }
  let max = Atomics.load(w, h + MAX);
  while (big > max) {
    const seen = Atomics.compareExchange(w, h + MAX, max, big);
    if (seen === max) break;
    max = seen;
  }
  Atomics.add(w, h + COUNT, 1n);
}

export function reset (v: Views, id: number): void {
  const h = at(v, id);
  for (let i = 0; i < BUCKETS; i++) Atomics.store(v.w64, h + FIRST + i, 0n);
  Atomics.store(v.w64, h + COUNT, 0n);
  Atomics.store(v.w64, h + MIN, U64_MAX);
  Atomics.store(v.w64, h + MAX, 0n);
}

export function count (v: Views, id: number): number {
  return Number(Atomics.load(v.w64, at(v, id) + COUNT));
}

export function min (v: Views, id: number): number {
  return count(v, id) === 0 ? 0 : Number(Atomics.load(v.w64, at(v, id) + MIN));
}

export function max (v: Views, id: number): number {
  return Number(Atomics.load(v.w64, at(v, id) + MAX));
}

function buckets (v: Views, id: number): number[] {
  const h = at(v, id);
  return Array.from({ length: BUCKETS }, (_, i) => Number(Atomics.load(v.w64, h + FIRST + i)));
}

function totals (v: Views, id: number): [number, number, number] {
  let n = 0;
  let sum = 0;
  let sq = 0;
  buckets(v, id).forEach((c, i) => {
    if (c === 0) return;
    const [low, high] = bucketRange(i);
    const mid = low + Math.floor((high - low) / 2);
    n += c;
    sum += mid * c;
    sq += mid * mid * c;
  });
  return [n, sum, sq];
}

export function mean (v: Views, id: number): number {
  const [n, sum] = totals(v, id);
  return n === 0 ? 0 : sum / n;
}

export function variance (v: Views, id: number): number {
  const [n, sum, sq] = totals(v, id);
  if (n === 0) return 0;
  const m = sum / n;
  return Math.max(sq / n - m * m, 0);
}

export function percentile (v: Views, id: number, p: number): number {
  const counts = buckets(v, id);
  const total = counts.reduce((a, b) => a + b, 0);
  if (total === 0) return 0;
  const clamped = Math.min(Math.max(p, 0), 100);
  const target = Math.min(Math.max(Math.trunc((clamped / 100) * total + 0.5), 1), total);
  let seen = 0;
  for (let i = 0; i < BUCKETS; i++) {
    seen += counts[i]!;
    if (seen >= target) return bucketRange(i)[1];
  }
  throw new Error('vortex core: cumulative count never reached the total');
}
