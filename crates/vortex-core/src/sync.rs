//! The one place the core names its atomic primitives, so the same algorithms run on
//! `core` atomics (wasm, host) and under the `loom` model checker.

#[cfg(not(loom))]
pub use core::sync::atomic::{AtomicU32, AtomicU64, Ordering, fence};
#[cfg(loom)]
pub use loom::sync::atomic::{AtomicU32, AtomicU64, Ordering, fence};

/// One iteration of a busy-wait. Under loom it must yield so the model can schedule
/// the thread that will end the wait.
#[inline]
pub fn spin_hint() {
    #[cfg(not(loom))]
    core::hint::spin_loop();
    #[cfg(loom)]
    loom::thread::yield_now();
}
