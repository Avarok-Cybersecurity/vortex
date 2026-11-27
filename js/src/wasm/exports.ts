// The flat FFI of crates/vortex-wasm. Every u32 result arrives as a signed i32 in JS
// and must be read with `>>> 0` (see u32()).

export interface MainExports {
  vortex_max_workers (): number
  vortex_max_slots (): number
  vortex_plan_bytes (slots: number, workers: number, hist: number, spinCapUs: number, slotBytes: number, stackBytes: number): number
  vortex_create (slots: number, workers: number, hist: number, spinCapUs: number, slotBytes: number, stackBytes: number): number
  vortex_arena (base: number): number
  vortex_out (base: number): number
  vortex_stack_top (base: number, worker: number): number
  vortex_seq_addr (base: number): number
  vortex_reserve (base: number): number
  vortex_assign (base: number, ticket: number, worker: number, flags: number): void
  vortex_stage (base: number, ticket: number, worker: number, flags: number): void
  vortex_unstage (base: number, ticket: number, worker: number): number
  vortex_drain (base: number): number
  vortex_release (base: number, ticket: number): void
  vortex_recover (base: number, worker: number): number
  vortex_arm (base: number): number
}

export interface WorkerExports {
  vortex_next (base: number, worker: number, busy: number): number
  vortex_finish_assigned (base: number, worker: number, ticket: number, runUs: number): number
  vortex_idle_wait_assigned (base: number, worker: number): void
  vortex_prepare_wait (base: number, worker: number): number
  vortex_withdraw (base: number, worker: number): void
  vortex_park_word (base: number, worker: number): number
}

export interface StatsExports {
  vortex_hist_count (base: number, id: number): number
  vortex_hist_min (base: number, id: number): number
  vortex_hist_max (base: number, id: number): number
  vortex_hist_mean (base: number, id: number): number
  vortex_hist_variance (base: number, id: number): number
  vortex_hist_percentile (base: number, id: number, percentile: number): number
  vortex_hist_record (base: number, id: number, us: number): void
  vortex_hist_reset (base: number, id: number): void
}

export interface VortexExports extends MainExports, WorkerExports, StatsExports {
  __stack_pointer: WebAssembly.Global
}

/** Sentinels of the FFI (crates/vortex-wasm: NO_SLOT, EMPTY, INELIGIBLE). */
export const NO_SLOT = 0xFFFFFFFF;
export const EMPTY = 0xFFFFFFFF;
export const INELIGIBLE = 0xFFFFFFFE;
/** vortex_finish_assigned: delivered, and the main thread was waiting. */
export const FINISH_MAIN_WOKEN = 2;

/** Histogram ids of the FFI: run time, wait time, then one per worker record. */
export const HIST_RUN = 0;
export const HIST_WAIT = 1;
export const histWorker = (record: number): number => 2 + record;

export function u32 (value: number): number {
  return value >>> 0;
}
