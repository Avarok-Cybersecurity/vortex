//! Push mode: any sequence of handing out, staging, taking back, running, finishing and recovering
//! tasks does what a plain queue per worker does, with every slot accounted for after each call.
#![no_main]
use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;
use std::collections::{BTreeMap, VecDeque};
use vortex_core::dispatch::Pop;
use vortex_core::pool::{Completion, Core};
use vortex_core::slot::{State, Ticket};
use vortex_core::slot_stage::Unstage;

#[path = "../region.rs"]
mod region;
use region::{with_core, NoWait};

#[derive(Arbitrary, Debug)]
enum Op {
    Assign(u8),
    Stage(u8),
    TakeBack(u8),
    Reclaim(u8),
    Next(u8, bool),
    Finish(u8, u32),
    Drain,
    Recover(u8),
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Entry {
    Assigned,
    Staged,
    Withdrawn,
}

struct Model {
    slots: usize,
    inboxes: Vec<VecDeque<(Ticket, Entry)>>,
    running: Vec<Vec<Ticket>>,
    /// Withdrawn and not reclaimed, with the worker.
    withdrawn: Vec<(Ticket, u32)>,
    done: BTreeMap<u16, (Ticket, u32)>,
}

impl Model {
    /// Slots in use: every task is in exactly one place.
    fn taken(&self) -> usize {
        let waiting = self
            .inboxes
            .iter()
            .flatten()
            .filter(|(_, e)| *e != Entry::Withdrawn)
            .count();
        let running: usize = self.running.iter().map(Vec::len).sum();
        waiting + running + self.withdrawn.len() + self.done.len()
    }

    fn place(&mut self, core: &Core, w: u32, entry: Entry) {
        let Ok(ticket) = core.reserve() else {
            return assert_eq!(
                self.taken(),
                self.slots,
                "refused only when every slot is taken"
            );
        };
        match entry {
            Entry::Staged => core.stage(ticket, w, 0, &NoWait),
            _ => core.assign(ticket, w, 0, &NoWait),
        }
        self.inboxes[w as usize].push_back((ticket, entry));
    }

    fn step(&mut self, core: &Core, op: Op) {
        let workers = self.inboxes.len() as u32;
        let worker = |w: u8| u32::from(w) % workers;
        match op {
            Op::Assign(w) => self.place(core, worker(w), Entry::Assigned),
            Op::Stage(w) => self.place(core, worker(w), Entry::Staged),
            Op::TakeBack(n) => {
                let w = worker(n);
                let inbox = &mut self.inboxes[w as usize];
                if let Some(at) = inbox.iter().rposition(|(_, e)| *e == Entry::Staged) {
                    assert_eq!(core.unstage(inbox[at].0, w), Unstage::Withdrawn);
                    inbox[at].1 = Entry::Withdrawn;
                    self.withdrawn.push((inbox[at].0, w));
                } else if let Some(&ticket) = self.running[w as usize].last() {
                    assert_eq!(core.unstage(ticket, w), Unstage::Started);
                }
            }
            Op::Reclaim(n) if !self.withdrawn.is_empty() => {
                let at = usize::from(n) % self.withdrawn.len();
                let (ticket, w) = self.withdrawn[at];
                let passed = self.inboxes[w as usize].iter().all(|(t, _)| *t != ticket);
                assert_eq!(core.reclaim(ticket, w), passed);
                if passed {
                    self.withdrawn.swap_remove(at);
                }
            }
            Op::Reclaim(_) => {}
            Op::Next(w, busy) => {
                let w = worker(w);
                let inbox = &mut self.inboxes[w as usize];
                while inbox.front().is_some_and(|(_, e)| *e == Entry::Withdrawn) {
                    inbox.pop_front();
                }
                let wanted = match inbox.front() {
                    None => Pop::Empty,
                    Some((_, Entry::Staged)) if busy => Pop::Ineligible,
                    Some((ticket, _)) => Pop::Claimed(*ticket),
                };
                assert_eq!(core.next_assigned(w, busy), wanted);
                if let Pop::Claimed(ticket) = wanted {
                    inbox.pop_front();
                    self.running[w as usize].push(ticket);
                }
            }
            Op::Finish(w, micros) => {
                let w = worker(w);
                if let Some(ticket) = self.running[w as usize].pop() {
                    let other = Ticket::new(ticket.slot(), ticket.generation().wrapping_sub(1));
                    let late = core.finish_assigned(w, other, 1, &NoWait);
                    assert_eq!(
                        late,
                        Completion::WrittenOff,
                        "of an earlier task in this slot"
                    );
                    let finished = core.finish_assigned(w, ticket, u64::from(micros), &NoWait);
                    assert_ne!(finished, Completion::WrittenOff);
                    self.done.insert(ticket.slot(), (ticket, w));
                }
            }
            Op::Drain => {
                let mut seen = Vec::new();
                core.drain(|ticket| seen.push(ticket));
                let done = std::mem::take(&mut self.done);
                assert!(
                    seen.iter().eq(done.values().map(|(t, _)| t)),
                    "each completion once"
                );
                seen.into_iter().for_each(|ticket| core.release(ticket));
            }
            Op::Recover(w) => {
                let w = worker(w);
                let mut lost = Vec::new();
                core.recover(w, &NoWait, |ticket, state| lost.push((ticket.0, state)));
                let mut wanted = Vec::new();
                for (ticket, entry) in self.inboxes[w as usize].drain(..) {
                    match entry {
                        Entry::Assigned => wanted.push((ticket.0, State::Running)),
                        Entry::Staged => wanted.push((ticket.0, State::Staged)),
                        Entry::Withdrawn => {}
                    }
                }
                wanted.extend(
                    self.running[w as usize]
                        .drain(..)
                        .map(|t| (t.0, State::Running)),
                );
                let mine = self.withdrawn.iter().filter(|(_, of)| *of == w);
                wanted.extend(mine.map(|(t, _)| (t.0, State::Cancelled)));
                self.withdrawn.retain(|(_, of)| *of != w);
                let done = self.done.values().filter(|(_, by)| *by == w);
                wanted.extend(done.map(|(t, _)| (t.0, State::Done)));
                wanted.sort_by_key(|(t, _)| *t as u16);
                assert_eq!(lost, wanted);
                for (ticket, state) in lost {
                    if state != State::Done {
                        core.release(Ticket(ticket));
                    }
                }
            }
        }
        assert_eq!(core.free.available() as usize, self.slots - self.taken());
    }
}

fuzz_target!(|input: (u8, u8, Vec<Op>)| {
    let (slots, workers) = (usize::from(input.0 % 40) + 1, usize::from(input.1 % 5) + 1);
    with_core(slots as u32, workers as u32, |core| {
        let mut model = Model {
            slots,
            inboxes: vec![VecDeque::new(); workers],
            running: vec![Vec::new(); workers],
            withdrawn: Vec::new(),
            done: BTreeMap::new(),
        };
        input.2.into_iter().for_each(|op| model.step(core, op));
    });
});
