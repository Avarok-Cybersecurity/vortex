//! Flat FFI over `vortex-core` for the JS shim. Every export takes the region's base
//! address; per-thread state lives in JS, never in wasm statics (statics are in shared
//! memory and would be shared by every thread).
#![cfg_attr(target_arch = "wasm32", no_std)]
// `memory.atomic.wait32/notify` intrinsics are nightly-only; the toolchain is pinned.
#![cfg_attr(
    all(target_arch = "wasm32", target_feature = "atomics"),
    feature(stdarch_wasm_atomic_wait)
)]

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
mod futex;
#[cfg(target_arch = "wasm32")]
mod main_api;
#[cfg(target_arch = "wasm32")]
mod push_api;
#[cfg(target_arch = "wasm32")]
mod region;
#[cfg(target_arch = "wasm32")]
mod stats_api;
#[cfg(target_arch = "wasm32")]
mod worker_api;

#[cfg(target_arch = "wasm32")]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo<'_>) -> ! {
    // Fail fast: the JS shim treats a trap as fatal for this thread.
    core::arch::wasm32::unreachable()
}
