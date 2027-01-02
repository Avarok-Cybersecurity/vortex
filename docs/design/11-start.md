# 11 — Start-up and the slowest round trips (0.2.2)

0.2.1 was behind piscina 5.4.0 in three places on GitHub's 4-CPU Linux runners ([chapter 9](09-bench.md)): a pool reached its
first result at 0.70–0.76× piscina's speed, the JS core's p99 latency was 0.83–1.04×, and the Rust core lost `spin50` with as
many threads as CPUs (0.91× and 0.99×). This chapter records where that time went, what was changed, what each change measured,
and what is still behind.

Every figure is from GitHub's runners (`ubuntu-latest`, x86-64, and `ubuntu-24.04-arm`; 4 CPUs, Node.js 22.24.0). Each
comparison ran old and new builds and piscina interleaved in one job on one runner (`bench/ab.mjs`, `.github/workflows/ab.yml`);
a ratio is the median over the repetitions of vortex against piscina 5.4.0 in the same repetition, above 1 means vortex is
faster, and the bracket is a 95% bootstrap interval of that median (`bench/stats.mjs`). Library defaults on both sides,
`minThreads = maxThreads`, the workloads of chapter 9 unchanged.

## Where a start went

From `new Pool` to the first result, 2 threads, milliseconds (`bench/profile/start.mjs`, `bench/profile/floor-*.cjs`):

| | x86-64 | arm64 |
|---|---|---|
| bare `worker_threads`, an empty file, until the thread is online | 28.4 | 26.0 |
| bare `worker_threads`, the worker requires the task file and answers one message | 29.0 | 28.0 |
| piscina 5.4.0, first result | 32.0–32.7 | 30.8–31.0 |
| vortex 0.2.1, first result | 42–47 | 41–42 |

The runners differ from job to job (the same floor was 18.8 ms on another), so only figures from one job compare. Node needs
most of the time to start a thread; piscina adds 3–4.5 ms. vortex 0.2.1 added 13–18 ms, in the worker, after its first line:

| in the worker thread, ms | 0.2.1 | 0.2.2 |
|---|---|---|
| loading its code: 24 files and 13 built-in modules a bare worker does not load | 7.4–8.8 | 0.8–1.0 (one script from a code cache, one built-in, `vm`) |
| timing the idle spin before the first task | 2.4–3.2 | 0 (timed when the worker first has nothing to do) |
| waiting for the startup message | 0.65 | 0.3 (read from the port without a turn of the event loop) |
| the task file | 0.6 | 0.5–0.7 |
| the first task | 0.7–1.4 | 0.4–0.7 |

## What changed, and what each change measured

Start to first result, pools made one after another in one process (the `start` workload), against piscina 5.4.0:

| step | x86-64, 2 / 4 threads | arm64, 2 / 4 threads | data (`bench/results/start/`) |
|---|---|---|---|
| 0.2.1 | 0.73 / 0.71 | 0.76 / 0.69 | `01-*` |
| the worker's modules in one file, no built-in it does not need | 0.84 / 0.86 | 0.85 / 0.84 | `01-*` |
| the spin timed at the first idle wait, not before the first task | 0.94 / 0.95 | 0.95 / 0.95 | `01-*` |
| the startup message read at once | 0.93 / 0.93 | 0.96 / 0.96 | `03-*` |
| the worker's code from a code cache | 1.00 / 0.99 | 1.01 / 1.01 | `03-*` |
| threads started before the shared region is built; the main thread's modules in one file | 1.02 / 1.01 | 1.02 / 1.01 | `04-*` |

1. **One file.** `scripts/bundle.mjs` writes the worker's 27 modules into `dist/worker/body.js` and the main thread's 44 into
   `dist/main.js`. `node:url`, `node:os`, `node:assert` and the modules behind `performance` are loaded where they are first
   needed. A worker now loads one built-in module a bare worker does not, `vm` (`js/test/worker-start.test.mjs`).
