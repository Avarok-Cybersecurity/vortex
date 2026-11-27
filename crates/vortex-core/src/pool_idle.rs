//! Idle workers: adaptive bounded spin, then park. No clock is read: the spin is
//! counted in iterations (the caller calibrates `spins_per_us` once), and the sleep
//! first waits with a timeout of `spin_cap_us`, which tells whether a spin of at most
//! the cap would have caught the wake. On wasm this keeps the idle path free of
//! imported calls.

use crate::futex::Futex;
use crate::pool::Core;
use crate::sync::Ordering;

impl<'a> Core<'a> {
    /// Idle worker (pull mode): spins up to its budget, then parks. Returns when work
    /// may be available (or spuriously); the caller retries `take`.
    pub fn idle_wait(&self, worker: u32, futex: &impl Futex, spins_per_us: u32) {
        self.idle_wait_until(worker, futex, spins_per_us, || !self.dispatch.is_empty());
    }

    /// `idle_wait` with the source of work supplied (shared ring or the worker's inbox).
    ///
    /// The budget (µs) tracks the observed gap between tasks: work found while spinning
    /// doubles it (up to `spin_cap_us`); a sleep woken within the cap sets it to the cap
    /// (a spin would have caught it); a sleep that outlasts the cap halves it, so it
    /// decays to zero while the pool is idle. `spin_cap_us == 0` disables spinning.
    pub(crate) fn idle_wait_until(
        &self,
        worker: u32,
        futex: &impl Futex,
        spins_per_us: u32,
        has_work: impl Fn() -> bool,
    ) {
        let cap = self.layout.config.spin_cap_us;
        let budget = &self.spin_budget[worker as usize];
        let current = budget.load(Ordering::Relaxed);
        let spins = current as u64 * spins_per_us as u64;
        for _ in 0..spins {
            if has_work() {
                budget.store(current.saturating_mul(2).min(cap), Ordering::Relaxed);
                return;
            }
            crate::sync::spin_hint();
        }
        if cap == 0 {
            self.parking.park(worker, futex, has_work);
            return;
        }
        let timed_out = self.parking.park_timed(worker, futex, cap, has_work);
        let next = if timed_out { current / 2 } else { cap };
        budget.store(next, Ordering::Relaxed);
    }

    /// Calibration: runs the spin's check `iterations` times; returns how many found
    /// work (the caller times the call to derive `spins_per_us`).
    pub fn spin_probe(&self, worker: u32, iterations: u32) -> u32 {
        let mut found = 0;
        for _ in 0..iterations {
            found += self.inboxes.has_work(worker) as u32;
            crate::sync::spin_hint();
        }
        found
    }
}
