//! Pull mode: any sequence of publishing, cancelling, taking and finishing tasks does what a plain
//! queue does, however many cancelled entries the ring still holds.
#![no_main]
use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;
use std::collections::{BTreeMap, VecDeque};
use vortex_core::dispatch::Pop;
use vortex_core::slot::{CancelOutcome, Ticket, FLAG_ABORTABLE};

#[path = "../region.rs"]
mod region;
use region::{with_core, NoWait};

#[derive(Arbitrary, Debug)]
enum Op {
    Publish(bool, u32),
    Cancel(u8),
    Take(u8, bool, u32),
    Finish(u8, u32),
    Drain,
}

struct Queued {
    ticket: Ticket,
    abortable: bool,
    cancelled: bool,
}

const WORKERS: u32 = 3;

fuzz_target!(|input: (u8, Vec<Op>)| {
    let slots = usize::from(input.0 % 40) + 1;
    with_core(slots as u32, WORKERS, |core| {
        let mut queue: VecDeque<Queued> = VecDeque::new();
        let mut running: Vec<(Ticket, u32)> = Vec::new();
        let mut done: BTreeMap<u16, Ticket> = BTreeMap::new();
        for op in input.1 {
            match op {
                Op::Publish(abortable, now) => {
                    let alive = queue
                        .iter()
                        .position(|q| !q.cancelled)
                        .unwrap_or(queue.len());
                    let room = core.layout.ring_capacity as usize - slots;
                    let free = core.free.available() > 0;
                    match core.reserve() {
                        Err(_) => assert!(!free || queue.len() - alive > room, "refused too early"),
                        Ok(ticket) => {
                            assert!(free && queue.len() - alive <= room);
                            let flags = if abortable { FLAG_ABORTABLE } else { 0 };
                            core.publish(ticket, flags, u64::from(now), &NoWait);
                            queue.push_back(Queued {
                                ticket,
                                abortable,
                                cancelled: false,
                            });
                        }
                    }
                }
                Op::Cancel(n) => {
                    let mut waiting: Vec<_> = queue.iter_mut().filter(|q| !q.cancelled).collect();
                    let of = waiting.len() + running.len() + done.len();
                    let at = usize::from(n) % of.max(1);
                    if at < waiting.len() {
                        assert_eq!(core.cancel(waiting[at].ticket), CancelOutcome::Cancelled);
                        waiting[at].cancelled = true;
                    } else if let Some(&(ticket, worker)) = running.get(at - waiting.len()) {
                        assert_eq!(core.cancel(ticket), CancelOutcome::Running { worker });
                    } else if let Some(ticket) = done.values().next() {
                        assert_eq!(core.cancel(*ticket), CancelOutcome::Finished);
                    }
                }
                Op::Take(w, busy, now) => {
                    let w = u32::from(w) % WORKERS;
                    while queue.front().is_some_and(|q| q.cancelled) {
                        queue.pop_front();
                    }
                    let wanted = match queue.front() {
                        None => Pop::Empty,
                        Some(q) if busy && q.abortable => Pop::Ineligible,
                        Some(q) => Pop::Claimed(q.ticket),
                    };
                    assert_eq!(core.take(w, busy, u64::from(now)), wanted);
                    if let Pop::Claimed(ticket) = wanted {
                        queue.pop_front();
                        running.push((ticket, w));
                    }
                }
                Op::Finish(n, micros) if !running.is_empty() => {
                    let (ticket, w) = running.swap_remove(usize::from(n) % running.len());
                    assert!(
                        !core.finish((w + 1) % WORKERS, ticket, 1, &NoWait),
                        "not its worker"
                    );
                    assert!(core.finish(w, ticket, u64::from(micros), &NoWait));
                    done.insert(ticket.slot(), ticket);
                }
                Op::Finish(..) => {}
                Op::Drain => {
                    let mut seen = Vec::new();
                    core.drain(|ticket| seen.push(ticket));
                    assert!(
                        seen.iter().eq(done.values()),
                        "each completion once, by slot"
                    );
                    done.clear();
                    seen.into_iter().for_each(|ticket| core.release(ticket));
                }
            }
            let waiting = queue.iter().filter(|q| !q.cancelled).count();
            let taken = waiting + running.len() + done.len();
            assert_eq!(core.free.available() as usize, slots - taken);
        }
    });
});
