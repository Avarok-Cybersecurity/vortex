//! Push mode: the main thread chooses the worker for each task (piscina's balancer),
//! hands it the slot directly and wakes only that worker. Completion, recovery and
//! histograms are shared with pull mode (`pool.rs`).

use crate::dispatch::Pop;
use crate::futex::Futex;
use crate::pool::{Completion, Core};
use crate::slot::{State, Ticket, Word};
use crate::slot_stage::Unstage;

impl<'a> Core<'a> {
    /// Main thread. `ticket` comes from `reserve` and its payload is already written.
    pub fn assign(&self, ticket: Ticket, worker: u32, flags: u32, futex: &impl Futex) {
        self.slots.assign(ticket, worker, flags);
        self.inboxes.push(worker, ticket);
        self.parking.wake(worker, futex);
    }

    /// Main thread: hands a reserved, written slot to a busy `worker` ahead of time (see
    /// `slot_stage`). It is woken in case it went idle since the caller looked.
    pub fn stage(&self, ticket: Ticket, worker: u32, flags: u32, futex: &impl Futex) {
        self.slots.stage(ticket, worker, flags);
        self.inboxes.push(worker, ticket);
        self.parking.wake(worker, futex);
    }

    /// Main thread: takes back a staged task. On `Withdrawn` the slot is still taken: see
    /// `reclaim`.
    pub fn unstage(&self, ticket: Ticket, worker: u32) -> Unstage {
        self.slots.unstage(ticket, worker)
    }

    /// Main thread: releases the slot of a withdrawn task once `worker` has passed its
    /// ticket; false while the ticket is still in the inbox. Every ticket in an inbox
    /// therefore holds a slot of its own, and an inbox has room for all slots.
    pub fn reclaim(&self, ticket: Ticket, worker: u32) -> bool {
        let withdrawn = Word::new(ticket.generation(), worker, State::Cancelled);
        assert!(
            self.slots.word(ticket.slot()) == withdrawn,
            "reclaimed a task that was not withdrawn"
        );
        if self.inboxes.holds(worker, ticket) {
            return false;
        }
        self.free.release(&self.slots, ticket);
        true
    }

    /// Worker: the next task handed to it, oldest first. A staged task is claimed only
    /// when `busy` is false (it waits behind the one in flight); a withdrawn or recycled
    /// entry is skipped.
    pub fn next_assigned(&self, worker: u32, busy: bool) -> Pop {
        while let Some(ticket) = self.inboxes.peek(worker) {
            let word = self.slots.word(ticket.slot());
            let current = word.generation() == ticket.generation();
            if current && word.state() == State::Staged && word.worker() == worker {
                if busy {
                    return Pop::Ineligible;
                }
                self.inboxes.pop(worker);
                if self.slots.claim_staged(ticket, worker) {
                    return Pop::Claimed(ticket);
                }
                continue;
            }
            self.inboxes.pop(worker);
            if current && word.state() == State::Running && word.worker() == worker {
                return Pop::Claimed(ticket);
            }
        }
        Pop::Empty
    }

    /// Worker: publishes an assigned task's result. The pool run-time histogram is
    /// recorded by the main thread in this mode (piscina measures dispatch to
    /// settlement), so only the worker's own histogram is recorded here.
    pub fn finish_assigned(
        &self,
        worker: u32,
        ticket: Ticket,
        run_us: u64,
        futex: &impl Futex,
    ) -> Completion {
        self.complete(worker, ticket, run_us, futex)
    }

    /// Worker with nothing in flight: spin, then block until its inbox may hold work.
    pub fn idle_wait_assigned(&self, worker: u32, futex: &impl Futex, spins_per_us: u32) {
        self.idle_wait_spun(
            worker,
            futex,
            spins_per_us,
            |spins| self.spin_assigned(worker, spins) < spins,
            || self.inboxes.has_work(worker),
        );
    }

    /// Worker that must not block (see `Parking::prepare`).
    pub fn prepare_wait_assigned(&self, worker: u32) -> Option<u32> {
        self.parking
            .prepare(worker, || self.inboxes.has_work(worker))
    }
}
