//! Log-linear histogram of microsecond values, recorded with atomic increments by any
//! thread. Values below 128 are exact; above, each power-of-two range is split into 64
//! sub-buckets (relative error at most 1/64). Mean, variance and percentiles are all
//! derived from the buckets (one source), following HdrHistogram's conventions:
//! percentiles report a bucket's highest equivalent value, mean and variance use its
//! median equivalent value.

use crate::sync::{AtomicU64, Ordering};

const SUB_BITS: u32 = 7;
const SUB_COUNT: u64 = 1 << SUB_BITS;
const HALF_SUB: u64 = SUB_COUNT / 2;
/// Bucket count covering every `u32` value.
pub const BUCKETS: usize = (SUB_COUNT + (32 - SUB_BITS as u64) * HALF_SUB) as usize;
/// 64-bit words per histogram: count, min, max, then the buckets.
pub const HIST_WORDS: usize = 3 + BUCKETS;

const COUNT: usize = 0;
const MIN: usize = 1;
const MAX: usize = 2;
const FIRST_BUCKET: usize = 3;

/// Bucket index of `value` (µs, clamped to `u32::MAX`).
pub fn bucket_of(value: u64) -> usize {
    let v = value.min(u32::MAX as u64);
    if v < SUB_COUNT {
        return v as usize;
    }
    let msb = 63 - v.leading_zeros();
    let shift = msb - (SUB_BITS - 1);
    let sub = v >> shift;
    (SUB_COUNT + (shift as u64 - 1) * HALF_SUB + (sub - HALF_SUB)) as usize
}

/// Inclusive value range `[low, high]` of bucket `index`.
pub fn bucket_range(index: usize) -> (u64, u64) {
    let i = index as u64;
    if i < SUB_COUNT {
        return (i, i);
    }
    let rel = i - SUB_COUNT;
    let shift = rel / HALF_SUB + 1;
    let sub = rel % HALF_SUB + HALF_SUB;
    let low = sub << shift;
    (low, low + (1 << shift) - 1)
}

pub struct Histogram<'a> {
    pub(crate) words: &'a [AtomicU64],
}

impl<'a> Histogram<'a> {
    pub fn new(words: &'a [AtomicU64]) -> Histogram<'a> {
        assert_eq!(words.len(), HIST_WORDS, "histogram needs HIST_WORDS words");
        Histogram { words }
    }

    /// Records a duration. Like piscina, values are at least 1 µs.
    pub fn record(&self, micros: u64) {
        let v = micros.max(1);
        self.words[FIRST_BUCKET + bucket_of(v)].fetch_add(1, Ordering::Relaxed);
        self.words[MIN].fetch_min(v, Ordering::Relaxed);
        self.words[MAX].fetch_max(v, Ordering::Relaxed);
        self.words[COUNT].fetch_add(1, Ordering::Relaxed);
    }

    /// Main thread. Concurrent records during a reset may survive it (as in any
    /// unsynchronised reset); the histogram stays internally valid.
    pub fn reset(&self) {
        for w in &self.words[FIRST_BUCKET..] {
            w.store(0, Ordering::Relaxed);
        }
        self.words[COUNT].store(0, Ordering::Relaxed);
        self.words[MIN].store(u64::MAX, Ordering::Relaxed);
        self.words[MAX].store(0, Ordering::Relaxed);
    }

    pub fn count(&self) -> u64 {
        self.words[COUNT].load(Ordering::Relaxed)
    }

    /// Exact smallest recorded value, or 0 when empty.
    pub fn min(&self) -> u64 {
        if self.count() == 0 {
            0
        } else {
            self.words[MIN].load(Ordering::Relaxed)
        }
    }

    /// Exact largest recorded value, or 0 when empty.
    pub fn max(&self) -> u64 {
        self.words[MAX].load(Ordering::Relaxed)
    }

    fn bucket_count(&self, i: usize) -> u64 {
        self.words[FIRST_BUCKET + i].load(Ordering::Relaxed)
    }

    fn totals(&self) -> (u64, f64, f64) {
        let (mut n, mut sum, mut sq) = (0u64, 0f64, 0f64);
        for i in 0..BUCKETS {
            let c = self.bucket_count(i);
            if c != 0 {
                let (low, high) = bucket_range(i);
                let mid = (low + (high - low) / 2) as f64;
                n += c;
                sum += mid * c as f64;
                sq += mid * mid * c as f64;
            }
        }
        (n, sum, sq)
    }

    /// Mean in µs (0 when empty).
    pub fn mean(&self) -> f64 {
        let (n, sum, _) = self.totals();
        if n == 0 { 0.0 } else { sum / n as f64 }
    }

    /// Population variance in µs² (0 when empty). The caller takes the square root.
    pub fn variance(&self) -> f64 {
        let (n, sum, sq) = self.totals();
        if n == 0 {
            return 0.0;
        }
        let mean = sum / n as f64;
        (sq / n as f64 - mean * mean).max(0.0)
    }

    /// HdrHistogram `value_at_percentile` for `percentile` in [0, 100].
    pub fn value_at_percentile(&self, percentile: f64) -> u64 {
        let total: u64 = (0..BUCKETS).map(|i| self.bucket_count(i)).sum();
        if total == 0 {
            return 0;
        }
        let p = percentile.clamp(0.0, 100.0);
        let target = ((p / 100.0) * total as f64 + 0.5) as u64;
        let target = target.clamp(1, total);
        let mut seen = 0u64;
        for i in 0..BUCKETS {
            seen += self.bucket_count(i);
            if seen >= target {
                return bucket_range(i).1;
            }
        }
        unreachable!("cumulative count reached total")
    }
}
