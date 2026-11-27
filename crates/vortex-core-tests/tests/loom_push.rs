//! loom models of push mode: the main thread hands tickets to one worker's inbox and
//! wakes it. A lost wake-up appears as a loom deadlock. Run with:
//! `RUSTFLAGS="--cfg loom" cargo test -p vortex-core-tests --test loom_push --release`
#![cfg(loom)]

mod support;

use loom::sync::Arc;
use loom::thread;
use support::{BlockingFutex, Region, config};
use vortex_core::dispatch::Pop;
use vortex_core::futex::Futex;
use vortex_core::pool::Core;
use vortex_core::slot::Ticket;
use vortex_core::slot_stage::Unstage;

fn model(f: impl Fn() + Sync + Send + 'static) {
    let mut builder = loom::model::Builder::new();
    builder.preemption_bound = Some(3);
    // See loom_models.rs: `Core::init` alone costs ~3 500 branches.
    builder.max_branches = 20_000;
    builder.check(f);
}

fn assign(core: &Core<'_>, worker: u32, futex: &BlockingFutex) -> Ticket {
    let t = core.reserve().expect("free slot");
    core.assign(t, worker, 0, futex);
    t
}

/// Runs the worker side until it has received `n` tickets, waiting with `wait`.
fn receive(core: &Core<'_>, n: usize, wait: impl Fn(&Core<'_>)) -> Vec<Ticket> {
    let mut got = vec![];
    while got.len() < n {
        match core.next_assigned(0, false) {
            Pop::Claimed(t) => got.push(t),
            Pop::Empty | Pop::Ineligible => wait(core),
        }
    }
    got
}

#[test]
fn a_blocked_worker_receives_every_assigned_task() {
    model(|| {
        let region = Arc::new(Region::new(config(2, 1)));
        region.core().init();
        let futex = Arc::new(BlockingFutex::new());
        let worker = {
            let (region, futex) = (region.clone(), futex.clone());
            thread::spawn(move || {
                receive(&region.core(), 2, |core| {
                    core.parking.park(0, &*futex, || core.inboxes.has_work(0))
                })
            })
        };
        let core = region.core();
        let sent = [assign(&core, 0, &futex), assign(&core, 0, &futex)];
        assert_eq!(worker.join().unwrap(), sent.to_vec());
    });
}

#[test]
fn an_asynchronously_waiting_worker_receives_every_assigned_task() {
    model(|| {
        let region = Arc::new(Region::new(config(2, 1)));
        region.core().init();
        let futex = Arc::new(BlockingFutex::new());
        let worker = {
            let (region, futex) = (region.clone(), futex.clone());
            thread::spawn(move || {
                receive(&region.core(), 2, |core| {
                    // Stands in for `Atomics.waitAsync` + resolution + `withdraw`.
                    if let Some(v) = core.prepare_wait_assigned(0) {
                        futex.wait(core.parking.word(0), v);
                        core.parking.withdraw(0);
                    }
                })
            })
        };
        let core = region.core();
        let sent = [assign(&core, 0, &futex), assign(&core, 0, &futex)];
        assert_eq!(worker.join().unwrap(), sent.to_vec());
    });
}

#[test]
fn a_staged_task_is_either_claimed_or_withdrawn_never_both() {
    model(|| {
        let region = Arc::new(Region::new(config(2, 1)));
        region.core().init();
        let futex = Arc::new(BlockingFutex::new());
        let core = region.core();
        let t = core.reserve().expect("free slot");
        core.stage(t, 0, 0, &*futex);
        let worker = {
            let region = region.clone();
            thread::spawn(move || matches!(region.core().next_assigned(0, false), Pop::Claimed(_)))
        };
        let withdrawn = core.unstage(t, 0) == Unstage::Withdrawn;
        let claimed = worker.join().unwrap();
        assert!(
            claimed != withdrawn,
            "claimed {claimed}, withdrawn {withdrawn}"
        );
    });
}
