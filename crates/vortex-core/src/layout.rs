//! Single source of truth for where every structure lives in the shared region.
//!
//! The region is two arrays of atomics: `w32` (32-bit words) and `w64` (64-bit words).
//! Byte arenas for task payloads are laid out separately by [`Layout::arena_offset`].

use crate::hist::HIST_WORDS;

/// Keeps every ticket below the sentinel values the FFI reserves (`0xFFFF_FFF0..`).
pub const MAX_SLOTS: u32 = 0xFFF0;

/// Pool shape. Every field is required: the core has no implicit defaults.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Config {
    /// Task slots (in-flight plus ring-resident queued tasks). 1..=MAX_SLOTS.
    pub slots: u32,
    /// Maximum worker index + 1. 1..=4095.
    pub workers: u32,
    /// Whether each worker gets its own run-time histogram (`workerHistogram`).
    pub worker_histograms: bool,
    /// Upper bound of the adaptive spin budget in microseconds; 0 disables spinning.
    pub spin_cap_us: u32,
    /// Payload bytes per slot (arguments in, result out).
    pub slot_bytes: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConfigError {
    Slots,
    Workers,
    SlotBytes,
}

/// 32-bit header word indices.
pub mod hdr {
    pub const HEAD: usize = 0;
    pub const TAIL: usize = 1;
    pub const DONE_SEQ: usize = 2;
    pub const MAIN_WAITING: usize = 3;
    pub const FREE_TOP: usize = 4;
    pub const WORDS: usize = 5;
}

/// A contiguous index range inside `w32` or `w64`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Span {
    pub start: usize,
    pub len: usize,
}

impl Span {
    const fn after(prev: Span, len: usize) -> Span {
        Span {
            start: prev.start + prev.len,
            len,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Layout {
    pub config: Config,
    pub ring_capacity: u32,
    pub inbox_capacity: u32,
    pub header: Span,
    pub states: Span,
    pub flags: Span,
    pub ring: Span,
    pub done_words: Span,
    pub done_summary: Span,
    pub park_mask: Span,
    pub park_words: Span,
    pub spin_budget: Span,
    pub free_items: Span,
    pub inbox_heads: Span,
    pub inbox_tails: Span,
    pub inbox_cells: Span,
    pub created_us: Span,
    pub histograms: Span,
}

const fn words_for_bits(bits: usize) -> usize {
    bits.div_ceil(32)
}

impl Layout {
    pub fn new(config: Config) -> Result<Layout, ConfigError> {
        if config.slots == 0 || config.slots > MAX_SLOTS {
            return Err(ConfigError::Slots);
        }
        if config.workers == 0 || config.workers > crate::slot::MAX_WORKERS {
            return Err(ConfigError::Workers);
        }
        if config.slot_bytes == 0 || !config.slot_bytes.is_multiple_of(8) {
            return Err(ConfigError::SlotBytes);
        }
        let slots = config.slots as usize;
        let workers = config.workers as usize;
        // Twice the slots, so the ring has room for every slot while it still holds as many
        // entries of cancelled ones (see `Dispatch::has_room`).
        let ring_capacity = (2 * config.slots).next_power_of_two();
        // A worker may hold every slot, so each inbox holds at least `slots` tickets.
        let inbox_capacity = config.slots.next_power_of_two();
        let done_words = words_for_bits(slots);

        let header = Span {
            start: 0,
            len: hdr::WORDS,
        };
        let states = Span::after(header, slots);
        let flags = Span::after(states, slots);
        let ring = Span::after(flags, ring_capacity as usize);
        let done_words_span = Span::after(ring, done_words);
        let done_summary = Span::after(done_words_span, words_for_bits(done_words));
        let park_mask = Span::after(done_summary, words_for_bits(workers));
        let park_words = Span::after(park_mask, workers);
        let spin_budget = Span::after(park_words, workers);
        let free_items = Span::after(spin_budget, slots);
        let inbox_heads = Span::after(free_items, workers);
        let inbox_tails = Span::after(inbox_heads, workers);
        let inbox_cells = Span::after(inbox_tails, workers * inbox_capacity as usize);

        let created_us = Span {
            start: 0,
            len: slots,
        };
        let hist_count = 2 + if config.worker_histograms { workers } else { 0 };
        let histograms = Span::after(created_us, hist_count * HIST_WORDS);

        Ok(Layout {
            config,
            ring_capacity,
            inbox_capacity,
            header,
            states,
            flags,
            ring,
            done_words: done_words_span,
            done_summary,
            park_mask,
            park_words,
            spin_budget,
            free_items,
            inbox_heads,
            inbox_tails,
            inbox_cells,
            created_us,
            histograms,
        })
    }

    pub const fn w32_len(&self) -> usize {
        self.inbox_cells.start + self.inbox_cells.len
    }

    pub const fn w64_len(&self) -> usize {
        self.histograms.start + self.histograms.len
    }

    pub const fn arena_len(&self) -> usize {
        self.config.slots as usize * self.config.slot_bytes as usize
    }

    /// Byte offset of `slot`'s payload area inside the arena.
    pub const fn arena_offset(&self, slot: u16) -> usize {
        slot as usize * self.config.slot_bytes as usize
    }
}
