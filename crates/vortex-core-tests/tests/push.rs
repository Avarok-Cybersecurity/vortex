//! Single-threaded behaviour of push mode through `Core`.
#![cfg(not(loom))]

mod support;

use support::{BlockingFutex, Region, config};
use vortex_core::dispatch::Pop;
use vortex_core::layout::Config;
use vortex_core::pool::HistId;
use vortex_core::pool::{Completion, Core};
use vortex_core::slot::{State, Ticket};

/// An idle worker's next task (it never sees `Ineligible`).
fn next(core: &Core<'_>, worker: u32) -> Option<Ticket> {
    match core.next_assigned(worker, false) {
        Pop::Claimed(t) => Some(t),
        Pop::Empty => None,
        Pop::Ineligible => panic!("an idle worker is never ineligible"),
    }
}

fn with_worker_histograms(slots: u32, workers: u32) -> Config {
    Config {
        worker_histograms: true,
        ..config(slots, workers)
    }
}

#[test]
fn an_assigned_task_reaches_only_its_worker_and_completes() {
    let region = Region::new(with_worker_histograms(4, 2));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let t = core.reserve().unwrap();
    core.assign(t, 1, 0, &f);
    assert_eq!(core.slots.word(t.slot()).state(), State::Running);
    assert_eq!(next(&core, 0), None);
    assert_eq!(next(&core, 1), Some(t));
    assert_eq!(next(&core, 1), None);
    assert_ne!(core.finish_assigned(1, t, 9, &f), Completion::WrittenOff);
    let mut got = vec![];
    core.drain(|x| got.push(x));
    assert_eq!(got, vec![t]);
    assert_eq!(core.histogram(HistId::Worker(1)).max(), 9);
    assert_eq!(
        core.histogram(HistId::RunTime).count(),
        0,
        "main records run time"
    );
}

#[test]
fn tasks_arrive_in_assignment_order() {
    let region = Region::new(config(8, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let sent: Vec<_> = (0..8)
        .map(|_| {
            let t = core.reserve().unwrap();
            core.assign(t, 0, 0, &f);
            t
        })
        .collect();
    let got: Vec<_> = std::iter::from_fn(|| next(&core, 0)).collect();
    assert_eq!(got, sent);
}

#[test]
fn a_written_off_task_cannot_be_finished_after_its_slot_is_reused() {
    let region = Region::new(config(1, 2));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let old = core.reserve().unwrap();
    core.assign(old, 0, 0, &f);
    assert_eq!(next(&core, 0), Some(old));
    let mut lost = vec![];
    core.recover(0, &f, |t, s| lost.push((t, s)));
    assert_eq!(lost, vec![(old, State::Running)]);
    core.release(old);
    let new = core.reserve().unwrap();
    core.assign(new, 1, 0, &f);
    assert_eq!(
        core.finish_assigned(0, old, 1, &f),
        Completion::WrittenOff,
        "stale ticket must be refused"
    );
    assert_eq!(core.slots.word(new.slot()).state(), State::Running);
}

#[test]
fn recovery_empties_the_dead_workers_inbox() {
    let region = Region::new(config(2, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let t = core.reserve().unwrap();
    core.assign(t, 0, 0, &f);
    core.recover(0, &f, |_, _| {});
    assert!(!core.inboxes.has_work(0));
    assert_eq!(next(&core, 0), None);
}

#[test]
fn a_waiting_worker_with_work_present_does_not_wait() {
    let region = Region::new(config(2, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    assert!(core.prepare_wait_assigned(0).is_some());
    core.parking.withdraw(0);
    let t = core.reserve().unwrap();
    core.assign(t, 0, 0, &f);
    assert_eq!(core.prepare_wait_assigned(0), None);
    assert!(!core.parking.is_parked(0));
}

#[test]
fn a_completion_reports_whether_it_woke_a_waiting_main_thread() {
    let region = Region::new(config(2, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let a = core.reserve().unwrap();
    core.assign(a, 0, 0, &f);
    assert_eq!(next(&core, 0), Some(a));
    assert_eq!(
        core.finish_assigned(0, a, 1, &f),
        Completion::Delivered { main_woken: false }
    );
    core.drain(|t| core.release(t));
    let b = core.reserve().unwrap();
    core.assign(b, 0, 0, &f);
    assert!(core.arm_main_wait().is_some());
    assert_eq!(next(&core, 0), Some(b));
    assert_eq!(
        core.finish_assigned(0, b, 1, &f),
        Completion::Delivered { main_woken: true }
    );
}

/// The probe times the idle spin, so both must be the same loop: every check until
/// one finds work, and no check after it.
#[test]
fn the_spin_stops_at_the_first_check_that_finds_work_and_the_probe_counts_the_rest() {
    let region = Region::new(config(2, 1));
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    assert_eq!(
        core.spin_assigned(0, 1000),
        1000,
        "an empty inbox is checked every time"
    );
    assert_eq!(core.spin_probe(0, 1000), 0);
    let t = core.reserve().unwrap();
    core.assign(t, 0, 0, &f);
    assert_eq!(
        core.spin_assigned(0, 1000),
        0,
        "work present is found by the first check"
    );
    assert_eq!(
        core.spin_probe(0, 1000),
        1000,
        "so every check of a probe would find it"
    );
    assert_eq!(next(&core, 0), Some(t));
    assert_eq!(core.spin_probe(0, 7), 0);
}

/// With the spin on, an idle wait that finds work already there returns without sleeping
/// and leaves the worker unparked.
#[test]
fn an_idle_wait_with_work_present_returns_without_parking() {
    let region = Region::new(Config {
        spin_cap_us: 50,
        ..config(2, 1)
    });
    let core = region.core();
    core.init();
    let f = BlockingFutex::new();
    let t = core.reserve().unwrap();
    core.assign(t, 0, 0, &f);
    core.idle_wait_assigned(0, &f, 100);
    assert!(!core.parking.is_parked(0));
    assert_eq!(next(&core, 0), Some(t));
}
