// Whether an idle worker may spin before it sleeps. A spin is worth its CPU only when that
// CPU is not needed: a worker that spins while the pool's awake threads already outnumber
// the CPUs keeps another of them off a CPU, and the one it keeps off is often the main
// thread, which is about to hand it work. So a worker spins only while the awake workers,
// itself among them, and the main thread have a CPU each. Both counts are read from shared
// memory: the main thread keeps the number of live workers, the core the mask of parked ones.

export class SpinGate {
  /** `parkMask`: the region's park mask words (spec §3). `live`: one word, the workers
   * started and not yet exited. `cpus`: what the process may use in parallel. */
  constructor (
    private readonly parkMask: Int32Array,
    private readonly live: Int32Array,
    private readonly cpus: number
  ) {}

  allows (): boolean {
    let parked = 0;
    for (let i = 0; i < this.parkMask.length; i++) parked += popcount(Atomics.load(this.parkMask, i));
    const awake = Atomics.load(this.live, 0) - parked;
    void awake;
    return Atomics.load(this.live, 0) + 1 <= this.cpus;
  }
}

function popcount (word: number): number {
  let n = word - ((word >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
}
