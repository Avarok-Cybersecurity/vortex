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

/** Iterations of the idle spin's check in a worker's first timed probe; the spin budget
 * (µs) becomes iterations, so the spin reads no clock (worker/spin_rate.ts). */
export const SPIN_PROBE_ITERATIONS = 256;

/** A probe shorter than this is not a measurement; it is repeated with more iterations. */
export const SPIN_PROBE_MIN_US = 5;

/** How long a probe lasts once the rate is known. */
export const SPIN_PROBE_TARGET_US = 20;

/** Upper bound of a probe's iterations (a probe that never reaches SPIN_PROBE_MIN_US). */
export const SPIN_PROBE_MAX_ITERATIONS = 1 << 20;

/** A worker measures its spin at idle wait 1, 2, 4, ... and from here on at this interval.
 * Short, because the engine makes the check several times faster at moments nobody can
 * predict, and every idle wait until the next measurement spins that many times too short
 * and sleeps. A measurement is a spin over the inbox plus three readings of the clock. */
export const SPIN_PROBE_MAX_INTERVAL = 16;

/** Worker records per unit of maxThreads. A terminated worker keeps its record (wasm
 * stack, inbox, futex word) until its 'exit' event, so replacements need spare ones. */
export const RECORDS_PER_THREAD = 2;

/** Ceiling on tasks in flight at once (each holds a slot until its result is read).
 * Beyond it, a task the balancer placed waits in the queue for a free slot. */
export const MAX_IN_FLIGHT = 4096;

/** Interval at which `terminate()` is repeated until a worker exits (pool/terminate.ts).
 * A normal exit lands within a few ms, so the repeat only fires for a lost request. */
export const TERMINATE_REPEAT_MS = 100;

/** One task in this many is timed, to scale a worker's idle spin by how long its tasks
 * take (worker/spin_share.ts): two readings of the clock, about 0.2 µs, every 16 tasks. */
export const TASK_TIME_EVERY = 16;
