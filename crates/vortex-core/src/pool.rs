//! The pool core: views over the shared region and the operations each side performs.
//! Time is always passed in (`now_us`, microseconds since the pool's epoch); the core
//! reads no clock and performs no I/O.

use crate::clock::Clock;
use crate::dispatch::{Dispatch, Pop};
use crate::done::DoneSet;
use crate::freelist::FreeList;
use crate::futex::Futex;
use crate::layout::{Layout, Span, hdr};
use crate::park::{MainWaiter, Parking};
use crate::slot::{CancelOutcome, SlotTable, State, Ticket};

pub use crate::pool_stats::HistId;
use crate::sync::{AtomicU32, AtomicU64, Ordering};

pub struct Core<'a> {
    pub layout: Layout,
    pub slots: SlotTable<'a>,
    pub free: FreeList<'a>,
    pub dispatch: Dispatch<'a>,
    pub done: DoneSet<'a>,
    pub parking: Parking<'a>,
    pub main_waiter: MainWaiter<'a>,
    spin_budget: &'a [AtomicU32],
    created_us: &'a [AtomicU64],
    pub(crate) histograms: &'a [AtomicU64],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SubmitError {
    /// Every slot is in use; the task stays in the caller's pending queue.
    NoSlot,
}

fn span<T>(words: &[T], s: Span) -> &[T] {
    &words[s.start..s.start + s.len]
}

