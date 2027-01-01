//! The wasm wait and wake instructions behind the core's `Futex` trait. They take a raw pointer, so
//! they are `unsafe` and live here: `vortex-core` forbids `unsafe`.

use vortex_core::futex::Futex;
use vortex_core::sync::AtomicU32;

/// `memory.atomic.wait32` / `memory.atomic.notify`: the wasm instructions behind
/// `Atomics.wait` / `Atomics.notify`, so a parked worker sleeps without calling into JS.
pub struct WasmFutex;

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
