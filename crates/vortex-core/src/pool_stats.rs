//! Statistics over the shared region: histograms and slot-state counts.

use crate::hist::{HIST_WORDS, Histogram};
use crate::pool::Core;
use crate::slot::State;

/// Which histogram to read or reset.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HistId {
    RunTime,
    WaitTime,
    Worker(u32),
}

impl<'a> Core<'a> {
    pub(crate) fn histogram_count(&self) -> usize {
        self.histograms.len() / HIST_WORDS
    }

    pub(crate) fn histogram_at(&self, i: usize) -> Histogram<'_> {
        Histogram {
            words: &self.histograms[i * HIST_WORDS..(i + 1) * HIST_WORDS],
        }
    }

    pub fn histogram(&self, id: HistId) -> Histogram<'_> {
        match id {
            HistId::RunTime => self.histogram_at(0),
            HistId::WaitTime => self.histogram_at(1),
            HistId::Worker(w) => {
                assert!(
                    self.layout.config.worker_histograms,
                    "worker histograms are disabled"
                );
                self.histogram_at(2 + w as usize)
            }
        }
    }

    /// Tasks claimed or finished-but-undelivered, per state, by scanning slot words.
    pub fn count_in_state(&self, state: State) -> u32 {
        (0..self.slots.len() as u16)
            .filter(|&s| self.slots.word(s).state() == state)
            .count() as u32
    }
}
