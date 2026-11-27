//! Exports called by worker threads.

use crate::region::core_at;
use vortex_core::dispatch::Pop;
use vortex_core::futex::WasmFutex;
use vortex_core::slot::Ticket;

pub const EMPTY: u32 = u32::MAX;
pub const INELIGIBLE: u32 = u32::MAX - 1;

#[unsafe(no_mangle)]
pub extern "C" fn vortex_take(base: u32, worker: u32, busy: u32, now_us: f64) -> u32 {
    match core_at(base).take(worker, busy != 0, now_us as u64) {
        Pop::Claimed(t) => t.0,
        Pop::Empty => EMPTY,
        Pop::Ineligible => INELIGIBLE,
    }
}

/// 1 if the result was accepted, 0 if the task was written off (drop it).
#[unsafe(no_mangle)]
pub extern "C" fn vortex_finish(base: u32, worker: u32, ticket: u32, run_us: f64) -> u32 {
    core_at(base).finish(worker, Ticket(ticket), run_us as u64, &WasmFutex) as u32
}

/// Blocks this worker (spin, then `memory.atomic.wait32`) until work may be available.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_idle_wait(base: u32, worker: u32, spins_per_us: u32) {
    core_at(base).idle_wait(worker, &WasmFutex, spins_per_us);
}
