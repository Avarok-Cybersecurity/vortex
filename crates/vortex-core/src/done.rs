//! Completed tasks, as a two-level bitmap: workers set bits, the main thread drains
//! them in batches. Setting a bit is one atomic operation, so a worker dying mid-way
//! loses nothing: the slot's `Done` state word is the truth, and recovery finds it.
//!
//! Order matters: a worker sets the word bit, then the summary bit. The main thread
//! clears the summary bit, then the word. A bit set in a word is therefore either
//! collected by the current drain or announced again by its later summary bit.

use crate::sync::{AtomicU32, Ordering};

pub struct DoneSet<'a> {
    pub(crate) words: &'a [AtomicU32],
    pub(crate) summary: &'a [AtomicU32],
    pub(crate) seq: &'a AtomicU32,
}

impl<'a> DoneSet<'a> {
    /// Worker, after the slot's state became `Done`.
    pub fn mark(&self, slot: u16) {
        let word = slot as usize / 32;
        self.words[word].fetch_or(1 << (slot % 32), Ordering::Release);
        self.summary[word / 32].fetch_or(1 << (word % 32), Ordering::Release);
        self.seq
            .fetch_add(crate::futex::WAKE_STEP, Ordering::SeqCst);
    }

    /// Main thread. Calls `f` once per slot marked since the last drain; returns how many.
    pub fn drain(&self, mut f: impl FnMut(u16)) -> u32 {
        let mut n = 0;
        for (si, summary) in self.summary.iter().enumerate() {
            let mut pending = summary.swap(0, Ordering::Acquire);
            while pending != 0 {
                let wi = si * 32 + pending.trailing_zeros() as usize;
                pending &= pending - 1;
                let mut bits = self.words[wi].swap(0, Ordering::Acquire);
                while bits != 0 {
                    f((wi * 32 + bits.trailing_zeros() as usize) as u16);
                    bits &= bits - 1;
                    n += 1;
                }
            }
        }
        n
    }

    pub fn any_pending(&self) -> bool {
        self.summary.iter().any(|s| s.load(Ordering::SeqCst) != 0)
    }

    /// The futex word the main thread waits on (`Atomics.waitAsync`).
    pub fn seq(&self) -> &AtomicU32 {
        self.seq
    }
}
