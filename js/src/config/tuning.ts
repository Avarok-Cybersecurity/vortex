// Vortex's internal sizing constants. These are not option defaults: no caller sees
// them as behaviour, only as memory use and speed. Phase 4 revisits each one with a
// before/after measurement.

/** Payload bytes per slot. A request or result that does not fit (with its header)
 * travels on the worker's MessagePort instead, which is exact but slower. */
export const SLOT_BYTES = 256;

/** Shadow-stack bytes per worker record for the wasm core (its deepest call chain
 * uses well under 1 KiB). */
export const STACK_BYTES = 32768;

/** Upper bound of a worker's adaptive spin before it sleeps, when spinning is on. */
export const SPIN_CAP_US = 50;

/** Iterations of the idle spin's check per timed probe; the spin budget (µs) becomes
 * iterations, so the spin reads no clock. */
export const SPIN_PROBE_ITERATIONS = 20000;

/** How long a worker probes when it calibrates its spin (see worker/runtime.ts); the
 * wasm core tiered up after about 0.7 ms of probing (Node 22, Apple silicon). */
export const SPIN_CALIBRATION_MS = 2;

/** Worker records per unit of maxThreads. A terminated worker keeps its record (wasm
 * stack, inbox, futex word) until its 'exit' event, so replacements need spare ones. */
export const RECORDS_PER_THREAD = 2;

/** Ceiling on tasks in flight at once (each holds a slot until its result is read).
 * Beyond it, a task the balancer placed waits in the queue for a free slot. */
export const MAX_IN_FLIGHT = 4096;

/** Interval at which `terminate()` is repeated until a worker exits (pool/terminate.ts).
 * A normal exit lands within a few ms, so the repeat only fires for a lost request. */
export const TERMINATE_REPEAT_MS = 100;
