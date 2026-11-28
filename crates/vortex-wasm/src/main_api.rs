//! Exports called by the main thread only.

use crate::region::{self, core_at};
use vortex_core::futex::WasmFutex;
use vortex_core::layout::Config;
use vortex_core::slot::{CancelOutcome, State, Ticket};

/// Returned by `vortex_reserve` when every slot is in use.
pub const NO_SLOT: u32 = u32::MAX;

/// Creates a region; returns its base address, or 0 for an invalid config or when
/// memory cannot grow. Every parameter is required (no defaults).
#[unsafe(no_mangle)]
pub extern "C" fn vortex_create(
    slots: u32,
    workers: u32,
    worker_histograms: u32,
    spin_cap_us: u32,
    slot_bytes: u32,
    stack_bytes: u32,
) -> u32 {
    let config = Config {
        slots,
        workers,
        worker_histograms: worker_histograms != 0,
        spin_cap_us,
        slot_bytes,
    };
    let Some((_, meta)) = region::plan(config, stack_bytes) else {
        return 0;
    };
    let Some(base) = region::create(meta) else {
        return 0;
    };
    core_at(base).init();
    base
}

/// Largest `workers` value `vortex_create` accepts.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_max_workers() -> u32 {
    vortex_core::slot::MAX_WORKERS
}

/// Largest `slots` value `vortex_create` accepts.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_max_slots() -> u32 {
    vortex_core::layout::MAX_SLOTS
}

/// Bytes `vortex_create` would grow memory by for this config, or 0 if invalid. Pure:
/// lets the shim size a `WebAssembly.Memory` exactly before creating the region.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_plan_bytes(
    slots: u32,
    workers: u32,
    worker_histograms: u32,
    spin_cap_us: u32,
    slot_bytes: u32,
    stack_bytes: u32,
) -> u32 {
    let config = Config {
        slots,
        workers,
        worker_histograms: worker_histograms != 0,
        spin_cap_us,
        slot_bytes,
    };
    region::plan(config, stack_bytes).map_or(0, |(_, meta)| meta.total())
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_arena(base: u32) -> u32 {
    region::arena(base)
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_out(base: u32) -> u32 {
    region::out(base) as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_stack_top(base: u32, worker: u32) -> u32 {
    region::stack_top(base, worker)
}

/// Byte address of the completion sequence word (for `Atomics.waitAsync`).
#[unsafe(no_mangle)]
pub extern "C" fn vortex_seq_addr(base: u32) -> u32 {
    let core = core_at(base);
    core.done.seq() as *const _ as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_reserve(base: u32) -> u32 {
    core_at(base).reserve().map_or(NO_SLOT, |t| t.0)
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_publish(base: u32, ticket: u32, flags: u32, now_us: f64) {
    core_at(base).publish(Ticket(ticket), flags, now_us as u64, &WasmFutex);
}

/// 0 = cancelled in place, 1 = already finished, `2 + worker` = running on `worker`.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_cancel(base: u32, ticket: u32) -> u32 {
    match core_at(base).cancel(Ticket(ticket)) {
        CancelOutcome::Cancelled => 0,
        CancelOutcome::Finished => 1,
        CancelOutcome::Running { worker } => 2 + worker,
    }
}

/// Writes completed tickets to `vortex_out`; returns how many.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_drain(base: u32) -> u32 {
    let out = region::out(base);
    let mut n = 0usize;
    core_at(base).drain(|t| {
        // SAFETY: at most `slots` completions exist; `out` holds `2 * slots` words.
        unsafe { out.add(n).write(t.0) };
        n += 1;
    });
    n as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_release(base: u32, ticket: u32) {
    core_at(base).release(Ticket(ticket));
}

/// Releases the first `n` tickets the last `vortex_drain` wrote to `vortex_out`: one
/// call per drain instead of one per task.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_release_drained(base: u32, n: u32) {
    let core = core_at(base);
    assert!(n <= core.layout.config.slots, "more releases than slots");
    let out = region::out(base);
    for i in 0..n as usize {
        // SAFETY: i < n <= slots, and `out` holds `2 * slots` words.
        core.release(Ticket(unsafe { out.add(i).read() }));
    }
}

/// Writes `(ticket, state)` pairs (state 2 = running/lost, 3 = done/undelivered) for a
/// dead worker to `vortex_out`; returns the pair count.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_recover(base: u32, worker: u32) -> u32 {
    let out = region::out(base);
    let mut n = 0usize;
    core_at(base).recover(worker, &WasmFutex, |t, state| {
        let code = if state == State::Done { 3 } else { 2 };
        // SAFETY: at most `slots` pairs; `out` holds `2 * slots` words.
        unsafe {
            out.add(2 * n).write(t.0);
            out.add(2 * n + 1).write(code);
        }
        n += 1;
    });
    n as u32
}

/// Value for `Atomics.waitAsync(seq, value)` (as i32), or -1 when completions are
/// pending; futex words are always even (`WAKE_STEP`), so -1 is never a value.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_arm(base: u32) -> i32 {
    core_at(base).arm_main_wait().map_or(-1, |v| v as i32)
}
