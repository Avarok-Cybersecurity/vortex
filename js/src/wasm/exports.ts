// The flat FFI of crates/vortex-wasm: the core interface plus what only the wasm
// module has (region planning and its shadow stack). Every u32 result arrives as a
// signed i32 in JS and must be read with `>>> 0` (see core/api.ts u32()).
import type { CoreApi } from '../core/api';

export interface PlannerExports {
  vortex_max_workers (): number
  vortex_max_slots (): number
  vortex_plan_bytes (slots: number, workers: number, hist: number, spinCapUs: number, slotBytes: number, stackBytes: number): number
  vortex_create (slots: number, workers: number, hist: number, spinCapUs: number, slotBytes: number, stackBytes: number): number
  vortex_stack_top (base: number, worker: number): number
}

export interface VortexExports extends CoreApi, PlannerExports {
  __stack_pointer: WebAssembly.Global
}
