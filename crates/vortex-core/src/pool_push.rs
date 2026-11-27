//! Push mode: the main thread chooses the worker for each task (piscina's balancer),
//! hands it the slot directly and wakes only that worker. Completion, recovery and
//! histograms are shared with pull mode (`pool.rs`).

use crate::clock::Clock;
use crate::futex::Futex;
use crate::pool::Core;
use crate::slot::Ticket;

impl<'a> Core<'a> {
    /// Main thread. `ticket` comes from `reserve` and its payload is already written.
    pub fn assign(&self, ticket: Ticket, worker: u32, flags: u32, futex: &impl Futex) {
        self.slots.assign(ticket, worker, flags);
        self.inboxes.push(worker, ticket);
        self.parking.wake(worker, futex);
    }

    /// Worker: the next task handed to it, oldest first.
    pub fn next_assigned(&self, worker: u32) -> Option<Ticket> {
        self.inboxes.pop(worker)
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
    ) -> bool {
        self.complete(worker, ticket, run_us, futex)
    }

    /// Worker with nothing in flight: spin, then block until its inbox may hold work.
    pub fn idle_wait_assigned(&self, worker: u32, futex: &impl Futex, clock: &impl Clock) {
        self.idle_wait_until(worker, futex, clock, || self.inboxes.has_work(worker));
    }

    /// Worker that must not block (see `Parking::prepare`).
    pub fn prepare_wait_assigned(&self, worker: u32) -> Option<u32> {
        self.parking
            .prepare(worker, || self.inboxes.has_work(worker))
    }
}