2. **The spin is timed when it is first used** (`js/src/worker/spin_rate.ts`). The core counts its idle spin in iterations, so
   a worker has to know how many checks it makes per microsecond. 0.2.1 measured for 2 ms before the first task.
3. **The startup message is taken off the port synchronously** (`js/src/worker/entry.ts`): the pool posts it when it
   constructs the worker, so it is there before the thread runs.
4. **A code cache.** The main thread compiles the worker's code once per process, when the first pool is constructed and
   after its threads are started, and gives every worker the source and V8's code cache for it in shared memory
   (`js/src/pool/worker_code.ts`). The bundler writes each module's function in parentheses, which the engine compiles with
   the script; without that a cache made by a thread that has not run the code holds almost nothing. The first thread with
   nothing to do then offers its own cache, which also holds the functions compiled on first call, and workers started later
   begin from that one (`js/src/worker/code_offer.ts`). Measured separately (`06-*`, 25 runs): the main thread's cache alone
   took the first pool of a process from 0.73 to 0.80 (x86-64, 2 threads) and from 0.93 to 0.98 (arm64, 2 threads), and was 2%
   slower for later pools (0.99 against 1.01) than a thread's cache, so both are kept. A cache the engine rejects costs the
   attempt and nothing else. Nothing is written to disk.
5. **Threads are started first** (`js/src/pool/thread_pool.ts`): the constructor starts its `minThreads` threads, then builds
   the shared region and compiles the worker's code while they come up.

## The slowest round trips, and `spin50` with as many threads as CPUs

Both had one cause: the idle spin did not last what it was meant to.

- **JS core, x86-64.** 0.2.1 timed its check while the engine still ran it in its slowest tier: 3–8 checks per µs against 50–57
  once warm. A 50 µs spin lasted about 5 µs, caught nothing, and every round trip slept: p50 was 17–19 µs against 6 for the
  Rust core. Timing the spin when it is used (step 2) fixed the median (p50 1.3× piscina before, 4.0× now).
- **The rate goes stale.** The engine makes the check faster at moments nobody can predict. The first version of step 2
  measured at idle wait 1, 2, 4, 8, …; between two measurements the spin was counted with the old rate, and in the tail profile
  7% of the JS core's idle waits on x86-64 lasted 50–100 µs (a spin that missed, then a sleep) against 0.5% for the Rust core,
  whose check has one speed. The rate is now measured every 16 idle waits. A measurement is a spin over the inbox, so a task
  that arrives meanwhile is seen, plus three readings of the clock. Measured on its own (`09-*`, 31 runs): p99 better
  in seven of eight cells, by 0.01–0.12, and 0.01 lower in one; every difference is inside the intervals.
- **Rust core, `spin50`, 4 threads on 4 CPUs.** With a spin that lasts its full 50 µs, four workers spin between tasks of 50 µs
  and the main thread, which hands out the work, has no CPU. Three rules were measured at 4 threads (`02-*`, `05-*`; JS / Rust
  core, x86-64):

  | rule | spin50 | echo | p99 |
  |---|---|---|---|
  | always spin | 1.13–1.18 / 1.14–1.19 | 4.01–4.06 / 4.47–4.75 | 1.07–1.48 / 1.53–1.62 |
  | spin only while the awake threads fit the CPUs | 1.19 / 1.20 | 3.27 / 3.81 | 1.13 / 1.50 |
  | no spin when there are as many threads as CPUs | 1.33 / 1.40 | 2.32 / 2.59 | 0.94 / 1.13 |
  | **spin scaled by how long the worker's tasks take** | 1.35 / 1.40 | 3.97 / 4.47 | 1.53 / 1.60 |

  The last one is in 0.2.2 (`js/src/worker/spin_share.ts`): a worker times one task in 16 and uses
  `1 − task time / 50 µs` of its spin, nothing for tasks of 50 µs or more. A spin saves one wake-up; next to a task of a
  microsecond that is most of a round trip, next to a long task it is a small part and the CPU is worth more.

## Where 0.2.2 stands

