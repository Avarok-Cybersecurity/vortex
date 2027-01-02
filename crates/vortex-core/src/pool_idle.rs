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
    pub(crate) fn idle_wait_until(
        &self,
        worker: u32,
        futex: &impl Futex,
        spins_per_us: u32,
        has_work: impl Fn() -> bool,
    ) {
        let spin = |spins: u64| {
            for _ in 0..spins {
                if has_work() {
                    return true;
                }
                crate::sync::spin_hint();
            }
            false
        };
        self.idle_wait_spun(worker, futex, spins_per_us, spin, &has_work);
    }

    /// `idle_wait_until` with the spin supplied as well: `spin(n)` checks for work up to `n`
    /// times and tells whether a check found some.
    ///
    /// The budget (µs) tracks the observed gap between tasks: work found while spinning
    /// doubles it (up to `spin_cap_us`); a sleep woken within the cap sets it to the cap
    /// (a spin would have caught it); a sleep that outlasts the cap halves it, so it
    /// decays to zero while the pool is idle. `spin_cap_us == 0` disables spinning.
    pub(crate) fn idle_wait_spun(
        &self,
        worker: u32,
        futex: &impl Futex,
        spins_per_us: u32,
        spin: impl FnOnce(u64) -> bool,
        has_work: impl Fn() -> bool,
    ) {
        let cap = self.layout.config.spin_cap_us;
        let budget = &self.spin_budget[worker as usize];
        let current = budget.load(Ordering::Relaxed);
        if spin(current as u64 * spins_per_us as u64) {
            budget.store(current.saturating_mul(2).min(cap), Ordering::Relaxed);
            return;
        }
        if cap == 0 {
            self.parking.park(worker, futex, has_work);
            return;
        }
        let timed_out = self.parking.park_timed(worker, futex, cap, has_work);
        let next = if timed_out { current / 2 } else { cap };
        budget.store(next, Ordering::Relaxed);
    }

    /// The idle spin over a worker's inbox: up to `iterations` checks; returns how many
    /// found nothing before one found work (`iterations` if none did). Never inlined: the
    /// idle wait and the probe that times it must run the same compiled loop, or an engine
    /// that optimises functions one by one gives the probe a rate the spin does not have.
    #[inline(never)]
    pub fn spin_assigned(&self, worker: u32, iterations: u64) -> u64 {
        for done in 0..iterations {
            if self.inboxes.has_work(worker) {
                return done;
            }
            crate::sync::spin_hint();
        }
        iterations
    }

    /// Calibration: runs the spin's check up to `iterations` times; returns how many
    /// would have found work (the caller times the call to derive `spins_per_us`). Only
    /// the worker takes from its inbox, so once a check finds work every later one would.
    pub fn spin_probe(&self, worker: u32, iterations: u32) -> u32 {
        iterations - self.spin_assigned(worker, iterations as u64) as u32
    }
}
