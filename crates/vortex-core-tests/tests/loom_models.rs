//! loom models of the concurrent protocols. Run with:
//! `RUSTFLAGS="--cfg loom" cargo test -p vortex-core-tests --test loom_models --release`
//! A lost wake-up appears as a loom deadlock; a double claim as a failed assertion.
#![cfg(loom)]

mod support;

use loom::sync::Arc;
use loom::thread;
use support::{BlockingFutex, Region, config};
use vortex_core::dispatch::Pop;
use vortex_core::slot::{Claim, Ticket};

fn model(f: impl Fn() + Sync + Send + 'static) {
    let mut builder = loom::model::Builder::new();
    builder.preemption_bound = Some(3);
    // `Core::init` resets both histograms (~3 500 single-threaded stores) before any
    // thread is spawned; those count as branches although they have no alternatives.
    builder.max_branches = 20_000;
    builder.check(f);
}

fn publish(core: &vortex_core::pool::Core<'_>, futex: &BlockingFutex) -> Ticket {
    let t = core.reserve().expect("free slot");
    core.publish(t, 0, 0, futex);
    t
}

#[test]
fn concurrent_consumers_claim_each_task_at_most_once_and_lose_none() {
    model(|| {
        let region = Arc::new(Region::new(config(2, 3)));
        region.core().init();
        let futex = Arc::new(BlockingFutex::new());
        let consumers: Vec<_> = (1..=2u32)
            .map(|w| {
                let region = region.clone();
                thread::spawn(move || {
                    let core = region.core();
                    let mut got = vec![];
                    for _ in 0..2 {
                        if let Pop::Claimed(t) = core.dispatch.pop(&core.slots, w, false) {
                            got.push(t);
                        }
                    }
                    got
                })
            })
            .collect();
        let core = region.core();
        let published = [publish(&core, &futex), publish(&core, &futex)];
        let mut claimed: Vec<Ticket> = consumers
            .into_iter()
            .flat_map(|h| h.join().unwrap())
            .collect();
        while let Pop::Claimed(t) = core.dispatch.pop(&core.slots, 0, false) {
            claimed.push(t);
        }
        claimed.sort_by_key(|t| t.0);
        let mut expected = published.to_vec();
        expected.sort_by_key(|t| t.0);
        assert_eq!(claimed, expected);
    });
}

#[test]
fn a_parked_worker_is_never_left_asleep_with_work_queued() {
    model(|| {
        let region = Arc::new(Region::new(config(1, 1)));
        region.core().init();
        let futex = Arc::new(BlockingFutex::new());
        let worker = {
            let (region, futex) = (region.clone(), futex.clone());
            thread::spawn(move || {
                let core = region.core();
                loop {
                    if let Pop::Claimed(t) = core.dispatch.pop(&core.slots, 0, false) {
                        return t;
                    }
                    core.parking.park(0, &*futex, || !core.dispatch.is_empty());
                }
            })
        };
        let t = publish(&region.core(), &futex);
        assert_eq!(worker.join().unwrap(), t);
    });
}

#[test]
fn the_main_thread_is_never_left_waiting_with_a_completion_pending() {
    model(|| {
        let region = Arc::new(Region::new(config(1, 1)));
        region.core().init();
        let futex = Arc::new(BlockingFutex::new());
        let t = publish(&region.core(), &futex);
        let worker = {
            let (region, futex) = (region.clone(), futex.clone());
            thread::spawn(move || {
                let core = region.core();
                let Pop::Claimed(t) = core.dispatch.pop(&core.slots, 0, false) else {
                    panic!("task was published before the worker started");
                };
                assert!(core.slots.complete(t, 0));
                core.done.mark(t.slot());
                core.main_waiter.notify(core.done.seq(), &*futex);
            })
        };
        let core = region.core();
        let mut delivered = vec![];
        while delivered.is_empty() {
            core.drain(|x| delivered.push(x));
            if delivered.is_empty()
                && let Some(v) = core.arm_main_wait()
            {
                vortex_core::futex::Futex::wait(&*futex, core.done.seq(), v);
            }
        }
        assert_eq!(delivered, vec![t]);
        worker.join().unwrap();
    });
}

#[test]
fn a_consumer_that_dies_after_its_claim_does_not_block_the_queue() {
    model(|| {
        let region = Arc::new(Region::new(config(2, 2)));
        region.core().init();
        let futex = BlockingFutex::new();
        let core = region.core();
        let first = publish(&core, &futex);
        let second = publish(&core, &futex);
        let dying = {
            let region = region.clone();
            thread::spawn(move || {
                // Claims, then "dies": never advances head, never finishes.
                let core = region.core();
                core.slots.try_claim(first, 1, false)
            })
        };
        let core = region.core();
        let mut got = vec![];
        for _ in 0..3 {
            if let Pop::Claimed(t) = core.dispatch.pop(&core.slots, 0, false) {
                got.push(t);
            }
        }
        let dead_claimed = dying.join().unwrap() == Claim::Claimed;
        let expected: Vec<Ticket> = if dead_claimed {
            vec![second]
        } else {
            vec![first, second]
        };
        assert_eq!(got, expected);
        assert!(core.dispatch.is_empty());
    });
}
