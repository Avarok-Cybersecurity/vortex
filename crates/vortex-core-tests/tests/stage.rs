//! Push prefetch: staged tasks wait behind the task in flight, can be withdrawn until
//! claimed, and are reported by recovery.
#![cfg(not(loom))]

mod support;

use support::{BlockingFutex, Region, config};
use vortex_core::dispatch::Pop;
use vortex_core::pool::Completion;
use vortex_core::slot::State;
use vortex_core::slot_stage::Unstage;

#[test]
fn a_staged_task_waits_while_its_worker_is_busy_then_runs() {
    let region = Region::new(config(4, 2));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let t = core.reserve().unwrap();
    core.stage(t, 1, 0, &f);
    assert_eq!(core.slots.word(t.slot()).state(), State::Staged);
    assert_eq!(
        core.next_assigned(0, false),
        Pop::Empty,
        "only its own worker sees it"
    );
    assert_eq!(core.next_assigned(1, true), Pop::Ineligible);
    assert_eq!(core.next_assigned(1, false), Pop::Claimed(t));
    assert_eq!(core.slots.word(t.slot()).state(), State::Running);
    assert_eq!(core.unstage(t, 1), Unstage::Started);
    assert_ne!(core.finish_assigned(1, t, 1, &f), Completion::WrittenOff);
}

#[test]
fn a_withdrawn_task_is_skipped_and_its_slot_reused() {
    let region = Region::new(config(1, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let t = core.reserve().unwrap();
    core.stage(t, 0, 0, &f);
    assert_eq!(core.unstage(t, 0), Unstage::Withdrawn);
    assert!(!core.reclaim(t, 0), "its ticket is still in the inbox");
    assert!(core.reserve().is_err(), "so it still holds its slot");
    assert_eq!(core.next_assigned(0, false), Pop::Empty);
    assert!(core.reclaim(t, 0), "the worker has passed it");
    let again = core.reserve().expect("reclaiming releases the slot");
    assert_eq!(again.slot(), t.slot());
}

#[test]
fn a_staged_task_queues_behind_assigned_ones_in_order() {
    let region = Region::new(config(4, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let a = core.reserve().unwrap();
    core.assign(a, 0, 0, &f);
    let b = core.reserve().unwrap();
    core.stage(b, 0, 0, &f);
    assert_eq!(core.next_assigned(0, false), Pop::Claimed(a));
    assert_eq!(core.next_assigned(0, true), Pop::Ineligible);
    assert_ne!(core.finish_assigned(0, a, 1, &f), Completion::WrittenOff);
    assert_eq!(core.next_assigned(0, false), Pop::Claimed(b));
}

#[test]
fn recovery_reports_a_dead_workers_unclaimed_staged_task() {
    let region = Region::new(config(2, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let t = core.reserve().unwrap();
    core.stage(t, 0, 0, &f);
    let mut seen = vec![];
    core.recover(0, &f, |x, s| seen.push((x, s)));
    assert_eq!(seen, vec![(t, State::Staged)]);
}

#[test]
fn recovery_reports_a_withdrawn_task_that_still_holds_its_slot() {
    let region = Region::new(config(2, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let t = core.reserve().unwrap();
    core.stage(t, 0, 0, &f);
    assert_eq!(core.unstage(t, 0), Unstage::Withdrawn);
    let mut seen = vec![];
    core.recover(0, &f, |x, s| seen.push((x, s)));
    assert_eq!(seen, vec![(t, State::Cancelled)]);
    core.release(t);
    assert_eq!(core.free.available(), 2);
}

#[test]
fn taking_tasks_back_from_a_busy_worker_never_fills_its_inbox() {
    let region = Region::new(config(4, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let long = core.reserve().unwrap();
    core.assign(long, 0, 0, &f);
    assert_eq!(core.next_assigned(0, false), Pop::Claimed(long));
    let mut held = vec![];
    for _ in 0..100 {
        let Ok(t) = core.reserve() else { break };
        core.stage(t, 0, 0, &f);
        assert_eq!(core.unstage(t, 0), Unstage::Withdrawn);
        held.push(t);
    }
    assert_eq!(held.len(), 3, "each holds one of the other slots");
    assert!(held.iter().all(|&t| !core.reclaim(t, 0)));
    assert_ne!(core.finish_assigned(0, long, 1, &f), Completion::WrittenOff);
    assert_eq!(core.next_assigned(0, false), Pop::Empty);
    assert!(held.iter().all(|&t| core.reclaim(t, 0)));
}
