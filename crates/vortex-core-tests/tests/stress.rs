//! Real threads through the full core: every task is delivered exactly once, with and
//! without spinning. Fixed iteration counts; no timing assertions.
#![cfg(not(loom))]

mod support;

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering};
use std::time::Instant;
use support::{BlockingFutex, Region};
use vortex_core::clock::Clock;
use vortex_core::dispatch::Pop;
use vortex_core::layout::Config;

struct WallClock(Instant);

impl Clock for WallClock {
    fn now_us(&self) -> u64 {
        self.0.elapsed().as_micros() as u64
    }
}

/// Spin iterations per microsecond for the idle spin: a fixed test value (the shim
/// calibrates its own); the test asserts delivery, not timing.
const SPINS_PER_US: u32 = 20;

fn run(config: Config, tasks: usize) {
    let region = Arc::new(Region::new(config));
    region.core().init();
    let futex = Arc::new(BlockingFutex::new());
    let clock = Arc::new(WallClock(Instant::now()));
    let payload: Arc<Vec<AtomicU64>> =
        Arc::new((0..config.slots).map(|_| AtomicU64::new(0)).collect());
    let seen: Arc<Vec<AtomicU8>> = Arc::new((0..tasks).map(|_| AtomicU8::new(0)).collect());
    let stop = Arc::new(AtomicBool::new(false));

    let workers: Vec<_> = (0..config.workers)
        .map(|w| {
            let (region, futex, clock) = (region.clone(), futex.clone(), clock.clone());
            let (payload, seen, stop) = (payload.clone(), seen.clone(), stop.clone());
            std::thread::spawn(move || {
                let core = region.core();
                loop {
                    match core.take(w, false, clock.now_us()) {
                        Pop::Claimed(t) => {
                            let task = payload[t.slot() as usize].load(Ordering::Relaxed);
                            seen[task as usize].fetch_add(1, Ordering::Relaxed);
                            core.finish(w, t, 1, &*futex);
                        }
                        Pop::Empty | Pop::Ineligible if stop.load(Ordering::SeqCst) => return,
                        Pop::Empty | Pop::Ineligible => core.idle_wait(w, &*futex, SPINS_PER_US),
                    }
                }
            })
        })
        .collect();

    let core = region.core();
    let (mut submitted, mut delivered) = (0usize, 0usize);
    while delivered < tasks {
        while submitted < tasks {
            let Ok(t) = core.reserve() else { break };
            payload[t.slot() as usize].store(submitted as u64, Ordering::Relaxed);
            core.publish(t, 0, clock.now_us(), &*futex);
            submitted += 1;
        }
        let n = core.drain(|t| core.release(t)) as usize;
        delivered += n;
        if n == 0
            && let Some(v) = core.arm_main_wait()
        {
            vortex_core::futex::Futex::wait(&*futex, core.done.seq(), v);
        }
    }
    stop.store(true, Ordering::SeqCst);
    while workers.iter().any(|h| !h.is_finished()) {
        core.parking.wake_one(&*futex);
        std::thread::yield_now();
    }
    for h in workers {
        h.join().expect("worker panicked");
    }
    assert!(
        seen.iter().all(|s| s.load(Ordering::Relaxed) == 1),
        "a task ran zero or several times"
    );
    assert_eq!(core.free.available(), config.slots);
    assert_eq!(
        core.histogram(vortex_core::pool::HistId::RunTime).count(),
        tasks as u64
    );
}

#[test]
fn every_task_is_delivered_once_with_parking_only() {
    let config = Config {
        slots: 64,
        workers: 4,
        worker_histograms: true,
        spin_cap_us: 0,
        slot_bytes: 8,
    };
    run(config, 200_000);
}

#[test]
fn every_task_is_delivered_once_with_spinning() {
    let config = Config {
        slots: 16,
        workers: 3,
        worker_histograms: false,
        spin_cap_us: 50,
        slot_bytes: 8,
    };
    run(config, 200_000);
}
