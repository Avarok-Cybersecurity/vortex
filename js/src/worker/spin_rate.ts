// How many checks per microsecond this thread's idle spin makes. The core counts the spin
// in iterations (it reads no clock), so the worker times the same check and hands the core
// a rate. Nothing is measured before the first task: the first measurement is taken when
// the worker first has nothing to do, and it is repeated at every doubling of its idle
// waits, because the engine makes the check faster while it runs (0.2.1 measured once,
// at start, and on x86-64 the JS core's spin then lasted a tenth of its budget). Each
// measurement is a spin over the inbox, so a task that arrives meanwhile is seen.
import {
  SPIN_PROBE_ITERATIONS, SPIN_PROBE_MAX_INTERVAL, SPIN_PROBE_MAX_ITERATIONS, SPIN_PROBE_MIN_US,
  SPIN_PROBE_TARGET_US
} from '../config/tuning';

/** Runs the idle spin's check `iterations` times; how many of them found work. */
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
      const start = this.now();
      if (this.probe(iterations) > 0) return true;
      const us = (this.now() - start) * 1000;
      if (us < SPIN_PROBE_MIN_US && iterations < SPIN_PROBE_MAX_ITERATIONS) {
        this.#iterations = Math.min(iterations * TOO_SHORT_FACTOR, SPIN_PROBE_MAX_ITERATIONS);
        continue;
      }
      this.#perUs = Math.max(this.#perUs, Math.round(iterations / us), 1);
      this.#iterations = Math.min(Math.max(this.#perUs * SPIN_PROBE_TARGET_US, SPIN_PROBE_ITERATIONS), SPIN_PROBE_MAX_ITERATIONS);
      return false;
    }
  }
}
