//! An owned region, and a futex that never blocks: each target is one thread.

use vortex_core::futex::Futex;
use vortex_core::layout::{Config, Layout};
use vortex_core::pool::Core;
use vortex_core::sync::{AtomicU32, AtomicU64};

pub struct NoWait;

impl Futex for NoWait {
    fn wait(&self, _: &AtomicU32, _: u32) {}
    fn wait_timeout(&self, _: &AtomicU32, _: u32, _: u32) -> bool {
        true
    }
    fn wake(&self, _: &AtomicU32, _: u32) {}
}

/// Runs `test` on a fresh region of this size.
pub fn with_core(slots: u32, workers: u32, test: impl FnOnce(&Core)) {
    let config = Config {
        slots,
        workers,
        worker_histograms: true,
        spin_cap_us: 0,
        slot_bytes: 8,
    };
    let layout = Layout::new(config).expect("a valid size");
    let w32: Vec<AtomicU32> = (0..layout.w32_len()).map(|_| AtomicU32::new(0)).collect();
    let w64: Vec<AtomicU64> = (0..layout.w64_len()).map(|_| AtomicU64::new(0)).collect();
    let core = Core::new(layout, &w32, &w64);
    core.init();
    test(&core);
}