impl<'a> Core<'a> {
    /// Builds the views. `w32`/`w64` must be exactly `layout.w32_len()`/`w64_len()` long.
    pub fn new(layout: Layout, w32: &'a [AtomicU32], w64: &'a [AtomicU64]) -> Core<'a> {
        assert_eq!(
            w32.len(),
            layout.w32_len(),
            "w32 region size does not match layout"
        );
        assert_eq!(
            w64.len(),
            layout.w64_len(),
            "w64 region size does not match layout"
        );
        let header = span(w32, layout.header);
        Core {
            layout,
            slots: SlotTable {
                states: span(w32, layout.states),
                flags: span(w32, layout.flags),
            },
            free: FreeList {
                top: &header[hdr::FREE_TOP],
                items: span(w32, layout.free_items),
            },
            dispatch: Dispatch {
                head: &header[hdr::HEAD],
                tail: &header[hdr::TAIL],
                ring: span(w32, layout.ring),
            },
            done: DoneSet {
                words: span(w32, layout.done_words),
                summary: span(w32, layout.done_summary),
                seq: &header[hdr::DONE_SEQ],
            },
            parking: Parking {
                mask: span(w32, layout.park_mask),
                words: span(w32, layout.park_words),
            },
            main_waiter: MainWaiter {
                waiting: &header[hdr::MAIN_WAITING],
            },
            spin_budget: span(w32, layout.spin_budget),
            created_us: span(w64, layout.created_us),
            histograms: span(w64, layout.histograms),
        }
    }

    /// Main thread, once, on zeroed memory, before any worker attaches.
    pub fn init(&self) {
        self.free.init();
        for i in 0..self.histogram_count() {
            self.histogram_at(i).reset();
        }
    }

    // ---- main thread ----

    /// Publishes a task whose payload the caller has written (or will write before any
    /// worker can claim it: see `reserve`/`publish`).
    pub fn reserve(&self) -> Result<Ticket, SubmitError> {
        self.free.allocate(&self.slots).ok_or(SubmitError::NoSlot)
    }

    /// Makes a reserved task claimable and wakes a parked worker if there is one.
    pub fn publish(&self, ticket: Ticket, flags: u32, now_us: u64, futex: &impl Futex) {
        self.created_us[ticket.slot() as usize].store(now_us, Ordering::Relaxed);
        self.slots.publish(ticket, flags);
        if self.dispatch.push(&self.slots, ticket).is_err() {
            unreachable!("ring capacity is twice the slot count and dead entries are skipped");
        }
        self.parking.wake_one(futex);
    }

    /// Aborts a task. A queued task is cancelled in place and its slot released; a
    /// running one reports its worker, which the caller terminates (piscina semantics).
    pub fn cancel(&self, ticket: Ticket) -> CancelOutcome {
        let outcome = self.slots.cancel(ticket);
        if outcome == CancelOutcome::Cancelled {
            self.free.release(&self.slots, ticket);
        }
        outcome
    }

    /// Delivers every completed task to `f`; the caller then calls `release`.
    pub fn drain(&self, mut f: impl FnMut(Ticket)) -> u32 {
        self.done.drain(|slot| {
            let w = self.slots.word(slot);
            assert!(
                w.state() == State::Done,
                "completion bit for a slot that is not done"
            );
            f(Ticket::new(slot, w.generation()));
        })
    }

    pub fn release(&self, ticket: Ticket) {
        self.free.release(&self.slots, ticket);
    }

    /// Main thread, after a worker's `'exit'`: reports every slot it owned (`Running`:
    /// lost; `Done`: result complete but not yet delivered), forgets its parked bit,
    /// and passes any queued work to another parked worker.
    pub fn recover(&self, worker: u32, futex: &impl Futex, mut f: impl FnMut(Ticket, State)) {
        self.parking.forget(worker);
        for slot in 0..self.slots.len() as u16 {
            let w = self.slots.word(slot);
            if w.worker() == worker && matches!(w.state(), State::Running | State::Done) {
                f(Ticket::new(slot, w.generation()), w.state());
            }
        }
        if !self.dispatch.is_empty() {
            self.parking.wake_one(futex);
        }
    }

    /// See `MainWaiter::arm`.
    pub fn arm_main_wait(&self) -> Option<u32> {
        self.main_waiter
            .arm(self.done.seq(), || self.done.any_pending())
    }

    // ---- worker ----

    /// Claims the oldest eligible task and records its wait time.
    pub fn take(&self, worker: u32, busy: bool, now_us: u64) -> Pop {
        let pop = self.dispatch.pop(&self.slots, worker, busy);
        if let Pop::Claimed(t) = pop {
            let created = self.created_us[t.slot() as usize].load(Ordering::Relaxed);
            self.histogram(HistId::WaitTime)
                .record(now_us.saturating_sub(created));
        }
        pop
    }

    /// Publishes a finished task (result already written) and records its run time.
    pub fn finish(&self, worker: u32, ticket: Ticket, run_us: u64, futex: &impl Futex) {
        assert!(
            self.slots.complete(ticket, worker),
            "finished a task this worker does not own"
        );
        self.histogram(HistId::RunTime).record(run_us);
        if self.layout.config.worker_histograms {
            self.histogram(HistId::Worker(worker)).record(run_us);
        }
        self.done.mark(ticket.slot());
        self.main_waiter.notify(self.done.seq(), futex);
    }

    /// Idle worker: spins up to its budget, then parks. Returns when work may be
    /// available (or spuriously); the caller retries `take`.
    ///
    /// The budget tracks the observed gap between tasks: work found while spinning
    /// grows it; after a sleep it becomes twice the slept time when that was under
    /// `spin_cap_us` (a spin would have caught it), otherwise it halves, so it decays to
    /// zero while the pool is idle. `spin_cap_us == 0` disables spinning.
    pub fn idle_wait(&self, worker: u32, futex: &impl Futex, clock: &impl Clock) {
        let cap = self.layout.config.spin_cap_us as u64;
        let budget = &self.spin_budget[worker as usize];
        let current = budget.load(Ordering::Relaxed) as u64;
        let start = clock.now_us();
        while clock.now_us().saturating_sub(start) < current {
            if !self.dispatch.is_empty() {
                budget.store(current.saturating_mul(2).min(cap) as u32, Ordering::Relaxed);
                return;
            }
            crate::sync::spin_hint();
        }
        let before = clock.now_us();
        self.parking
            .park(worker, futex, || !self.dispatch.is_empty());
        let slept = clock.now_us().saturating_sub(before);
        let next = if slept < cap {
            slept.saturating_mul(2).clamp(1, cap)
        } else {
            current / 2
        };
        budget.store(next as u32, Ordering::Relaxed);
    }
}
