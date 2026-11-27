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

/** Iterations of the idle spin's check timed once per worker to convert the spin budget
 * (µs) into iterations, so the spin reads no clock (after one untimed warm-up run). */
export const SPIN_PROBE_ITERATIONS = 20000;

/** Worker records per unit of maxThreads. A terminated worker keeps its record (wasm
 * stack, inbox, futex word) until its 'exit' event, so replacements need spare ones. */
export const RECORDS_PER_THREAD = 2;

/** Ceiling on tasks in flight at once (each holds a slot until its result is read).
 * Beyond it, a task the balancer placed waits in the queue for a free slot. */
export const MAX_IN_FLIGHT = 4096;