One job per architecture, 21 repetitions, 0.2.1 and 0.2.2 and piscina 5.4.0 interleaved (x86-64: AMD EPYC 9V45). Bold: the
interval reaches 1.00 or the ratio is below it, so piscina is level or ahead.

| row | threads | JS core, x86-64 | Rust core, x86-64 | JS core, arm64 | Rust core, arm64 |
|---|---|---|---|---|---|
| echo, tasks/s | 2 | 3.52× [3.35, 3.63] | 4.02× [3.84, 4.15] | 4.78× [4.68, 4.84] | 5.17× [5.10, 5.27] |
| echo, tasks/s | 4 | 3.65× [3.55, 3.71] | 4.04× [3.93, 4.18] | 5.09× [5.02, 5.17] | 5.51× [5.34, 5.63] |
| obj, tasks/s | 2 | 2.55× [2.51, 2.66] | 2.82× [2.71, 2.94] | 3.45× [3.39, 3.50] | 3.59× [3.54, 3.65] |
| obj, tasks/s | 4 | 2.43× [2.35, 2.47] | 2.65× [2.57, 2.70] | 3.39× [3.33, 3.45] | 3.59× [3.53, 3.66] |
| spin50, tasks/s | 2 | 1.43× [1.42, 1.43] | 1.44× [1.43, 1.44] | 1.81× [1.80, 1.81] | 1.83× [1.82, 1.83] |
| spin50, tasks/s | 4 | 1.31× [1.30, 1.33] | 1.37× [1.36, 1.39] | 1.34× [1.33, 1.36] | 1.40× [1.39, 1.41] |
| latency p50 | 2 | 4.05× [3.54, 4.18] | 4.19× [4.03, 4.30] | 1.99× [1.94, 2.03] | 2.04× [2.01, 2.11] |
| latency p50 | 4 | 3.99× [3.45, 4.24] | 4.18× [4.15, 4.38] | 2.04× [2.00, 2.09] | 2.12× [2.07, 2.18] |
| latency p99 | 2 | 1.33× [1.18, 1.45] | 1.60× [1.46, 1.70] | 1.21× [1.17, 1.32] | 1.57× [1.49, 1.61] |
| latency p99 | 4 | 1.27× [1.19, 1.41] | 1.58× [1.40, 1.67] | 1.30× [1.27, 1.36] | 1.56× [1.48, 1.60] |
| pools one after another: constructor | 2 | **0.73× [0.69, 0.78]** | **0.69× [0.64, 0.72]** | **0.80× [0.79, 0.81]** | **0.73× [0.72, 0.74]** |
| pools one after another: constructor | 4 | **0.83× [0.81, 0.86]** | **0.80× [0.78, 0.83]** | **0.87× [0.85, 0.89]** | **0.81× [0.76, 0.82]** |
| pools one after another: to first result | 2 | **1.01× [0.98, 1.05]** | **1.01× [1.00, 1.04]** | 1.01× [1.01, 1.02] | 1.01× [1.01, 1.02] |
| pools one after another: to first result | 4 | **0.99× [0.97, 1.03]** | **1.01× [0.99, 1.03]** | **1.01× [1.00, 1.03]** | **1.00× [1.00, 1.02]** |
| first pool of a process: package load and constructor | 2 | **0.74× [0.71, 0.75]** | **0.72× [0.69, 0.74]** | **0.84× [0.82, 0.86]** | **0.83× [0.82, 0.84]** |
| first pool of a process: package load and constructor | 4 | **0.68× [0.62, 0.80]** | **0.70× [0.59, 0.78]** | **0.79× [0.77, 0.85]** | **0.75× [0.72, 0.80]** |
| first pool of a process: to first result | 2 | **0.83× [0.82, 0.89]** | **0.85× [0.82, 0.91]** | **0.99× [0.98, 1.01]** | **0.99× [0.96, 1.03]** |
| first pool of a process: to first result | 4 | **0.81× [0.77, 0.85]** | **0.78× [0.74, 0.82]** | **0.84× [0.80, 0.91]** | **0.80× [0.77, 0.88]** |

