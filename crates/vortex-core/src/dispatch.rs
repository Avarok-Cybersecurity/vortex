//! The dispatch queue: one producer (the main thread), many consumers (workers).
//!
//! Unlike a sequence-number ring, a consumer never reserves a cell. It claims a *task*
//! with one CAS on the slot's state word, then helps move `head` forward with a CAS
//! anyone may finish. A consumer that dies at any instruction therefore leaves no
//! half-reserved cell behind: the task is either still queued or visibly owned by the
//! dead worker, and `head` is advanced by the next consumer that looks.
//!
//! Positions are `u32` and wrap; `tail - head` is computed with wrapping arithmetic and
//! never exceeds the ring capacity (a power of two, well below 2^31).

use crate::slot::{Claim, SlotTable, State, Ticket};
use crate::sync::{AtomicU32, Ordering};

pub struct Dispatch<'a> {
    pub(crate) head: &'a AtomicU32,
    pub(crate) tail: &'a AtomicU32,
    pub(crate) ring: &'a [AtomicU32],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pop {
    Claimed(Ticket),
    Empty,
    /// The oldest queued task may not run on this worker now.
    Ineligible,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Full;

impl<'a> Dispatch<'a> {
    fn mask(&self) -> u32 {
        self.ring.len() as u32 - 1
    }

    /// Main thread only. Sequentially consistent so it pairs with a worker that sets its
    /// parked bit and then re-checks for work (see `park`).
    pub fn push(&self, slots: &SlotTable<'_>, ticket: Ticket) -> Result<(), Full> {
        let tail = self.tail.load(Ordering::Relaxed);
        if tail.wrapping_sub(self.head.load(Ordering::Acquire)) as usize >= self.ring.len() {
            self.skip_dead(slots);
            if tail.wrapping_sub(self.head.load(Ordering::Acquire)) as usize >= self.ring.len() {
                return Err(Full);
            }
        }
        self.ring[(tail & self.mask()) as usize].store(ticket.0, Ordering::Relaxed);
        self.tail.store(tail.wrapping_add(1), Ordering::SeqCst);
        Ok(())
    }

    /// Worker. `busy` = the worker already has a task in flight.
    pub fn pop(&self, slots: &SlotTable<'_>, worker: u32, busy: bool) -> Pop {
        loop {
            let head = self.head.load(Ordering::Acquire);
            let tail = self.tail.load(Ordering::Acquire);
            if head == tail {
                return Pop::Empty;
            }
            let ticket = Ticket(self.ring[(head & self.mask()) as usize].load(Ordering::Acquire));
            match slots.try_claim(ticket, worker, busy) {
                Claim::Claimed => {
                    self.advance(head);
                    return Pop::Claimed(ticket);
                }
                Claim::Ineligible => return Pop::Ineligible,
                // Claimed by someone else, cancelled, or a stale read: help and retry.
                Claim::NotQueued => self.advance(head),
            }
        }
    }

    /// True when no position is published beyond `head`. Entries of cancelled tasks
    /// count as work until skipped; a woken worker skips them.
    pub fn is_empty(&self) -> bool {
        self.head.load(Ordering::SeqCst) == self.tail.load(Ordering::SeqCst)
    }

    /// Published positions not yet passed by `head`, including dead entries.
    pub fn len(&self) -> u32 {
        self.tail
            .load(Ordering::Acquire)
            .wrapping_sub(self.head.load(Ordering::Acquire))
    }

    /// Main thread: whether the ring has room for as many entries as there are slots,
    /// passing entries of cancelled tasks at its head if need be. Asked before each slot
    /// is reserved, it leaves room for every task reserved and not yet published.
    pub fn has_room(&self, slots: &SlotTable<'_>) -> bool {
        let limit = self.ring.len() - slots.len();
        if self.len() as usize <= limit {
            return true;
        }
        self.skip_dead(slots);
        self.len() as usize <= limit
    }

    /// Main thread: move `head` past entries whose task is no longer queued.
    pub fn skip_dead(&self, slots: &SlotTable<'_>) {
        loop {
            let head = self.head.load(Ordering::Acquire);
            if head == self.tail.load(Ordering::Acquire) {
                return;
            }
            let ticket = Ticket(self.ring[(head & self.mask()) as usize].load(Ordering::Acquire));
            let word = slots.word(ticket.slot());
            if word.generation() == ticket.generation() && word.state() == State::Queued {
                return;
            }
            self.advance(head);
        }
    }

    fn advance(&self, from: u32) {
        let _ = self.head.compare_exchange(
            from,
            from.wrapping_add(1),
            Ordering::AcqRel,
            Ordering::Relaxed,
        );
    }
}
