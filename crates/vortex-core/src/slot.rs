//! Task slots: a state word per slot is both the task's lifecycle and its ownership
//! record, so a single compare-and-swap claims a task *and* records who holds it. A
//! worker that dies between any two instructions leaves either an unclaimed task or a
//! task visibly owned by it; nothing in between.

use crate::sync::{AtomicU32, Ordering};

pub const MAX_WORKERS: u32 = (1 << 12) - 1;

/// Slot flag: the task carries an abort signal and may only run alone on a worker.
pub const FLAG_ABORTABLE: u32 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Free,
    Queued,
    Running,
    Done,
    Cancelled,
    /// In one worker's inbox ahead of time (push prefetch): the worker may claim it once
    /// it has nothing in flight; until then the main thread may withdraw it.
    Staged,
}

impl State {
    const fn bits(self) -> u32 {
        match self {
            State::Free => 0,
            State::Queued => 1,
            State::Running => 2,
            State::Done => 3,
            State::Cancelled => 4,
            State::Staged => 5,
        }
    }

    fn from_bits(bits: u32) -> State {
        match bits {
            0 => State::Free,
            1 => State::Queued,
            2 => State::Running,
            3 => State::Done,
            4 => State::Cancelled,
            5 => State::Staged,
            _ => panic!("corrupt slot state word"),
        }
    }
}

/// `[generation:16][worker:12][state:4]`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Word(pub(crate) u32);

impl Word {
    pub const fn new(generation: u16, worker: u32, state: State) -> Word {
        Word(((generation as u32) << 16) | ((worker & MAX_WORKERS) << 4) | state.bits())
    }

    pub const fn generation(self) -> u16 {
        (self.0 >> 16) as u16
    }

    pub const fn worker(self) -> u32 {
        (self.0 >> 4) & MAX_WORKERS
    }

    pub fn state(self) -> State {
        State::from_bits(self.0 & 0xF)
    }
}

/// A published task: `[generation:16][slot:16]`. The generation makes an entry left
/// behind by a cancelled or recycled slot harmless.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Ticket(pub u32);

impl Ticket {
    pub const fn new(slot: u16, generation: u16) -> Ticket {
        Ticket(((generation as u32) << 16) | slot as u32)
    }

    pub const fn slot(self) -> u16 {
        self.0 as u16
    }

    pub const fn generation(self) -> u16 {
        (self.0 >> 16) as u16
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Claim {
    Claimed,
    /// Queued, but this worker may not take it now (abortable task, worker busy).
    Ineligible,
    /// Not queued under this generation: already claimed, cancelled or recycled.
    NotQueued,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CancelOutcome {
    Cancelled,
    Running { worker: u32 },
    Finished,
}

pub struct SlotTable<'a> {
    pub(crate) states: &'a [AtomicU32],
    pub(crate) flags: &'a [AtomicU32],
}

impl<'a> SlotTable<'a> {
    pub fn word(&self, slot: u16) -> Word {
        Word(self.states[slot as usize].load(Ordering::Acquire))
    }

    /// Main thread. Flags are written before the state so a worker that observes
    /// `Queued` (acquire) also observes the flags.
    pub fn publish(&self, ticket: Ticket, flags: u32) {
        let slot = ticket.slot() as usize;
        self.flags[slot].store(flags, Ordering::Relaxed);
        let word = Word::new(ticket.generation(), 0, State::Queued);
        self.states[slot].store(word.0, Ordering::Release);
    }

    /// Main thread: hands a just-allocated slot straight to `worker` (push mode), so it
    /// never passes through `Queued`. Flags are written before the state, as in `publish`.
    pub fn assign(&self, ticket: Ticket, worker: u32, flags: u32) {
        let slot = ticket.slot() as usize;
        self.flags[slot].store(flags, Ordering::Relaxed);
        let word = Word::new(ticket.generation(), worker, State::Running);
        self.states[slot].store(word.0, Ordering::Release);
    }

    /// Worker. `busy` = the worker already has a task in flight.
    pub fn try_claim(&self, ticket: Ticket, worker: u32, busy: bool) -> Claim {
        let slot = ticket.slot() as usize;
        let current = Word(self.states[slot].load(Ordering::Acquire));
        if current.generation() != ticket.generation() || current.state() != State::Queued {
            return Claim::NotQueued;
        }
        if busy && self.flags[slot].load(Ordering::Relaxed) & FLAG_ABORTABLE != 0 {
            return Claim::Ineligible;
        }
        let running = Word::new(ticket.generation(), worker, State::Running);
        match self.states[slot].compare_exchange(
            current.0,
            running.0,
            Ordering::AcqRel,
            Ordering::Acquire,
        ) {
            Ok(_) => Claim::Claimed,
            Err(_) => Claim::NotQueued,
        }
    }

    /// Worker, after writing the result. Returns false if the slot is no longer running
    /// on this worker under this generation: the main thread has written the worker off
    /// (it is being terminated) and the result must be dropped.
    pub fn complete(&self, ticket: Ticket, worker: u32) -> bool {
        let running = Word::new(ticket.generation(), worker, State::Running);
        let done = Word::new(ticket.generation(), worker, State::Done);
        self.states[ticket.slot() as usize]
            .compare_exchange(running.0, done.0, Ordering::AcqRel, Ordering::Relaxed)
            .is_ok()
    }

    /// Main thread: abort a task. Only a still-queued task can be cancelled in place.
    pub fn cancel(&self, ticket: Ticket) -> CancelOutcome {
        let slot = ticket.slot() as usize;
        let queued = Word::new(ticket.generation(), 0, State::Queued);
        let cancelled = Word::new(ticket.generation(), 0, State::Cancelled);
        match self.states[slot].compare_exchange(
            queued.0,
            cancelled.0,
            Ordering::AcqRel,
            Ordering::Acquire,
        ) {
            Ok(_) => CancelOutcome::Cancelled,
            Err(actual) => {
                let w = Word(actual);
                match (w.generation() == ticket.generation(), w.state()) {
                    (true, State::Running) => CancelOutcome::Running { worker: w.worker() },
                    _ => CancelOutcome::Finished,
                }
            }
        }
    }

    /// Main thread, via `FreeList::release`.
    pub(crate) fn mark_free(&self, ticket: Ticket) {
        let free = Word::new(ticket.generation(), 0, State::Free);
        self.states[ticket.slot() as usize].store(free.0, Ordering::Release);
    }

    pub fn len(&self) -> usize {
        self.states.len()
    }

    pub fn is_empty(&self) -> bool {
        self.states.is_empty()
    }
}