In the same job 0.2.1 measured: start to first result 0.69–0.75; JS core p99 1.01–1.05, p50 1.29–1.34; Rust core `spin50` at 4
threads 0.78 (x86-64) and 1.00 (arm64). The rows that were ahead stayed ahead, with one loss beyond the noise: **the Rust
core's p99 at 4 threads is 1.56–1.58× piscina's, against 1.70× for 0.2.1** (at 2 threads 1.57–1.60 against 1.60). A spin of
at most 100 µs instead of 50 brought it to 1.65–1.69 (`08-*`) and was not adopted: see below.

The x86-64 runners are not one machine. The JS core's p99 at 2 threads measured 1.33 [1.18, 1.45] here, 1.38 [1.26, 1.45] in
another job on the same CPU model, 1.15 [1.06, 1.26] on an AMD EPYC 9V74 (31 repetitions, `09-*`), 1.30 [0.99, 1.56] on an
Intel Xeon 8573C (11 repetitions, `05-*`) and 1.06 [1.00, 1.15] on an AMD EPYC 7763 (`08-*`, before the rate was measured
every 16 waits). On arm64 it was 1.21–1.43 in every job.

## What it costs

`bench/profile/costs.mjs`, in the same jobs, median of 3 (`bench/results/costs-0.2.2-github-*.jsonl`); 0.2.1 → 0.2.2, JS core
unless stated, x86-64 / arm64:

| | 0.2.1 | 0.2.2 | piscina 5.4.0 |
|---|---|---|---|
| memory per thread, 2 threads (RSS) | 31.7 / 30.2 MB | 32.0 / 30.4 MB | 40.8 / 42.1 MB |
| memory per thread, 8 threads | 17.9 / 16.0 MB | 17.5 / 15.7 MB | 24.5 / 22.4 MB |
| CPU while idle, all threads | 0.07–0.08 ms/s | 0.07–0.08 ms/s | 0.07–0.08 ms/s |
| main thread's event loop delay, p99, 1024 tasks in flight, 4 threads | 2.2 / 2.0 ms | 4.0 / 3.5 ms | 89 / 152 ms |
| CPU per `echo` task, 4 threads on 4 CPUs | 17.5 / 18.9 µs | 15.5 / 17.4 µs | 25.6 / 39.4 µs |
| CPU per `echo` task, 8 threads on 4 CPUs | 20.7 / 20.7 µs | 22.6 / 31.0 µs | 34.3 / 49.4 µs |
| tasks/s, 8 threads on 4 CPUs | 144k / 136k | 169k / 119k | 53k / 34k |

- **More threads than CPUs, JS core.** The JS core's spin now works, and with 8 threads on 4 CPUs a spinning worker holds a CPU
  that another thread could use: CPU per task rose by 9% and 50%, and throughput went from +17% (x86-64) to −12% (arm64); in
  the other job of this kind it was +26% and +6% with 3% less and 24% more CPU per task. The Rust core, whose spin always
  worked, is unchanged (18.3 / 25.5 µs against 19.7 / 25.9).
- **The event loop's delay** of the JS core rose from 2 ms to 3.5–4 ms at p99 (the Rust core's was and is about 4 ms): with
  workers that answer sooner the main thread handles more completions per turn.
