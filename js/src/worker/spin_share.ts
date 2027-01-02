// How much of its idle spin a worker uses, by how long its tasks take. A spin can save one
// wake-up and holds a CPU for as long as it lasts. Next to tasks of a microsecond the
// wake-up is most of a round trip; next to tasks that take as long as the whole spin it is
// a small part, and the CPU is what a busy pool is short of: the main thread, which hands
// out the work, shares the CPUs with the spinning workers. So the spin shrinks as the tasks
// grow, to nothing at the spin cap. One task in TASK_TIME_EVERY is timed, so that the clock
// costs a task nothing to speak of.
import { TASK_TIME_EVERY } from '../config/tuning';

export class SpinShare {
  #untilTimed = 1;
  #taskUs = 0;

  /** `capUs`: the longest spin (µs). `now`: a monotonic clock in ms. */
  constructor (readonly capUs: number, readonly now: () => number) {}

  /** Call as a task starts. Returns its start if this task is timed (give it to `end`),
   * otherwise a negative number. */
  begin (): number {
    if (--this.#untilTimed > 0) return -1;
    this.#untilTimed = TASK_TIME_EVERY;
    return this.now();
  }

  end (startedAt: number): void {
    this.#taskUs = (this.now() - startedAt) * 1000;
  }

  /** The part of the spin to use, from 1 (tasks take no time) to 0 (as long as the cap). */
  get share (): number {
    return Math.max(0, 1 - this.#taskUs / this.capUs);
  }
}
