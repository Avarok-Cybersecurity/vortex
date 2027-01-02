//! Per-worker inboxes: one single-producer (main thread), single-consumer (that worker)
//! ring of tickets each. Used when the main thread chooses the worker for a task
//! (piscina's balancer, default or custom).
//!
//! A slot is not free while its ticket is in a ring (a withdrawn task keeps its slot until
//! `Core::reclaim` finds the ticket gone), so the tickets in all rings are of different
//! slots, and with `capacity >= slots` a push never finds its ring full. A worker that
//! dies leaves its ring
//! behind; the main thread resets it in `Core::recover`, after the worker's exit, before
//! the index is reused.

use crate::slot::Ticket;
use crate::sync::{AtomicU32, Ordering};

pub struct Inboxes<'a> {
    pub(crate) heads: &'a [AtomicU32],
    pub(crate) tails: &'a [AtomicU32],
    pub(crate) cells: &'a [AtomicU32],
    pub(crate) capacity: u32,
}

impl<'a> Inboxes<'a> {
    fn cell(&self, worker: u32, index: u32) -> &AtomicU32 {
        let base = worker as usize * self.capacity as usize;
        &self.cells[base + (index & (self.capacity - 1)) as usize]
    }

    /// Main thread. The cell is written before the tail that publishes it (release),
    /// and the caller's wake protocol follows with a SeqCst fence.
    pub fn push(&self, worker: u32, ticket: Ticket) {
        let w = worker as usize;
        let tail = self.tails[w].load(Ordering::Relaxed);
        let head = self.heads[w].load(Ordering::Acquire);
        assert!(
            tail.wrapping_sub(head) < self.capacity,
            "inbox full: more tickets than slots"
        );
        self.cell(worker, tail).store(ticket.0, Ordering::Relaxed);
        self.tails[w].store(tail.wrapping_add(1), Ordering::SeqCst);
    }

    /// The owning worker. `None` when the ring is empty.
    pub fn pop(&self, worker: u32) -> Option<Ticket> {
        let w = worker as usize;
        let head = self.heads[w].load(Ordering::Relaxed);
        if head == self.tails[w].load(Ordering::SeqCst) {
            return None;
        }
        let ticket = Ticket(self.cell(worker, head).load(Ordering::Relaxed));
        self.heads[w].store(head.wrapping_add(1), Ordering::Release);
        Some(ticket)
    }

    /// The owning worker: the oldest ticket, left in place.
    pub fn peek(&self, worker: u32) -> Option<Ticket> {
        let w = worker as usize;
        let head = self.heads[w].load(Ordering::Relaxed);
        if head == self.tails[w].load(Ordering::SeqCst) {
            return None;
        }
        Some(Ticket(self.cell(worker, head).load(Ordering::Relaxed)))
    }

    /// Main thread: whether `ticket` is still in `worker`'s ring. Only the main thread
    /// writes cells, and the owner only moves the head forward, so once this is false it
    /// stays false until the ticket is pushed again.
    pub fn holds(&self, worker: u32, ticket: Ticket) -> bool {
        let w = worker as usize;
        let tail = self.tails[w].load(Ordering::Relaxed);
        let mut at = self.heads[w].load(Ordering::Acquire);
        while at != tail {
            if self.cell(worker, at).load(Ordering::Relaxed) == ticket.0 {
                return true;
            }
            at = at.wrapping_add(1);
        }
        false
    }

    pub fn has_work(&self, worker: u32) -> bool {
        let w = worker as usize;
        self.heads[w].load(Ordering::SeqCst) != self.tails[w].load(Ordering::SeqCst)
    }

    /// Main thread, after the owner's exit: drop whatever it never popped.
    pub fn reset(&self, worker: u32) {
        let w = worker as usize;
        let tail = self.tails[w].load(Ordering::Relaxed);
        self.heads[w].store(tail, Ordering::SeqCst);
    }
}