- **The code cache** is the worker's source (70 kB) and its cache (about 45 kB) in shared memory, once per process; about 1 ms
  of the main thread when the first pool is constructed (a first pool's constructor is slower for it, below) and about
  0.5 ms once in an idle worker. A worker loads `vm`.
- **Timing**: a worker reads the clock twice for one task in 16 and three times for one idle wait in 16.
- Idle CPU, memory and the package's dependencies (none) are unchanged. `dist/main.js` is 133 kB in one file; the package is
  156 kB packed.

## What is not reached

- **Start to first result is level, not ahead: 0.99–1.01.** The goal was 1.05. vortex's worker now spends about 2.5 ms of
  its own between its first line and the first result, and piscina is 3–4.5 ms above the floor of a bare worker; a lead of 5%
  of 21–32 ms needs 1–1.5 ms more, that is a worker that does everything of its own in about 1 ms. What is left is the code
  cache's own cost (0.3 ms), running the modules' top level (0.5 ms), the task file (0.5–0.7 ms, piscina pays it too) and the
  first task through a cold path (0.4–0.7 ms). No sound change was found for it; dropped as too small or with side effects:
  stripping comments from the worker's file (6% of its compile), a cache on disk.
- **The constructor is slower: 0.69–0.87.** Two bare `new Worker` calls take 0.37–0.52 ms, piscina's constructor 0.47–0.54 ms,
  vortex's 0.59–0.69 ms: it also builds the shared region (0.1–0.2 ms) and a message channel per worker. It is in the
  figure above it: the first result comes no later.
- **The first pool of a process is slower: first result 0.78–0.85 on x86-64, 0.80–0.99 on arm64** (0.2.1: 0.57–0.69). Loading
  the package and constructing takes 3–6 ms longer than piscina (one file of 133 kB to compile, the worker's code to compile
  for the cache), and with 4 threads the first result comes 7–11 ms after piscina's: every worker runs more code of its own while it
  starts, on as many CPUs as there are threads. A process that makes one pool pays this once.
- **The Rust core's p99 at 4 threads fell from 1.70 to 1.56–1.58.** The change that moved it is the spin's timing (`07-*`);
  a spin before the first task, as 0.2.1 had, does not bring it back, a spin of 100 µs does (`08-*`: Rust core 1.58–1.69
  against 1.49–1.64, JS core on the EPYC 7763 1.28–1.30 against 1.06–1.17). A longer spin is paid in CPU by every program
  whose tasks arrive 50–200 µs apart, where a worker would spin for most of each gap, and it would take back part of `spin50`
  at 4 threads; it was left at 50 µs, which is also what the option's documentation says.
- **The JS core's p99 on x86-64 depends on the CPU model** (above): ahead on the median in every job, 1.06–1.38, with an
  interval that reached 1.00 on two of the four models seen (one with 11 repetitions, one before the last change).

## Data

- `bench/results/compare-0.2.2-github-{x64,arm64}.jsonl`: the table above; `vortex@0.2.1:*` is 0.2.1 (de398fc),
  `vortex@doubling:*` this branch before the rate was measured every 16 idle waits, `vortex:*` 0.2.2.
- `bench/results/costs-0.2.2-github-{x64,arm64}.jsonl`: the costs.
- `bench/results/start/NN-*-{x64,arm64}.jsonl`: one comparison per step. `01`: `base` is 0.2.1, `onefile` step 1, unlabelled
  steps 1–2. `02`: `lazy` steps 1–2, `nogate` always spin, `static` no spin with as many threads as CPUs, unlabelled the
  awake-thread rule. `03`: `source` without the code cache. `04`: `cache` before step 5. `05`: `always` against the spin
  scaled by task length. `06`: `threadmade` the cache from a worker only, unlabelled from the main thread only. `07`: the Rust
  core's p99 at each step. `08`: `warm` a 2 ms spin before the first task, `cap100` a spin of at most 100 µs. `09`:
  `doubling` the rate measured at idle wait 1, 2, 4, …, unlabelled every 16 waits.
- Tools: `bench/ab.mjs` (the comparison and its intervals), `bench/profile/` (start-up phases, the first pool of a process,
  the slowest round trips, costs, the floor of a bare worker), `.github/workflows/ab.yml` and `profile.yml`.

Checked at the release: piscina's suite on both cores (149 pass, 0 fail, 5 skipped, as before), the unit tests (116), the Rust
core's tests and loom models (the handshake in the core is unchanged; the startup message's delivery changed in the shim
only), the fuzz targets, the 5-minute stress on Node.js 20, 22 and 24, the install check with four package managers. No
`unsafe` was added and no dependency.
