// The core interface (SBIO): every operation the shim performs on a pool's shared
// region. Two cores implement it over one memory layout (docs/design/10-core-spec.md):
// the JS core (default) and the Rust core compiled to wasm (opt-in, `core: 'rust'`).
// Every result is a number; u32 results may arrive signed and are read with u32().

export interface MainOps {
  vortex_arena (base: number): number
  vortex_out (base: number): number
  vortex_seq_addr (base: number): number
  vortex_reserve (base: number): number
  vortex_assign (base: number, ticket: number, worker: number, flags: number): void
  vortex_stage (base: number, ticket: number, worker: number, flags: number): void
  vortex_unstage (base: number, ticket: number, worker: number): number
  vortex_reclaim (base: number, ticket: number, worker: number): number
  vortex_drain (base: number): number
  vortex_release (base: number, ticket: number): void
  vortex_release_drained (base: number, n: number): void
  vortex_recover (base: number, worker: number): number
  vortex_arm (base: number): number
}

export interface WorkerOps {
  vortex_next (base: number, worker: number, busy: number): number
  vortex_finish_assigned (base: number, worker: number, ticket: number, runUsLo: number, runUsHi: number): number
  vortex_idle_wait_assigned (base: number, worker: number, spinsPerUs: number): void
  vortex_spin_probe (base: number, worker: number, iterations: number): number
  vortex_prepare_wait (base: number, worker: number): number
  vortex_withdraw (base: number, worker: number): void
  vortex_park_word (base: number, worker: number): number
}

export interface StatsOps {
  vortex_hist_count (base: number, id: number): number
  vortex_hist_min (base: number, id: number): number
  vortex_hist_max (base: number, id: number): number
  vortex_hist_mean (base: number, id: number): number
  vortex_hist_variance (base: number, id: number): number
  vortex_hist_percentile (base: number, id: number, percentile: number): number
  vortex_hist_record (base: number, id: number, usLo: number, usHi: number): void
  vortex_hist_reset (base: number, id: number): void
}

export interface CoreApi extends MainOps, WorkerOps, StatsOps {}

/** Which core a pool runs on. */
export type CoreKind = 'js' | 'rust';

/** Sentinels (crates/vortex-wasm: NO_SLOT, EMPTY, INELIGIBLE). */
export const NO_SLOT = 0xFFFFFFFF;
export const EMPTY = 0xFFFFFFFF;
export const INELIGIBLE = 0xFFFFFFFE;
/** vortex_finish_assigned: delivered, and the main thread was waiting. */
export const FINISH_MAIN_WOKEN = 2;

/** Histogram ids: run time, wait time, then one per worker record. */
export const HIST_RUN = 0;
export const HIST_WAIT = 1;
export const histWorker = (record: number): number => 2 + record;

/** Futex words advance by 2 (always even), so -1 as an i32 result never names one. */
export const WAKE_STEP = 2;

/** A non-negative µs count as the two u32 halves the core takes (exact below 2^53). */
export function halves (us: number): [lo: number, hi: number] {
  const n = Math.trunc(us);
  return [n >>> 0, Math.floor(n / 0x100000000)];
}

export function u32 (value: number): number {
  return value >>> 0;
}
