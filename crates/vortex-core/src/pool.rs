//! The pool core: views over the shared region and the operations each side performs.
//! Time is always passed in (`now_us`, microseconds since the pool's epoch); the core
//! reads no clock and performs no I/O.

use crate::dispatch::{Dispatch, Pop};
use crate::done::DoneSet;
use crate::freelist::FreeList;
use crate::futex::Futex;
use crate::inbox::Inboxes;
use crate::layout::{Layout, Span, hdr};
use crate::park::{MainWaiter, Parking};
use crate::slot::{CancelOutcome, SlotTable, State, Ticket};

pub use crate::pool_stats::HistId;
use crate::sync::{AtomicU32, AtomicU64, Ordering};

/// What a worker's completion did (see `Core::complete`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Completion {
    /// The task was written off: drop the result.
    WrittenOff,
    /// Published. `main_woken`: the main thread was waiting and this woke it.
    Delivered { main_woken: bool },
}

pub struct Core<'a> {
    pub layout: Layout,
    pub slots: SlotTable<'a>,
    pub free: FreeList<'a>,
    pub dispatch: Dispatch<'a>,
    pub done: DoneSet<'a>,
    pub parking: Parking<'a>,
    pub main_waiter: MainWaiter<'a>,
    pub inboxes: Inboxes<'a>,
    pub(crate) spin_budget: &'a [AtomicU32],
    created_us: &'a [AtomicU64],
    pub(crate) histograms: &'a [AtomicU64],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SubmitError {
    /// No slot can be given out now; the task stays in the caller's pending queue.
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
            inboxes: Inboxes {
                heads: span(w32, layout.inbox_heads),
                tails: span(w32, layout.inbox_tails),
                cells: span(w32, layout.inbox_cells),
                capacity: layout.inbox_capacity,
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

    /// A free slot for a task, whose payload the caller writes before `publish`, `assign`
    /// or `stage`. Refused also while entries of cancelled tasks crowd the ring: every
    /// reserved slot has its place there.
    pub fn reserve(&self) -> Result<Ticket, SubmitError> {
        if !self.dispatch.has_room(&self.slots) {
            return Err(SubmitError::NoSlot);
        }
        self.free.allocate(&self.slots).ok_or(SubmitError::NoSlot)
    }

    /// Makes a reserved task claimable and wakes a parked worker if there is one.
    pub fn publish(&self, ticket: Ticket, flags: u32, now_us: u64, futex: &impl Futex) {
        self.created_us[ticket.slot() as usize].store(now_us, Ordering::Relaxed);
        self.slots.publish(ticket, flags);
        if self.dispatch.push(&self.slots, ticket).is_err() {
            unreachable!("reserve leaves room in the ring for every slot");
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
    /// lost; `Done`: result complete but not yet delivered; `Staged`: never claimed;
    /// `Cancelled`: withdrawn, not yet reclaimed), forgets its parked bit, empties its
    /// inbox, and passes any queued work to another parked worker.
    pub fn recover(&self, worker: u32, futex: &impl Futex, mut f: impl FnMut(Ticket, State)) {
        self.parking.forget(worker);
        self.inboxes.reset(worker);
        for slot in 0..self.slots.len() as u16 {
            let w = self.slots.word(slot);
            if w.worker() == worker
                && matches!(
                    w.state(),
                    State::Running | State::Done | State::Staged | State::Cancelled
                )
            {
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

    /// Publishes a finished task (result already written) and records its run time in
    /// the pool histogram and the worker's own. False: the task was written off (see
    /// `SlotTable::complete`); nothing is recorded and the result must be dropped.
    pub fn finish(&self, worker: u32, ticket: Ticket, run_us: u64, futex: &impl Futex) -> bool {
        let accepted = self.complete(worker, ticket, run_us, futex) != Completion::WrittenOff;
        if accepted {
            self.histogram(HistId::RunTime).record(run_us);
        }
        accepted
    }

    /// Marks the slot done, records the worker histogram, notifies the main thread.
    pub(crate) fn complete(
        &self,
        worker: u32,
        ticket: Ticket,
        run_us: u64,
        futex: &impl Futex,
    ) -> Completion {
        if !self.slots.complete(ticket, worker) {
            return Completion::WrittenOff;
        }
        if self.layout.config.worker_histograms {
            self.histogram(HistId::Worker(worker)).record(run_us);
        }
        self.done.mark(ticket.slot());
        let main_woken = self.main_waiter.notify(self.done.seq(), futex);
        Completion::Delivered { main_woken }
    }
}
