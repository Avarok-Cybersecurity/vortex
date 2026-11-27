//! Flat FFI over `vortex-core` for the JS shim. Every export takes the region's base
//! address; per-thread state lives in JS, never in wasm statics (statics are in shared
//! memory and would be shared by every thread).
#![cfg_attr(target_arch = "wasm32", no_std)]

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
