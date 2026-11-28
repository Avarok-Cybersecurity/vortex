//! loom model of the main thread's completion wait across consecutive completions:
//! the worker's notify for a completion the main thread has already drained must not
//! consume the next arm. Run with:
//! `RUSTFLAGS="--cfg loom" cargo test -p vortex-core-tests --test loom_main_wait --release`
#![cfg(loom)]

mod support;

use loom::sync::Arc;
use loom::thread;
use support::{BlockingFutex, Region, config};
use vortex_core::dispatch::Pop;
use vortex_core::futex::Futex;

#[test]
fn a_spent_notify_does_not_strand_the_next_completion() {
    let mut builder = loom::model::Builder::new();
    builder.preemption_bound = Some(3);
    builder.max_branches = 20_000;
    builder.check(|| {
        let region = Arc::new(Region::new(config(2, 1)));
        region.core().init();
        let futex = Arc::new(BlockingFutex::new());
        let core = region.core();
        let tickets: Vec<_> = (0..2)
            .map(|_| {
                let t = core.reserve().expect("free slot");
                core.publish(t, 0, 0, &*futex);
                t
            })
            .collect();
        let worker = {
            let (region, futex) = (region.clone(), futex.clone());
            thread::spawn(move || {
                let core = region.core();
                for _ in 0..2 {
                    let Pop::Claimed(t) = core.take(0, false, 0) else {
                        panic!("both tasks were published before the worker started");
                    };
                    core.finish(0, t, 1, &*futex);
                }
            })
        };
        let mut delivered = vec![];
        while delivered.len() < 2 {
            core.drain(|x| delivered.push(x));
            if delivered.len() < 2
                && let Some(v) = core.arm_main_wait()
            {
                futex.wait(core.done.seq(), v);
            }
        }
        delivered.sort_by_key(|t| t.slot());
        assert_eq!(delivered, tickets);
        worker.join().unwrap();
    });
}
