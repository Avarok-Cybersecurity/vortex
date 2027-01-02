//! Histograms: for any durations, count, least and greatest are exact, and every percentile is the
//! value a sorted list gives, to one part in 64.
#![no_main]
use libfuzzer_sys::fuzz_target;
use vortex_core::hist::{bucket_of, bucket_range, Histogram, HIST_WORDS};
use vortex_core::sync::AtomicU64;

fuzz_target!(|input: (Vec<u64>, Vec<u8>)| {
    let words: Vec<AtomicU64> = (0..HIST_WORDS).map(|_| AtomicU64::new(0)).collect();
    let histogram = Histogram::new(&words);
    histogram.reset();
    assert_eq!(
        (histogram.count(), histogram.min(), histogram.max()),
        (0, 0, 0)
    );
    assert_eq!(
        (histogram.mean(), histogram.value_at_percentile(50.0)),
        (0.0, 0)
    );

    let (mut values, percentiles) = input;
    values.iter().for_each(|&value| histogram.record(value));
    values.iter_mut().for_each(|value| *value = (*value).max(1));
    values.sort_unstable();
    assert_eq!(histogram.count(), values.len() as u64);
    let (Some(&least), Some(&most)) = (values.first(), values.last()) else {
        return;
    };
    assert_eq!((histogram.min(), histogram.max()), (least, most));

    // Buckets reach to the greatest `u32`; longer durations count as that.
    values
        .iter_mut()
        .for_each(|value| *value = (*value).min(u64::from(u32::MAX)));
    for &value in &values {
        let (low, high) = bucket_range(bucket_of(value));
        assert!(
            low <= value && value <= high && high - low <= low / 64,
            "{value}: {low}..={high}"
        );
    }
    for p in percentiles {
        let p = f64::from(p) * 100.0 / 255.0;
        let rank = ((p / 100.0 * values.len() as f64 + 0.5) as usize).clamp(1, values.len());
        let wanted = values[rank - 1];
        let given = histogram.value_at_percentile(p);
        assert_eq!(
            bucket_of(given),
            bucket_of(wanted),
            "{p}: {given} for {wanted}"
        );
        assert!(given >= wanted);
    }
    let mean = values.iter().map(|&value| value as f64).sum::<f64>() / values.len() as f64;
    assert!(
        (histogram.mean() - mean).abs() <= mean / 64.0 + 1.0,
        "mean {mean}"
    );
    assert!(histogram.variance() >= 0.0);
});
