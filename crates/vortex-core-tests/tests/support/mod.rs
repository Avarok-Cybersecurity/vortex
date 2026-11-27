//! Shared test scaffolding: an owned region, a blocking futex, and clocks.
#![allow(dead_code)]

use vortex_core::clock::Clock;
use vortex_core::futex::Futex;
use vortex_core::layout::{Config, Layout};
use vortex_core::pool::Core;
use vortex_core::sync::{AtomicU32, AtomicU64, Ordering};

#[cfg(loom)]
use loom::sync::{Condvar, Mutex};
#[cfg(not(loom))]
use std::sync::{Condvar, Mutex};

pub struct Region {
    pub layout: Layout,
    w32: Vec<AtomicU32>,
    w64: Vec<AtomicU64>,
}

impl Region {
    pub fn new(config: Config) -> Region {
        let layout = Layout::new(config).expect("valid test config");
        let w32 = (0..layout.w32_len()).map(|_| AtomicU32::new(0)).collect();
        let w64 = (0..layout.w64_len()).map(|_| AtomicU64::new(0)).collect();
        Region { layout, w32, w64 }
    }

    pub fn core(&self) -> Core<'_> {
        Core::new(self.layout, &self.w32, &self.w64)
    }
}

/// Test shape: every value is stated here, deliberately small so models stay tractable.
pub fn config(slots: u32, workers: u32) -> Config {
    Config {
        slots,
        workers,
        worker_histograms: false,
        spin_cap_us: 0,
        slot_bytes: 8,
    }
}

/// A real blocking futex (mutex + condvar), so a lost wake-up shows up as a deadlock
/// (loom reports it; natively the stress test would hang and hit the harness limit).
pub struct BlockingFutex {
    lock: Mutex<()>,
    cv: Condvar,
}

impl BlockingFutex {
    pub fn new() -> BlockingFutex {
        BlockingFutex {
            lock: Mutex::new(()),
            cv: Condvar::new(),
        }
    }
}

impl Futex for BlockingFutex {
    fn wait(&self, word: &AtomicU32, expected: u32) {
        let guard = self.lock.lock().unwrap();
        if word.load(Ordering::SeqCst) == expected {
            let _woken = self.cv.wait(guard).unwrap();
        }
    }

    /// Natively a real timed wait. Loom has no time, so there it waits like `wait` and
    /// never reports a timeout: the models run with `spin_cap_us: 0`, which never asks
    /// for a timed wait.
    fn wait_timeout(&self, word: &AtomicU32, expected: u32, timeout_us: u32) -> bool {
        let guard = self.lock.lock().unwrap();
        if word.load(Ordering::SeqCst) != expected {
            return false;
        }
        #[cfg(not(loom))]
        {
            let timeout = std::time::Duration::from_micros(timeout_us as u64);
            self.cv.wait_timeout(guard, timeout).unwrap().1.timed_out()
        }
        #[cfg(loom)]
        {
            let _ = timeout_us;
            let _woken = self.cv.wait(guard).unwrap();
            false
        }
    }

    fn wake(&self, _word: &AtomicU32, _count: u32) {
        let _guard = self.lock.lock().unwrap();
        self.cv.notify_all();
    }
}

/// Monotonic fake clock: every reading advances by one microsecond.
pub struct TickClock(AtomicU64);

impl TickClock {
    pub fn new() -> TickClock {
        TickClock(AtomicU64::new(0))
    }
}

impl Clock for TickClock {
    fn now_us(&self) -> u64 {
        self.0.fetch_add(1, Ordering::Relaxed)
    }
}
