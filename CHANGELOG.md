# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.2] - 2027-01-02

Measured against piscina 5.4.0 on GitHub's 4-CPU Linux runners, x86-64 and arm64, 2 and 4 threads, 21 runs, 0.2.1 in the same
jobs ([chapter 11](docs/design/11-start.md) has every cell with its 95% interval, the cost of each change and the raw data).

### Changed

- **A pool starts as fast as piscina's.** From the constructor to the first result, pools made one after another: 0.99–1.01×
  piscina's speed (0.2.1: 0.69–0.75×). The worker's code is one file, loads one built-in module a bare worker does not (`vm`),
  is compiled once per process and given to every worker as a code cache in shared memory; the idle spin is timed when it is
  first used, not for 2 ms before the first task; threads are started before the shared region is built.
- **The first pool of a process** reaches its first result at 0.78–0.99× piscina's speed (0.2.1: 0.57–0.69×).
- **The idle spin is scaled by how long a worker's tasks take**: the whole 50 µs next to tasks of a microsecond, nothing next to
  tasks of 50 µs or more. With as many threads as CPUs the Rust core's `spin50` went from 0.78× and 1.00× piscina's throughput
  to 1.37× and 1.40×.

### Fixed

- **The default core's idle spin lasted about a tenth of its 50 µs** on x86-64 Linux, so every round trip slept: its check was
  timed while the engine still ran it in its slowest tier. The rate is now measured when the spin is used and again every 16
  idle waits. Median latency went from 1.3× to 2.0–4.1× piscina's, p99 from 1.01–1.05× to 1.2–1.3×, and `echo` at 4 threads from
  2.8× and 3.6× to 3.65× and 5.1×.

### Still behind or lost

- The constructor alone takes longer than piscina's (0.69–0.87×), and the first pool of a process is slower (above).
- The Rust core's p99 latency at 4 threads is 1.56–1.58× piscina's; 0.2.1's was 1.70×.
- With 8 threads on 4 CPUs the default core uses 9–50% more CPU per task than 0.2.1, now that its spin works, for −12% to +26%
  throughput.

## [0.2.1] - 2027-01-02

### Fixed

- **vortex 0.2.0, and every version before it, could throw `vortex core: inbox full: more tickets than slots` and end the
  process under ordinary load** (with `core: 'rust'`, a WebAssembly trap). It took one worker busy with a long task while others
  ran many short ones: a task queued behind the long one and then given to an idle worker left an entry behind, and after a few
  of them the long worker's inbox was full. With two threads that inbox has four places. A task taken back now keeps its slot until the
  worker has passed its entry, and no second task is queued behind that worker until then. Both cores are fixed. Update from
  any earlier version.
- The Rust core's shared queue, which the npm package does not use, could fail in the same way when many tasks were cancelled
  behind one that waited.

### Added

- Fuzz targets for both ways the core hands out tasks and for the histograms, on every change and every week (`fuzz/`), a loom
  model of taking a task back while its worker looks, and a five-minute stress run on Node.js 20, 22 and 24
  (`.github/workflows/stress.yml`).
- Measured against piscina 5.3.2 and 5.4.0 on GitHub's Linux runners; the cells where vortex is behind are in the README and in
  [the benchmark chapter](docs/design/09-bench.md).

## [0.2.0] - 2027-01-01

### Added

- Releases publish from GitHub Actions (`.github/workflows/release.yml`) with npm trusted
  publishing and provenance, and only from a release tag; no npm token is stored.
- CI installs the packed package with npm 10 and 11, pnpm, Yarn 1 and Yarn 4 (`scripts/check-install.mjs`), and measures
  every change against the last release (`.github/workflows/bench.yml`).

### Changed

- **vortex installs no other package; 0.1.1 brought at least 2.** `@napi-rs/nice`, which only the option `niceIncrement` uses, is no longer an optional
  dependency. **If you use `niceIncrement`, run `npm install --save-exact @napi-rs/nice@1.1.1`.** Without it,
  `new Piscina({ niceIncrement: 5 })` now throws an error that says so; before, the option had no effect and there was no
  error. If you do not use the option, there is nothing to do.
- The Rust core (`vortex-core`) forbids `unsafe` code. The nine `unsafe` blocks that WebAssembly needs are in the thin
  binding around it (`docs/DESIGN.md`). Behaviour is the same.

### Documentation

- The speed is that of 0.1.1, measured side by side on two GitHub runners; the Rust core turned out slower than the default
  core when there are as many threads as CPUs (README, "What this does not prove").
- Every shown install line pins the exact version, and [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md) counts the
  dependencies on all levels beside those of piscina. CI checks the pins.

## [0.1.1] - 2026-11-29

### Fixed

- `destroy()` could hang when Node lost a `terminate()`: with source maps enabled, a
  termination that lands while V8 compiles code from a string (`eval`, `new Function`)
  is consumed in Node's source-map hook and the worker keeps running. piscina 5.3.2 has
  the same exposure. The pool now repeats `terminate()` until the worker exits
  (`pool/terminate.ts`, `js/test/lost-terminate.test.mjs`). It affected both cores.

