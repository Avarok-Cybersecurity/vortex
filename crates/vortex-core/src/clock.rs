//! Monotonic time source, in microseconds since the pool's epoch. The JS shim derives it
//! from `performance.timeOrigin + performance.now()` so every thread shares one epoch.

pub trait Clock {
    fn now_us(&self) -> u64;
}
