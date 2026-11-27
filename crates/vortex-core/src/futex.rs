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

/// `memory.atomic.wait32` / `memory.atomic.notify`: the wasm instructions behind
/// `Atomics.wait` / `Atomics.notify`, so a parked worker sleeps without calling into JS.
#[cfg(all(target_arch = "wasm32", target_feature = "atomics", not(loom)))]
pub struct WasmFutex;

#[cfg(all(target_arch = "wasm32", target_feature = "atomics", not(loom)))]
impl Futex for WasmFutex {
    fn wait(&self, word: &AtomicU32, expected: u32) {
        // SAFETY: `word` is a live, aligned 32-bit atomic in this module's shared memory.
        unsafe {
            core::arch::wasm32::memory_atomic_wait32(word.as_ptr().cast(), expected as i32, -1);
        }
    }

    fn wait_timeout(&self, word: &AtomicU32, expected: u32, timeout_us: u32) -> bool {
        // SAFETY: as above. Result 2 = timed out.
        unsafe {
            core::arch::wasm32::memory_atomic_wait32(
                word.as_ptr().cast(),
                expected as i32,
                timeout_us as i64 * 1000,
            ) == 2
        }
    }

    fn wake(&self, word: &AtomicU32, count: u32) {
        // SAFETY: as above.
        unsafe {
            core::arch::wasm32::memory_atomic_notify(word.as_ptr().cast(), count);
        }
    }
}