## [0.1.0] - 2026-11-28

First release, published to npm as `@avarok/vortex`.

### Added

- **Core** (`crates/vortex-core`): a lock-free, `no_std`, allocator-free pool core in shared
  memory: slot arena, claim and completion protocols, per-worker inboxes (push mode), split
  park for asynchronous waiters, log-linear histograms, and recovery of a worker that dies
  at any instruction. Time and waiting enter through traits, never through I/O.
- **wasm build** (`crates/vortex-wasm`, `scripts/build-wasm.sh`): the core for
  `wasm32-unknown-unknown` with shared memory and a flat FFI, without wasm-bindgen.
- **Proofs and tests** (`crates/vortex-core-tests`): loom models of the park, main-wait and
  push handshakes, property tests of the histograms, and native stress tests;
  `crates/vortex-wasm/tests-node/smoke.mjs` runs the built module in real `worker_threads`.
- **Node.js shim** (`js/src`): the public interface of piscina 5.3.2, so the package is a
  drop-in replacement: options, validation and error messages, queues, load balancers,
  abort, `move()`, histograms, async resources, `close()` and `destroy()`.
- **Option `spin`** (default `true`): bounded adaptive spin, at most 50 µs, before an idle
  worker sleeps.
- **piscina compatibility suite** (`compat/piscina-5.3.2`, `scripts/compat.mjs`): piscina's
  own tests, vendored unmodified and pinned by sha256, run against vortex or piscina.
  Every known behaviour difference is listed in `docs/COMPAT.md`.
- **Benchmark harness** (`bench/`): gated, interleaved runs of vortex, piscina, tinypool,
  workerpool and three minimal ablation engines; results in `bench/results/`.
- **Phase 3 performance fixes**: each worker's balancer view is built once; the idle spin
  reads the clock every 64 iterations; push prefetch stages the next queued task behind a
  busy worker's current one; the per-task main-thread path keeps only what piscina's
  semantics need; a hybrid completion wake posts a port message when the main thread is
  waiting. Echo throughput at 4 threads went from 122k to 397k tasks/s on the bench machine
  (`docs/design/09-bench.md`).
- **Two cores behind one interface** (`js/src/core`, `docs/design/10-core-spec.md`): a plain
  JS core, the default, and the Rust/wasm core, chosen with the option `core: 'js' | 'rust'`.
  One layout and protocol spec; a differential test holds both to byte-identical regions;
  piscina's suite passes on both.
- **Cheaper Rust-core calls**: no imports on the idle path (the spin counts calibrated
  iterations; the wasm module imports only its memory), one release call per drain, and
  i32-only hot-path signatures.
- **The main thread wakes on the completion port message alone**, not also through
  `Atomics.waitAsync`. Echo at 4 threads: 686k tasks/s (Rust core) and 622k (JS core);
  p99 latency 10.7 and 12.1 µs.
- Repository files: README with charts drawn by `scripts/bench-charts.mjs`, changelog,
  citation metadata, contributing guide, code of conduct, security policy, `llms.txt`, CI,
  Dependabot, and issue and pull request templates.

### Fixed

- A lost wake-up in the main thread's completion wait (both cores): a completion's
  notify could be spent on an arm that had already drained it, leaving the next
  completion stranded. Modelled in `loom_main_wait.rs`.
- A `MSG_WAKE` read off a port while a drain took port results was discarded.
- The benchmark harness no longer stops at a hung cell; it records it.
- With `atomics: 'disabled'` a worker started a task already staged in its inbox in the
  same event-loop turn as the last one's result, ahead of timers that came due during
  the task (both cores). The next task now waits for a timers phase, as a piscina task
  message usually does (`js/test/task-turns.test.mjs`). Disabled-mode throughput drops
  to piscina's level.
- CI ran piscina's suite at 4 test files on a 2-CPU runner; the saturated runner failed
  `test-is-buffer-transferred` for piscina itself (5 of 16 runs) and for vortex alike.
  It runs two files at a time: `$(nproc)` became 4 when the repo went public, and the
  4-vCPU runners failed it again (piscina 4/24); at 2 files, 0 in 180 runs.
- `npm run test:js` on Node 20, which does not expand globs in `--test`.

### Known issues

- With source maps enabled (`--enable-source-maps` or the `tsx` loader) and a task that
  uses `eval`, a worker running a `while (true)` task can occasionally survive
  `terminate()`, so `destroy()` never settles (`docs/design/08-node-shim.md` §8.8).

[Unreleased]: https://github.com/Avarok-Cybersecurity/vortex/compare/v0.2.2...HEAD
[0.2.2]: https://github.com/Avarok-Cybersecurity/vortex/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/Avarok-Cybersecurity/vortex/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/Avarok-Cybersecurity/vortex/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/Avarok-Cybersecurity/vortex/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/Avarok-Cybersecurity/vortex/releases/tag/v0.1.0
