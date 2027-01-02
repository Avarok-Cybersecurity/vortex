//! Single-threaded behaviour of the task lifecycle through `Core`.
#![cfg(not(loom))]

mod support;

use support::{BlockingFutex, Region, config};
use vortex_core::dispatch::Pop;
use vortex_core::layout::{ConfigError, Layout};
use vortex_core::slot::{CancelOutcome, FLAG_ABORTABLE, State, Ticket};

fn submit(core: &vortex_core::pool::Core<'_>, flags: u32, f: &BlockingFutex) -> Ticket {
    let t = core.reserve().expect("free slot");
    core.publish(t, flags, 10, f);
    t
}

#[test]
fn a_task_flows_from_publish_to_release() {
    let region = Region::new(config(4, 2));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let t = submit(&core, 0, &f);
    assert_eq!(core.take(1, false, 25), Pop::Claimed(t));
    assert_eq!(core.take(1, false, 25), Pop::Empty);
    core.finish(1, t, 7, &f);
    let mut got = vec![];
    assert_eq!(core.drain(|x| got.push(x)), 1);
    assert_eq!(got, vec![t]);
    core.release(t);
    assert_eq!(core.free.available(), 4);
    assert_eq!(
        core.histogram(vortex_core::pool::HistId::WaitTime).max(),
        15
    );
    assert_eq!(core.histogram(vortex_core::pool::HistId::RunTime).max(), 7);
}

#[test]
fn tasks_are_taken_in_submission_order() {
    let region = Region::new(config(8, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let ts: Vec<_> = (0..5).map(|_| submit(&core, 0, &f)).collect();
    for t in ts {
        assert_eq!(core.take(0, false, 0), Pop::Claimed(t));
    }
}

#[test]
fn reserving_beyond_the_slot_count_fails() {
    let region = Region::new(config(2, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    submit(&core, 0, &f);
    submit(&core, 0, &f);
    assert!(core.reserve().is_err());
}

#[test]
fn a_cancelled_task_is_skipped_and_its_slot_reused() {
    let region = Region::new(config(2, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let a = submit(&core, 0, &f);
    let b = submit(&core, 0, &f);
    assert_eq!(core.cancel(a), CancelOutcome::Cancelled);
    let c = submit(&core, 0, &f);
    assert_eq!(c.slot(), a.slot());
    assert_ne!(c.generation(), a.generation());
    assert_eq!(core.take(0, false, 0), Pop::Claimed(b));
    assert_eq!(core.take(0, false, 0), Pop::Claimed(c));
    assert_eq!(core.take(0, false, 0), Pop::Empty);
}

#[test]
fn cancelling_a_running_task_names_its_worker() {
    let region = Region::new(config(2, 4));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let t = submit(&core, 0, &f);
    assert_eq!(core.take(3, false, 0), Pop::Claimed(t));
    assert_eq!(core.cancel(t), CancelOutcome::Running { worker: 3 });
}

#[test]
fn a_busy_worker_may_not_take_an_abortable_task() {
    let region = Region::new(config(2, 2));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let t = submit(&core, FLAG_ABORTABLE, &f);
    assert_eq!(core.take(0, true, 0), Pop::Ineligible);
    assert_eq!(core.take(1, false, 0), Pop::Claimed(t));
}

#[test]
fn recovery_reports_lost_and_undelivered_tasks_of_a_dead_worker() {
    let region = Region::new(config(4, 2));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let lost = submit(&core, 0, &f);
    let finished = submit(&core, 0, &f);
    let other = submit(&core, 0, &f);
    assert_eq!(core.take(1, false, 0), Pop::Claimed(lost));
    assert_eq!(core.take(1, true, 0), Pop::Claimed(finished));
    assert_eq!(core.take(0, false, 0), Pop::Claimed(other));
    // Worker 1 finished one task (state Done) but died before marking it.
    assert!(core.slots.complete(finished, 1));
    let mut seen = vec![];
    core.recover(1, &f, |t, s| seen.push((t, s)));
    seen.sort_by_key(|(t, _)| t.slot());
    assert_eq!(seen, vec![(lost, State::Running), (finished, State::Done)]);
}

#[test]
fn ring_positions_survive_wrapping_many_times() {
    let region = Region::new(config(3, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    for _ in 0..100_000 {
        let t = submit(&core, 0, &f);
        assert_eq!(core.take(0, false, 0), Pop::Claimed(t));
        core.finish(0, t, 1, &f);
        assert_eq!(core.drain(|x| core.release(x)), 1);
    }
    assert_eq!(core.free.available(), 3);
}

#[test]
fn a_claim_whose_head_advance_never_happened_is_helped_past() {
    // Simulates a worker that died right after its claim CAS, before moving `head`.
    let region = Region::new(config(4, 2));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let a = submit(&core, 0, &f);
    let b = submit(&core, 0, &f);
    assert_eq!(
        core.slots.try_claim(a, 1, false),
        vortex_core::slot::Claim::Claimed
    );
    assert_eq!(core.take(0, false, 0), Pop::Claimed(b));
}

#[test]
fn invalid_configs_are_refused() {
    let base = config(4, 2);
    assert_eq!(
        Layout::new(vortex_core::layout::Config { slots: 0, ..base }),
        Err(ConfigError::Slots)
    );
    assert_eq!(
        Layout::new(vortex_core::layout::Config { workers: 0, ..base }),
        Err(ConfigError::Workers)
    );
    assert_eq!(
        Layout::new(vortex_core::layout::Config {
            slot_bytes: 12,
            ..base
        }),
        Err(ConfigError::SlotBytes)
    );
}

#[test]
fn cancelling_behind_a_queued_task_never_fills_the_ring() {
    let region = Region::new(config(2, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let first = core.reserve().unwrap();
    core.publish(first, 0, 0, &f);
    for _ in 0..100 {
        let Ok(t) = core.reserve() else { break };
        core.publish(t, 0, 0, &f);
        assert_eq!(core.cancel(t), CancelOutcome::Cancelled);
    }
    assert_eq!(core.take(0, false, 1), Pop::Claimed(first));
    assert_eq!(core.take(0, false, 1), Pop::Empty);
    assert!(
        core.reserve().is_ok(),
        "room again once the first task is taken"
    );
}
