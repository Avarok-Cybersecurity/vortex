//! Properties of the log-linear histogram.
#![cfg(not(loom))]

use proptest::prelude::*;
use vortex_core::hist::{BUCKETS, HIST_WORDS, Histogram, bucket_of, bucket_range};
use vortex_core::sync::AtomicU64;

fn fresh() -> Vec<AtomicU64> {
    let words: Vec<AtomicU64> = (0..HIST_WORDS).map(|_| AtomicU64::new(0)).collect();
    Histogram::new(&words).reset();
    words
}

#[test]
fn buckets_tile_the_u32_range_without_gaps() {
    let mut next = 0u64;
    for i in 0..BUCKETS {
        let (low, high) = bucket_range(i);
        assert_eq!(low, next, "gap before bucket {i}");
        assert!(high >= low);
        next = high + 1;
    }
    assert_eq!(next, u32::MAX as u64 + 1);
}

proptest! {
    #[test]
    fn every_value_lies_in_its_bucket(v in 0u64..=u32::MAX as u64) {
        let (low, high) = bucket_range(bucket_of(v));
        prop_assert!(low <= v && v <= high);
    }

    #[test]
    fn bucket_width_is_within_one_64th_of_its_values(v in 128u64..=u32::MAX as u64) {
        let (low, high) = bucket_range(bucket_of(v));
        prop_assert!((high - low + 1) * 64 <= low);
    }

    #[test]
    fn min_max_and_count_are_exact(values in prop::collection::vec(1u64..10_000_000, 1..200)) {
        let words = fresh();
        let h = Histogram::new(&words);
        for &v in &values { h.record(v); }
        prop_assert_eq!(h.count(), values.len() as u64);
        prop_assert_eq!(h.min(), *values.iter().min().unwrap());
        prop_assert_eq!(h.max(), *values.iter().max().unwrap());
    }

    #[test]
    fn percentiles_are_monotone_and_bounded(values in prop::collection::vec(1u64..10_000_000, 1..200)) {
        let words = fresh();
        let h = Histogram::new(&words);
        for &v in &values { h.record(v); }
        let ps = [0.001, 1.0, 25.0, 50.0, 75.0, 99.0, 99.999, 100.0];
        let vals: Vec<u64> = ps.iter().map(|&p| h.value_at_percentile(p)).collect();
        prop_assert!(vals.windows(2).all(|w| w[0] <= w[1]));
        prop_assert!(vals[vals.len() - 1] >= h.max());
        prop_assert!(bucket_range(bucket_of(h.max())).1 >= vals[vals.len() - 1]);
    }

    #[test]
    fn mean_is_within_bucket_error_of_the_true_mean(values in prop::collection::vec(1u64..10_000_000, 1..200)) {
        let words = fresh();
        let h = Histogram::new(&words);
        for &v in &values { h.record(v); }
        let exact = values.iter().sum::<u64>() as f64 / values.len() as f64;
        prop_assert!((h.mean() - exact).abs() <= exact / 64.0 + 1.0);
    }
}

#[test]
fn zero_is_recorded_as_one_microsecond_like_piscina() {
    let words = fresh();
    let h = Histogram::new(&words);
    h.record(0);
    assert_eq!(h.min(), 1);
}

#[test]
fn an_empty_histogram_reports_zeroes() {
    let words = fresh();
    let h = Histogram::new(&words);
    assert_eq!((h.count(), h.min(), h.max()), (0, 0, 0));
    assert_eq!(h.value_at_percentile(50.0), 0);
    assert_eq!(h.mean(), 0.0);
}
