//! Push prefetch on the slot word: a staged task is owned by one worker's inbox but not
//! yet running. The worker claims it and the main thread withdraws it with
//! compare-and-swaps on the same word, so exactly one of them wins and a task can never
//! both run and be handed to another worker.

use crate::slot::{SlotTable, State, Ticket, Word};
use crate::sync::Ordering;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Unstage {
    /// Taken back before the worker claimed it. Its ticket may still be in the worker's
    /// inbox, so the slot stays taken until `Core::reclaim` releases it.
    Withdrawn,
    /// The worker claimed it first (it is running or finished).
    Started,
}

impl<'a> SlotTable<'a> {
    /// Main thread: stages a just-allocated slot for `worker`. Flags are written before
    /// the state, as in `publish`.
    pub fn stage(&self, ticket: Ticket, worker: u32, flags: u32) {
        let slot = ticket.slot() as usize;
        self.flags[slot].store(flags, Ordering::Relaxed);
        let word = Word::new(ticket.generation(), worker, State::Staged);
        self.states[slot].store(word.0, Ordering::Release);
    }

    /// Worker: Staged -> Running. False if the main thread withdrew it first.
    pub fn claim_staged(&self, ticket: Ticket, worker: u32) -> bool {
        let staged = Word::new(ticket.generation(), worker, State::Staged);
        let running = Word::new(ticket.generation(), worker, State::Running);
        self.states[ticket.slot() as usize]
            .compare_exchange(staged.0, running.0, Ordering::AcqRel, Ordering::Relaxed)
            .is_ok()
    }

    /// Main thread: Staged -> Cancelled, unless the worker claimed it first.
    pub fn unstage(&self, ticket: Ticket, worker: u32) -> Unstage {
        let staged = Word::new(ticket.generation(), worker, State::Staged);
        let cancelled = Word::new(ticket.generation(), worker, State::Cancelled);
        match self.states[ticket.slot() as usize].compare_exchange(
            staged.0,
            cancelled.0,
            Ordering::AcqRel,
            Ordering::Acquire,
        ) {
            Ok(_) => Unstage::Withdrawn,
            Err(_) => Unstage::Started,
        }
    }
}
