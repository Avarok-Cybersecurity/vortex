//! Push-mode exports (the main thread chooses each task's worker).

use crate::region::{JsClock, core_at};
use crate::worker_api::EMPTY;
use vortex_core::futex::WasmFutex;
use vortex_core::slot::Ticket;

/// Main thread: give a reserved, written slot to `worker` and wake it if parked.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_assign(base: u32, ticket: u32, worker: u32, flags: u32) {
    core_at(base).assign(Ticket(ticket), worker, flags, &WasmFutex);
}

/// Worker: next assigned ticket, or `EMPTY`.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_next(base: u32, worker: u32) -> u32 {
    core_at(base).next_assigned(worker).map_or(EMPTY, |t| t.0)
}

/// Worker: 1 if the result was accepted, 0 if the task was written off (drop it).
#[unsafe(no_mangle)]
pub extern "C" fn vortex_finish_assigned(base: u32, worker: u32, ticket: u32, run_us: f64) -> u32 {
    core_at(base).finish_assigned(worker, Ticket(ticket), run_us as u64, &WasmFutex) as u32
}

/// Worker with nothing in flight, `atomics: 'sync'`: blocks until work may be present.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_idle_wait_assigned(base: u32, worker: u32) {
    core_at(base).idle_wait_assigned(worker, &WasmFutex, &JsClock);
}

/// Worker that must not block: value for `Atomics.waitAsync` on `vortex_park_word`,
/// or -1 when work is already present. After the wait resolves, call `vortex_withdraw`.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_prepare_wait(base: u32, worker: u32) -> f64 {
    core_at(base)
        .prepare_wait_assigned(worker)
        .map_or(-1.0, f64::from)
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_withdraw(base: u32, worker: u32) {
    core_at(base).parking.withdraw(worker);
}

/// Byte address of `worker`'s futex word.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_park_word(base: u32, worker: u32) -> u32 {
    core_at(base).parking.word(worker) as *const _ as u32
}
