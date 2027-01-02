// How many checks per microsecond this thread's idle spin makes. The core counts the spin
// in iterations (it reads no clock), so the worker times the same check and hands the core
// a rate. Nothing is measured before the first task: the first measurement is taken when
// the worker first has nothing to do, and it is repeated at idle wait 2, 4, 8 and then
// every SPIN_PROBE_MAX_INTERVAL waits for as long as the worker lives, because the engine
// makes the check faster while it runs (0.2.1 measured once, at start, and on x86-64 the
// JS core's spin then lasted a tenth of its budget). Each measurement is a spin over the
// inbox, so a task that arrives meanwhile is seen.
import {
  SPIN_PROBE_ITERATIONS, SPIN_PROBE_MAX_INTERVAL, SPIN_PROBE_MAX_ITERATIONS, SPIN_PROBE_MIN_US,
  SPIN_PROBE_TARGET_US
} from '../config/tuning';

/** Runs the idle spin's check up to `iterations` times, stopping at the first that finds
 * work; returns how many checks that leaves unmade (0: none found work). */
export type Probe = (iterations: number) => number;
/** Milliseconds from any fixed point. */
export type Clock = () => number;

/** Growth of a probe that was too short to time. */
const TOO_SHORT_FACTOR = 8;

export class SpinRate {
  #perUs = 0;
  #idles = 0;
  #due = 1;
  #iterations = SPIN_PROBE_ITERATIONS;

  constructor (private readonly probe: Probe, private readonly now: Clock) {}

  /** Checks per µs: the fastest measured so far, 0 before the first measurement. */
  get perUs (): number { return this.#perUs; }

  /** Call before each idle wait. True: work arrived while measuring, do not wait. */
  beforeWait (): boolean {
    if (++this.#idles < this.#due) return false;
    this.#due = Math.min(this.#due * 2, this.#idles + SPIN_PROBE_MAX_INTERVAL);
    for (;;) {
      const iterations = this.#iterations;
      // Two readings in a row time the clock itself: it is read a few times per worker, so
      // its code is never warm and one reading can cost a few µs.
      const before = this.now();
      const start = this.now();
      const found = this.probe(iterations);
      const us = (this.now() - start - (start - before)) * 1000;
      // The spin stops at the first check that finds work, so the checks before it were
      // made in `us`: a probe cut short by a task is a measurement too, if long enough.
      const checks = iterations - found;
      if (us >= SPIN_PROBE_MIN_US) {
        this.#perUs = Math.max(this.#perUs, Math.round(checks / us), 1);
        this.#iterations = Math.min(Math.max(this.#perUs * SPIN_PROBE_TARGET_US, SPIN_PROBE_ITERATIONS), SPIN_PROBE_MAX_ITERATIONS);
      } else if (found === 0 && iterations < SPIN_PROBE_MAX_ITERATIONS) {
        this.#iterations = Math.min(iterations * TOO_SHORT_FACTOR, SPIN_PROBE_MAX_ITERATIONS);
        continue;
      }
      return found > 0;
    }
  }
}
