//! loom model of taking staged tasks back from a busy worker: the main thread stages a
//! task, withdraws it, reclaims its slot and hands the same slot out again, while the
//! worker looks at its inbox. Run with:
//! `RUSTFLAGS="--cfg loom" cargo test -p vortex-core-tests --test loom_take_back --release`
#![cfg(loom)]

mod support;

use loom::sync::Arc;
use loom::thread;
use support::{BlockingFutex, Region, config};
use vortex_core::dispatch::Pop;
use vortex_core::slot::Ticket;
use vortex_core::slot_stage::Unstage;

fn model(f: impl Fn() + Sync + Send + 'static) {
    let mut builder = loom::model::Builder::new();
    builder.preemption_bound = Some(3);
    // See loom_models.rs: `Core::init` alone costs ~3 500 branches.
    builder.max_branches = 20_000;
    builder.check(f);
}

/// One slot, so a second task can only be placed in the slot of the first: if that were
/// released too early, the worker could run the wrong task or lose the new one.
#[test]
fn a_slot_taken_back_is_reused_without_losing_or_repeating_a_task() {
    model(|| {
        let region = Arc::new(Region::new(config(1, 1)));
        region.core().init();
        let futex = Arc::new(BlockingFutex::new());
        let core = region.core();
        let first = core.reserve().expect("free slot");
        core.stage(first, 0, 0, &*futex);
        let worker = {
            let region = region.clone();
            thread::spawn(move || {
                let core = region.core();
                let look = || match core.next_assigned(0, false) {
                    Pop::Claimed(t) => Some(t),
                    Pop::Empty | Pop::Ineligible => None,
                };
                [look(), look()]
            })
        };
        let withdrawn = core.unstage(first, 0) == Unstage::Withdrawn;
        let second = (withdrawn && core.reclaim(first, 0)).then(|| {
            let t = core.reserve().expect("reclaiming released the slot");
            core.stage(t, 0, 0, &*futex);
            t
        });
        let mut ran: Vec<Ticket> = worker.join().unwrap().into_iter().flatten().collect();
        // Whatever it had not seen by then, it finds when it looks once more.
        while let Pop::Claimed(t) = core.next_assigned(0, false) {
            ran.push(t);
        }
        let first_ran = (!withdrawn).then_some(first);
        assert_eq!(ran, first_ran.into_iter().chain(second).collect::<Vec<_>>());
        if withdrawn && second.is_none() {
            assert!(core.reclaim(first, 0), "the worker has passed the ticket");
        }
    });
}
