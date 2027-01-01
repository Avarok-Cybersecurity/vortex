//! Blocking wait and wake on a 32-bit word in shared memory.

use crate::sync::AtomicU32;

/// Every futex word (DONE_SEQ, the park words) advances by this step, so it is always
/// even and an odd value such as -1 as i32 can never name it.
pub const WAKE_STEP: u32 = 2;

/// Futex contract: `wait` blocks while `word == expected` and **may return spuriously**;
/// every caller re-checks its condition. `wake` wakes up to `count` waiters on `word`.
pub trait Futex {
    fn wait(&self, word: &AtomicU32, expected: u32);
    /// As `wait`, but gives up after `timeout_us`; true if it timed out.
    fn wait_timeout(&self, word: &AtomicU32, expected: u32, timeout_us: u32) -> bool;
    fn wake(&self, word: &AtomicU32, count: u32);
}
