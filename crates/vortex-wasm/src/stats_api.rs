//! Statistics exports. Histogram ids: 0 = run time, 1 = wait time, 2 + w = worker w.

use crate::region::core_at;
use vortex_core::pool::HistId;
use vortex_core::slot::State;

fn hist_id(id: u32) -> HistId {
    match id {
        0 => HistId::RunTime,
        1 => HistId::WaitTime,
        w => HistId::Worker(w - 2),
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_hist_count(base: u32, id: u32) -> f64 {
    core_at(base).histogram(hist_id(id)).count() as f64
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_hist_min(base: u32, id: u32) -> f64 {
    core_at(base).histogram(hist_id(id)).min() as f64
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_hist_max(base: u32, id: u32) -> f64 {
    core_at(base).histogram(hist_id(id)).max() as f64
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_hist_mean(base: u32, id: u32) -> f64 {
    core_at(base).histogram(hist_id(id)).mean()
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_hist_variance(base: u32, id: u32) -> f64 {
    core_at(base).histogram(hist_id(id)).variance()
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_hist_percentile(base: u32, id: u32, percentile: f64) -> f64 {
    core_at(base)
        .histogram(hist_id(id))
        .value_at_percentile(percentile) as f64
}

/// Records a value (µs, as two u32 halves; values below 1 count as 1) from any thread.
#[unsafe(no_mangle)]
pub extern "C" fn vortex_hist_record(base: u32, id: u32, us_lo: u32, us_hi: u32) {
    let us = (us_hi as u64) << 32 | us_lo as u64;
    core_at(base).histogram(hist_id(id)).record(us);
}

#[unsafe(no_mangle)]
pub extern "C" fn vortex_hist_reset(base: u32, id: u32) {
    core_at(base).histogram(hist_id(id)).reset();
}

/// Slots currently in `state` (0 free, 1 queued, 2 running, 3 done, 4 cancelled).
#[unsafe(no_mangle)]
pub extern "C" fn vortex_count_state(base: u32, state: u32) -> u32 {
    let s = match state {
        0 => State::Free,
        1 => State::Queued,
        2 => State::Running,
        3 => State::Done,
        4 => State::Cancelled,
        _ => panic!("unknown state code"),
    };
    core_at(base).count_in_state(s)
}
