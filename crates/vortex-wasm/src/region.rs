//! Where the region lives in linear memory, and rebuilding `Core` views from its base.

use core::mem::size_of;
use vortex_core::clock::Clock;
use vortex_core::layout::{Config, Layout};
use vortex_core::pool::Core;
use vortex_core::sync::{AtomicU32, AtomicU64};

const MAGIC: u32 = 0x5654_5831; // "VTX1"
const PAGE: usize = 65536;

/// Written once by `vortex_create` before any worker sees the base address.
#[repr(C)]
pub struct Meta {
    magic: u32,
    slots: u32,
    workers: u32,
    worker_histograms: u32,
    spin_cap_us: u32,
    slot_bytes: u32,
    stack_bytes: u32,
    w32_off: u32,
    w64_off: u32,
    out_off: u32,
    arena_off: u32,
    stacks_off: u32,
    total: u32,
}

impl Meta {
    pub fn total(&self) -> u32 {
        self.total
    }
}

const fn align(n: usize, to: usize) -> usize {
    n.div_ceil(to) * to
}

pub fn plan(config: Config, stack_bytes: u32) -> Option<(Layout, Meta)> {
    let layout = Layout::new(config).ok()?;
    if stack_bytes == 0 || stack_bytes % 16 != 0 {
        return None;
    }
    let w32_off = align(size_of::<Meta>(), 8);
    let w64_off = align(w32_off + layout.w32_len() * 4, 8);
    let out_off = w64_off + layout.w64_len() * 8;
    let arena_off = align(out_off + 2 * config.slots as usize * 4, 16);
    let stacks_off = align(arena_off + layout.arena_len(), 16);
    let total = stacks_off + config.workers as usize * stack_bytes as usize;
    let meta = Meta {
        magic: MAGIC,
        slots: config.slots,
        workers: config.workers,
        worker_histograms: config.worker_histograms as u32,
        spin_cap_us: config.spin_cap_us,
        slot_bytes: config.slot_bytes,
        stack_bytes,
        w32_off: w32_off as u32,
        w64_off: w64_off as u32,
        out_off: out_off as u32,
        arena_off: arena_off as u32,
        stacks_off: stacks_off as u32,
        total: u32::try_from(total).ok()?,
    };
    Some((layout, meta))
}

/// Grows memory by whole pages (zeroed by the engine) and writes `meta` at the base.
pub fn create(meta: Meta) -> Option<u32> {
    let pages = (meta.total as usize).div_ceil(PAGE);
    let prev = core::arch::wasm32::memory_grow(0, pages);
    if prev == usize::MAX {
        return None;
    }
    let base = prev * PAGE;
    // SAFETY: freshly grown, page-aligned, exclusively ours until `base` is shared.
    unsafe { core::ptr::write(base as *mut Meta, meta) };
    Some(base as u32)
}

pub fn meta(base: u32) -> &'static Meta {
    // SAFETY: `base` came from `create`; Meta is never written again.
    let m = unsafe { &*(base as usize as *const Meta) };
    assert!(m.magic == MAGIC, "not a vortex region");
    m
}

pub fn core_at(base: u32) -> Core<'static> {
    let m = meta(base);
    let config = Config {
        slots: m.slots,
        workers: m.workers,
        worker_histograms: m.worker_histograms != 0,
        spin_cap_us: m.spin_cap_us,
        slot_bytes: m.slot_bytes,
    };
    let layout = Layout::new(config).expect("meta was validated at create");
    let b = base as usize;
    // SAFETY: both arrays lie inside the region `create` sized from this same layout,
    // are suitably aligned, and are only ever accessed atomically.
    let (w32, w64) = unsafe {
        (
            core::slice::from_raw_parts(
                (b + m.w32_off as usize) as *const AtomicU32,
                layout.w32_len(),
            ),
            core::slice::from_raw_parts(
                (b + m.w64_off as usize) as *const AtomicU64,
                layout.w64_len(),
            ),
        )
    };
    Core::new(layout, w32, w64)
}

/// Main-only scratch for drain/recover results: `2 * slots` words.
pub fn out(base: u32) -> *mut u32 {
    (base as usize + meta(base).out_off as usize) as *mut u32
}

pub fn arena(base: u32) -> u32 {
    base + meta(base).arena_off
}

pub fn stack_top(base: u32, worker: u32) -> u32 {
    let m = meta(base);
    assert!(worker < m.workers, "worker index out of range");
    base + m.stacks_off + (worker + 1) * m.stack_bytes
}

#[link(wasm_import_module = "vortex")]
unsafe extern "C" {
    /// Imported from the JS shim: µs since the pool epoch (shared by all threads).
    fn vortex_now_us() -> f64;
}

pub struct JsClock;

impl Clock for JsClock {
    fn now_us(&self) -> u64 {
        // SAFETY: a plain import with no preconditions.
        unsafe { vortex_now_us() as u64 }
    }
}
