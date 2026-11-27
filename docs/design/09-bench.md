# 09 — Phase 3 benchmarks

Branch `phase-3-bench`. Harness: `bench/` (cell, run, report, impls, mini/). Raw data:
`bench/results/bench-results-t{4,8}.jsonl`, one line per cell with the Node version, CPU
and 1-min load before and after.

## Method

- **Machine:** Apple M4 Pro (12 cores, 8P+4E), 48 GB, Node v22.23.3. Every cell runs in a
  fresh process.
- **Gate (before and after every cell):** 1-min load < 15 and no GitHub Actions
  `Runner.Worker` process. A cell that fails the gate afterwards is discarded and re-run.
  In this run 250 of 250 cells were kept, the gate never closed, and load stayed between
  2.2 and 3.7. Both gate conditions were negative-controlled: a limit of 0.01 blocked every
  cell, and a decoy process named `Runner.Worker` blocked every cell. Both were restored
  byte-identical by sha256.
- **Fixed iterations:** echo 200,000 tasks, obj 100,000 and spin50 40,000, each with 1,024
  in flight; latency is 20,000 sequential round trips. Every cell has a warmup and 5
  repetitions, with implementations interleaved within each repetition. Pools run at
  min = max = threads, with library defaults otherwise.
- **Implementations:**
  - Full pools: vortex 0.1.0 (master 301a246, push, `atomics: 'sync'` default),
    piscina 5.3.2, tinypool 2.2.0 and workerpool 10.0.3.
  - Ablation pools share one minimal engine (`bench/mini/`): least-busy placement of one
    task per idle worker, a single `Atomics.waitAsync` for completions, lane-1 values
    only, and no async resources, abort, queue limits or port. Three backends:
    - **mini-wasm-push**: the shipped Rust/wasm core, push.
    - **mini-wasm-pull**: the same core with pull and prefetch (256-slot ring).
    - **mini-js-push**: the same push algorithms in plain JS Atomics over a
      SharedArrayBuffer.

## Results (median of 5, min–max in brackets)

Throughput is in tasks/s. Latency is a sequential round trip.

| workload | threads | vortex | piscina | tinypool | workerpool | mini-wasm-push | mini-wasm-pull | mini-js-push |
|---|---|---|---|---|---|---|---|---|
| echo | 4 | 121k (121–124k) | 130k (127–134k) | 205k (202–211k) | 181k (178–184k) | 1.62M (1.60–1.64M) | 1.70M (1.69–1.76M) | 1.74M (1.64–1.84M) |
| echo | 8 | 99k (98–99k) | 106k (105–109k) | 178k (177–179k) | 164k (164–166k) | 1.42M (1.41–1.42M) | 1.11M (1.11–1.12M) | 1.79M (1.76–1.82M) |
| obj | 4 | 107k (106–109k) | 122k (120–124k) | 204k (196–205k) | 176k (170–178k) | — | — | — |
| obj | 8 | 90k (90–91k) | 104k (99–106k) | 177k (176–177k) | 156k (155–158k) | — | — | — |
| spin50 | 4 | 50.3k | 55.6k | 56.7k | 55.7k | 53.7k | **77.4k** | 53.6k |
| spin50 | 8 | 67.6k | 83.6k | 98.6k | 90.3k | 90.0k | **154.0k** | 90.8k |
| latency p50/p99 µs | 4 | 18.3 / 36.6 | 11.7 / 19.7 | 10.3 / 16.7 | 9.5 / 16.9 | 14.6 / 27.3 | 17.3 / 30.8 | 14.5 / 27.0 |
| latency p50/p99 µs | 8 | 18.7 / 41.2 | 13.7 / 23.9 | 10.5 / 17.5 | 9.5 / 17.6 | 14.6 / 27.2 | 22.8 / 56.6 | 14.6 / 24.3 |

spin50's ideal is threads / 50 µs, which is 80k (4 threads) and 160k (8 threads). obj
returns an object, which the ablation pools cannot carry.

## What this proves (on this machine, these workloads, Node 22)

1. **vortex as shipped is not fast.** It is the slowest of the four full pools in every
   cell: below piscina by 7–19% on throughput, and its p50 latency is about 1.6× piscina's
   and about 1.9× workerpool's. tinypool leads throughput and workerpool leads latency.
2. **The cost is in the JS shim, not the core.** The same core under a minimal engine runs
   echo 13–14× faster than vortex. Profile of the vortex echo cell:
   - Main thread: 16% self time in the per-dispatch `get interface` object (inherited
     from piscina's balancer contract), plus microtask and resource overhead.
   - Worker: two-thirds of samples are `performance.now` calls made from the wasm idle
     spin through the `vortex_now_us` import.
3. **Rust/wasm contributes nothing measurable here.** mini-js-push is equal to or faster
   than mini-wasm-push in every cell (echo at 8 threads: 1.79M vs 1.42M). Both carry the
   same algorithms, so the difference is the JS↔wasm call boundary and imports.
4. **Push vs pull:**
   - Pull with prefetch wins CPU-bound throughput clearly. It is near ideal: 77k of 80k
     and 154k of 160k, against about 54k and 90k for push.
   - Push wins latency (14.6 vs 17.3–22.8 µs p50) and empty-task throughput at 8
     threads.
   - The push engine places one task per idle worker, so a worker idles for one
     round trip between tasks. That is a property of push without per-worker depth.
5. **Futex wake vs port message:** even the minimal shared-memory engine's single round
   trip (14.6 µs) is slower than workerpool's and tinypool's port round trip (9.5–10.5 µs),
   so the waitAsync + wait32 wake path does not beat MessagePort for isolated tasks.

## What this does not prove

- **No "fastest" claim of any kind.** The measured shared-memory engines beat the full
  pools only on trivial-task throughput. They are not drop-in pools (no async hooks,
  abort, queues, transfer or arbitrary values), so their numbers bound what a shim could
  reach. They are not results for a product.
- **One machine, one Node version, one OS.** Linux/x86, Node 20 or 24, and E-core
  scheduling effects were not measured. No large payloads, transfers, many-pool or
  long-running mixed workloads were measured.
- **Library defaults only.** No tuning was done for any library, including vortex's
  spin cap.

## Consequences for the plan (for the coordinator to decide)

- **2d (lane 2, wasm-side codecs):** the data argues against putting more on the JS↔wasm
  boundary. Every move so far has lost to plain JS.
- **Push vs pull:** keep push for placement and latency, add per-worker prefetch depth
  (≥2) so CPU-bound workers never idle a round trip. Alternatively make pull the
  throughput mode; the ablation shows it reaching about 96% of ideal.
- **Shim:**
  - Remove the per-dispatch interface allocation (cache it per worker).
  - Stop calling `performance.now` per spin iteration from wasm (count spins, or read a
    shared clock word).
  - Re-measure after each change.
- **Language:** the honest options are a plain-JS core (measured equal or faster), or
  keeping Rust only if a later workload shows a wasm win.
