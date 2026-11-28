//! Sleeping and waking without lost wake-ups.
//!
//! Workers: a parked worker sets its bit in `mask`, issues a SeqCst fence, re-checks for
//! work, then waits on its own futex word. The producer publishes work, issues a SeqCst
//! fence, then reads `mask`: either it sees the bit, or the worker's re-check sees the
//! work. The fences (not merely SeqCst accesses) carry this store-then-load ordering;
//! that is also the form loom can verify.
//! Whoever clears a parked bit owns that wake; the producer wakes the lowest parked
//! worker, so idle workers are preferred in index order.
//!
//! Main thread: it never blocks. It arms `main_waiting` and waits with
//! `Atomics.waitAsync` on the completion sequence; a worker that completes a task and
//! sees the flag armed disarms it and notifies once.

use crate::futex::Futex;
use crate::sync::{AtomicU32, Ordering, fence};

pub struct Parking<'a> {
    pub(crate) mask: &'a [AtomicU32],
    pub(crate) words: &'a [AtomicU32],
}

impl<'a> Parking<'a> {
    /// Worker. Sleeps unless `has_work` turns true after the bit is visible.
    pub fn park(&self, worker: u32, futex: &impl Futex, has_work: impl Fn() -> bool) {
        let w = worker as usize;
        let ticket = self.words[w].load(Ordering::SeqCst);
        self.set(w);
        fence(Ordering::SeqCst);
        if !has_work() {
            futex.wait(&self.words[w], ticket);
        }
        // Withdraw the bit unless a producer already took it (its wake is then spent).
        self.clear(w);
    }

    /// `park` that first waits at most `timeout_us`, then without limit; true if that
    /// first wait timed out (the wake came later than `timeout_us`, or never yet).
    pub fn park_timed(
        &self,
        worker: u32,
        futex: &impl Futex,
        timeout_us: u32,
        has_work: impl Fn() -> bool,
    ) -> bool {
        let w = worker as usize;
        let ticket = self.words[w].load(Ordering::SeqCst);
        self.set(w);
        fence(Ordering::SeqCst);
        let mut timed_out = false;
        if !has_work() {
            timed_out = futex.wait_timeout(&self.words[w], ticket, timeout_us);
            if timed_out && !has_work() {
                futex.wait(&self.words[w], ticket);
            }
        }
        self.clear(w);
        timed_out
    }

    /// Producer, after publishing work. Wakes one parked worker; false if none was parked.
    pub fn wake_one(&self, futex: &impl Futex) -> bool {
        fence(Ordering::SeqCst);
        for (mi, mask) in self.mask.iter().enumerate() {
            let mut m = mask.load(Ordering::SeqCst);
            while m != 0 {
                let bit = m.isolate_lowest_one();
                if mask.fetch_and(!bit, Ordering::SeqCst) & bit != 0 {
                    let w = mi * 32 + bit.trailing_zeros() as usize;
                    self.words[w].fetch_add(crate::futex::WAKE_STEP, Ordering::SeqCst);
                    futex.wake(&self.words[w], 1);
                    return true;
                }
                m = mask.load(Ordering::SeqCst);
            }
        }
        false
    }

    /// Worker, non-blocking form of `park` for a thread that must keep its event loop
    /// running: returns the value to wait on with `Atomics.waitAsync(words[worker], v)`,
    /// or `None` (bit withdrawn) when `has_work` is already true. After the wait
    /// resolves the worker calls `withdraw`.
    pub fn prepare(&self, worker: u32, has_work: impl Fn() -> bool) -> Option<u32> {
        let w = worker as usize;
        let ticket = self.words[w].load(Ordering::SeqCst);
        self.set(w);
        fence(Ordering::SeqCst);
        if has_work() {
            self.clear(w);
            return None;
        }
        Some(ticket)
    }

    /// Worker, after an asynchronous wait from `prepare` resolved.
    pub fn withdraw(&self, worker: u32) {
        self.clear(worker as usize);
    }

    /// Producer, after giving `worker` work through its inbox. Wakes it only if it is
    /// parked; false otherwise (it will find the work before it parks).
    pub fn wake(&self, worker: u32, futex: &impl Futex) -> bool {
        fence(Ordering::SeqCst);
        let w = worker as usize;
        if !self.is_parked(worker) || !self.clear(w) {
            return false;
        }
        self.words[w].fetch_add(crate::futex::WAKE_STEP, Ordering::SeqCst);
        futex.wake(&self.words[w], 1);
        true
    }

    /// Byte address of `worker`'s futex word, for `Atomics.waitAsync` in the shim.
    pub fn word(&self, worker: u32) -> &AtomicU32 {
        &self.words[worker as usize]
    }

    /// Main thread, when a worker is gone: a dead worker must not absorb future wakes.
    pub fn forget(&self, worker: u32) {
        self.clear(worker as usize);
    }

    pub fn is_parked(&self, worker: u32) -> bool {
        let w = worker as usize;
        self.mask[w / 32].load(Ordering::SeqCst) & (1 << (w % 32)) != 0
    }

    fn set(&self, w: usize) {
        self.mask[w / 32].fetch_or(1 << (w % 32), Ordering::SeqCst);
    }

    fn clear(&self, w: usize) -> bool {
        self.mask[w / 32].fetch_and(!(1 << (w % 32)), Ordering::SeqCst) & (1 << (w % 32)) != 0
    }
}

pub struct MainWaiter<'a> {
    pub(crate) waiting: &'a AtomicU32,
}

impl<'a> MainWaiter<'a> {
    /// Main thread. Returns the value to pass to `Atomics.waitAsync(seq, value)`, or
    /// `None` if completions are already pending (drain instead of waiting).
    pub fn arm(&self, seq: &AtomicU32, any_pending: impl Fn() -> bool) -> Option<u32> {
        let expected = seq.load(Ordering::SeqCst);
        self.waiting.store(1, Ordering::SeqCst);
        fence(Ordering::SeqCst);
        if any_pending() {
            self.waiting.store(0, Ordering::SeqCst);
            return None;
        }
        Some(expected)
    }

    /// Worker, after `DoneSet::mark`.
    /// True if the main thread was armed and this call woke it.
    ///
    /// `seq` advances only here, after the swap: a completion the main thread drained
    /// before it armed can then never leave the armed main thread waiting on a value
    /// that already includes that completion's advance (the wake would be spent).
    pub fn notify(&self, seq: &AtomicU32, futex: &impl Futex) -> bool {
        fence(Ordering::SeqCst);
        if self.waiting.load(Ordering::SeqCst) != 0 && self.waiting.swap(0, Ordering::SeqCst) != 0 {
            seq.fetch_add(crate::futex::WAKE_STEP, Ordering::SeqCst);
            futex.wake(seq, 1);
            return true;
        }
        false
    }

    pub fn is_armed(&self) -> bool {
        self.waiting.load(Ordering::SeqCst) != 0
    }
}
