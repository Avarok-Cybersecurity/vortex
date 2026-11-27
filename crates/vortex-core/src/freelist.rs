//! Free task slots. Only the main thread allocates and releases slots, so this is a
//! plain stack; atomics are used only because it lives in shared memory.

use crate::slot::{SlotTable, State, Ticket};
use crate::sync::{AtomicU32, Ordering};

pub struct FreeList<'a> {
    pub(crate) top: &'a AtomicU32,
    pub(crate) items: &'a [AtomicU32],
}

impl<'a> FreeList<'a> {
    /// Main thread, once, before any worker attaches.
    pub fn init(&self) {
        let n = self.items.len();
        for (i, item) in self.items.iter().enumerate() {
            item.store((n - 1 - i) as u32, Ordering::Relaxed);
        }
        self.top.store(n as u32, Ordering::Relaxed);
    }

    /// Takes a free slot and advances its generation. `None` when every slot is in use.
    pub fn allocate(&self, slots: &SlotTable<'_>) -> Option<Ticket> {
        let top = self.top.load(Ordering::Relaxed);
        if top == 0 {
            return None;
        }
        self.top.store(top - 1, Ordering::Relaxed);
        let slot = self.items[(top - 1) as usize].load(Ordering::Relaxed) as u16;
        let word = slots.word(slot);
        assert!(
            word.state() == State::Free,
            "allocated a slot that is not free"
        );
        Some(Ticket::new(slot, word.generation().wrapping_add(1)))
    }

    /// Returns a slot whose task is finished, cancelled or recovered from a dead worker.
    pub fn release(&self, slots: &SlotTable<'_>, ticket: Ticket) {
        let slot = ticket.slot();
        slots.mark_free(ticket);
        let top = self.top.load(Ordering::Relaxed);
        assert!((top as usize) < self.items.len(), "slot released twice");
        self.items[top as usize].store(slot as u32, Ordering::Relaxed);
        self.top.store(top + 1, Ordering::Relaxed);
    }

    pub fn available(&self) -> u32 {
        self.top.load(Ordering::Relaxed)
    }
}
