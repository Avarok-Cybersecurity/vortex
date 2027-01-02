//! Push-mode exports (the main thread chooses each task's worker).

use crate::futex::WasmFutex;
use crate::region::core_at;
use crate::worker_api::{EMPTY, INELIGIBLE};
use vortex_core::dispatch::Pop;
use vortex_core::pool::Completion;
use vortex_core::slot::Ticket;
use vortex_core::slot_stage::Unstage;

/// Main thread: give a reserved, written slot to `worker` and wake it if parked.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_assign(base: u32, ticket: u32, worker: u32, flags: u32) {
    core_at(base).assign(Ticket(ticket), worker, flags, &WasmFutex);
}

/// Main thread: stage a reserved, written slot for a busy `worker` (push prefetch).
#[unsafe(no_mangle)]
pub extern "C" fn vortex_stage(base: u32, ticket: u32, worker: u32, flags: u32) {
    core_at(base).stage(Ticket(ticket), worker, flags, &WasmFutex);
}

/// Main thread: 1 if the staged task was withdrawn (release its slot with
/// `vortex_reclaim`), 0 if it started.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_unstage(base: u32, ticket: u32, worker: u32) -> u32 {
    (core_at(base).unstage(Ticket(ticket), worker) == Unstage::Withdrawn) as u32
}

/// Main thread: 1 if the worker has passed the withdrawn ticket (slot released), 0 if the
/// ticket is still in its inbox.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_reclaim(base: u32, ticket: u32, worker: u32) -> u32 {
    core_at(base).reclaim(Ticket(ticket), worker) as u32
}

/// Worker: next assigned ticket, `INELIGIBLE` (a staged task waits while `busy`), or
/// `EMPTY`.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_next(base: u32, worker: u32, busy: u32) -> u32 {
    match core_at(base).next_assigned(worker, busy != 0) {
        Pop::Claimed(t) => t.0,
        Pop::Empty => EMPTY,
        Pop::Ineligible => INELIGIBLE,
    }
}

/// Worker: 0 if the task was written off (drop the result), 1 if it was delivered, 2 if
/// delivered and the main thread was waiting (it was woken; the caller may also post a
/// wake message, which reaches the main thread sooner than the futex wake).
#[unsafe(no_mangle)]
pub extern "C" fn vortex_finish_assigned(
    base: u32,
    worker: u32,
    ticket: u32,
    run_us_lo: u32,
    run_us_hi: u32,
) -> u32 {
    let run_us = (run_us_hi as u64) << 32 | run_us_lo as u64;
    match core_at(base).finish_assigned(worker, Ticket(ticket), run_us, &WasmFutex) {
        Completion::WrittenOff => 0,
        Completion::Delivered { main_woken: false } => 1,
        Completion::Delivered { main_woken: true } => 2,
    }
}

/// Worker with nothing in flight, `atomics: 'sync'`: blocks until work may be present.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_idle_wait_assigned(base: u32, worker: u32, spins_per_us: u32) {
    core_at(base).idle_wait_assigned(worker, &WasmFutex, spins_per_us);
}

/// Worker, once: runs the idle spin's check `iterations` times (the caller times it to
/// calibrate `spins_per_us`); returns how many found work.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_spin_probe(base: u32, worker: u32, iterations: u32) -> u32 {
    core_at(base).spin_probe(worker, iterations)
}

/// Worker that must not block: value for `Atomics.waitAsync` on `vortex_park_word`,
/// as i32, or -1 when work is already present (park words are even, so -1 is never a
/// value). After the wait resolves, call `vortex_withdraw`.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_prepare_wait(base: u32, worker: u32) -> i32 {
    core_at(base)
        .prepare_wait_assigned(worker)
        .map_or(-1, |v| v as i32)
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
