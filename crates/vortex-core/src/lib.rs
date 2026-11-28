//! Lock-free shared-memory core of the vortex worker pool.
//!
//! Everything here operates on views of one shared region and is safe for a thread to
//! die between any two instructions: no operation holds a lock, and every claim is a
//! single compare-and-swap that also records the owner. See `docs/design/02-architecture.md`.
#![cfg_attr(not(loom), no_std)]
// `memory.atomic.wait32/notify` intrinsics are nightly-only; the toolchain is pinned.
#![cfg_attr(
    all(target_arch = "wasm32", target_feature = "atomics"),
    feature(stdarch_wasm_atomic_wait)
)]

pub mod clock;
pub mod dispatch;
pub mod done;
pub mod freelist;
pub mod futex;
pub mod hist;
pub mod inbox;
pub mod layout;
pub mod park;
pub mod pool;
pub mod pool_idle;
pub mod pool_push;
pub mod pool_stats;
pub mod slot;
pub mod slot_stage;
pub mod sync;
