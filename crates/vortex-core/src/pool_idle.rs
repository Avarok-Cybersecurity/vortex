//! Idle workers: adaptive bounded spin, then park.

use crate::clock::Clock;
use crate::futex::Futex;
use crate::pool::Core;
use crate::sync::Ordering;

/// Spin iterations between clock reads. A clock read can cost far more than a check for
/// work (on wasm it is an import call into the host), so the budget is checked every
/// `CLOCK_STRIDE` iterations; the overshoot is at most that many checks.
const CLOCK_STRIDE: u32 = 64;

impl<'a> Core<'a> {
    /// Idle worker: spins up to its budget, then parks. Returns when work may be
    /// available (or spuriously); the caller retries `take`.
    ///
    /// The budget tracks the observed gap between tasks: work found while spinning
    /// grows it; after a sleep it becomes twice the slept time when that was under
    /// `spin_cap_us` (a spin would have caught it), otherwise it halves, so it decays to
    /// zero while the pool is idle. `spin_cap_us == 0` disables spinning.
    pub fn idle_wait(&self, worker: u32, futex: &impl Futex, clock: &impl Clock) {
        self.idle_wait_until(worker, futex, clock, || !self.dispatch.is_empty());
    }

    /// `idle_wait` with the source of work supplied (shared ring or the worker's inbox).
    pub(crate) fn idle_wait_until(
        &self,
        worker: u32,
        futex: &impl Futex,
        clock: &impl Clock,
        has_work: impl Fn() -> bool,
    ) {
        let cap = self.layout.config.spin_cap_us as u64;
        let budget = &self.spin_budget[worker as usize];
        let current = budget.load(Ordering::Relaxed) as u64;
        if current > 0 {
            let start = clock.now_us();
            let mut spins: u32 = 0;
            loop {
                if has_work() {
                    budget.store(current.saturating_mul(2).min(cap) as u32, Ordering::Relaxed);
                    return;
                }
                crate::sync::spin_hint();
                spins = spins.wrapping_add(1);
                if spins.is_multiple_of(CLOCK_STRIDE)
                    && clock.now_us().saturating_sub(start) >= current
                {
                    break;
                }
            }
        }
        let before = clock.now_us();
        self.parking.park(worker, futex, has_work);
        let slept = clock.now_us().saturating_sub(before);
        let next = if slept < cap {
            slept.saturating_mul(2).clamp(1, cap)
        } else {
            current / 2
        };
        budget.store(next as u32, Ordering::Relaxed);
    }
}
