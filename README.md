<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/mark-ondark.svg">
  <img src="assets/mark.svg" alt="vortex" height="72">
</picture>

# vortex

**A drop-in replacement for piscina 5.3.2: a Node.js worker thread pool with a lock-free
shared-memory core.**

Same API, same options, same events. piscina's own test suite runs against it unmodified
and passes. MIT OR Apache-2.0.

[![CI](https://github.com/Avarok-Cybersecurity/vortex/actions/workflows/ci.yml/badge.svg)](https://github.com/Avarok-Cybersecurity/vortex/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg?style=flat-square)](#license)
[![node](https://img.shields.io/badge/node-%3E%3D20-339933.svg?style=flat-square)](#compatibility)
[![piscina](https://img.shields.io/badge/piscina-5.3.2%20suite%20passing-2a78d6.svg?style=flat-square)](docs/COMPAT.md)

[Quick start](#quick-start) &nbsp;·&nbsp;
[Migrating from piscina](#migrating-from-piscina) &nbsp;·&nbsp;
[Benchmarks](#benchmarks) &nbsp;·&nbsp;
[Limits](#what-this-does-not-prove) &nbsp;·&nbsp;
[FAQ](#questions-people-ask)

</div>

---

**What it is.** vortex runs JavaScript functions on a pool of Node.js `worker_threads`, with
the public interface of [piscina](https://github.com/piscinajs/piscina) 5.3.2: `run()`,
`close()`, `destroy()`, abort signals, `move()`, task queues, custom load balancers,
histograms and every option piscina accepts. Underneath, queues, placement, completion and
worker accounting live in one `SharedArrayBuffer`. Workers take tasks from their own inbox
in shared memory, and small arguments and results (`undefined`, `null`, booleans, numbers,
strings up to 240 UTF-8 bytes) never touch a `MessagePort`.

**Status.** Pre-release, version 0.1.0, not yet published to npm. Today the core is written
in Rust (`no_std`, no allocator, no locks) and compiled to WebAssembly with shared memory;
every benchmark number on this page comes from that core.

## Quick start

vortex builds from source. You need Node.js 20 or newer and the Rust toolchain pinned in
`rust-toolchain.toml` (rustup installs it on first use, with the `wasm32-unknown-unknown`
target).

```sh
git clone https://github.com/Avarok-Cybersecurity/vortex.git
cd vortex
npm ci
npm run build      # wasm core, then the TypeScript shim, into dist/
```

```js
// worker.js
module.exports = ({ a, b }) => a + b;

// main.mjs
import Piscina from '@avarok/vortex';
const pool = new Piscina({ filename: new URL('./worker.js', import.meta.url).href });
console.log(await pool.run({ a: 4, b: 6 })); // 10
await pool.close();
```

CommonJS works the same way: `const Piscina = require('@avarok/vortex')`. The named
exports are piscina's: `Piscina`, `move`, `isWorkerThread`, `workerData`, `FixedQueue`,
`ArrayTaskQueue` and the symbols.

## Migrating from piscina

Change the import. Nothing else.

```diff
- const Piscina = require('piscina');
+ const Piscina = require('@avarok/vortex');
```

```diff
- import { Piscina } from 'piscina';
+ import { Piscina } from '@avarok/vortex';
```

- **piscina options are unchanged.** Same names, same defaults, same validation and the
  same error messages; worker files written for piscina run as they are.
- **`spin`** (vortex only, default `true`): an idle worker spins briefly, adaptively and at
  most 50 µs, before it sleeps. `spin: false` turns that off.
- **`core: 'js' | 'rust'`** (coming, not in this build): selects the core implementation.
  The plain-JS core will be the default and the Rust/wasm core opt-in, because the
  measurements below found Rust/wasm contributing nothing measurable over plain JS.
- **Known differences** are listed, every one, in [docs/COMPAT.md](docs/COMPAT.md). The
  two most likely to matter: `maxThreads` is capped at 2047, and at most 4096 tasks are in
  flight at once (the default balancer never reaches that limit unless
  `maxThreads × concurrentTasksPerWorker` exceeds it).

## Benchmarks

Measured on one machine: **Apple M4 Pro (12 cores, 8P + 4E), 48 GB, macOS, Node.js
v22.23.3**, current Rust/wasm core. Fixed iterations (echo 200,000 tasks, obj 100,000,
spin50 40,000, 1,024 in flight; latency 20,000 sequential round trips). Every cell runs in
a fresh process, with a warmup and five repetitions, all implementations interleaved within
each repetition. A load gate (1-minute load under 15, no CI job on the machine) was checked
before and after every cell; none was discarded. Pools run at `minThreads = maxThreads =
threads`, library defaults otherwise.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-throughput-dark.svg">
  <img src="assets/bench-throughput.svg" alt="Throughput in tasks per second, median of five. echo at 4 threads: vortex 397k, piscina 130k, tinypool 211k, workerpool 182k. At 8 threads: 259k, 106k, 182k, 165k. obj at 4 threads: 289k, 122k, 209k, 176k; at 8 threads: 208k, 105k, 179k, 157k. spin50 at 4 threads: 76.4k, 55.6k, 56.6k, 55.7k; at 8 threads: 144k, 83.2k, 98.7k, 90.1k." width="100%">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-latency-dark.svg">
  <img src="assets/bench-latency.svg" alt="Sequential round-trip latency in microseconds, p50 / p99. 4 threads: vortex 6.5 / 30.0, piscina 11.8 / 19.6, tinypool 10.4 / 16.8, workerpool 9.6 / 17.1. 8 threads: vortex 6.9 / 29.0, piscina 13.7 / 24.2, tinypool 10.5 / 17.1, workerpool 9.5 / 17.8." width="100%">
</picture>

Median of five repetitions. Bold marks the best of the four pools in that row.

| workload | threads | vortex (Rust/wasm core) | piscina 5.3.2 | tinypool 2.2.0 | workerpool 10.0.3 |
|---|---|---|---|---|---|
| echo, tasks/s | 4 | **397k** | 130k | 211k | 182k |
| echo, tasks/s | 8 | **259k** | 106k | 182k | 165k |
| obj, tasks/s | 4 | **289k** | 122k | 209k | 176k |
| obj, tasks/s | 8 | **208k** | 105k | 179k | 157k |
| spin50, tasks/s (ideal 80k) | 4 | **76.4k** | 55.6k | 56.6k | 55.7k |
| spin50, tasks/s (ideal 160k) | 8 | **144k** | 83.2k | 98.7k | 90.1k |
| latency p50, µs | 4 | **6.5** | 11.8 | 10.4 | 9.6 |
| latency p50, µs | 8 | **6.9** | 13.7 | 10.5 | 9.5 |
| latency p99, µs | 4 | 30.0 | 19.6 | **16.8** | 17.1 |
| latency p99, µs | 8 | 29.0 | 24.2 | **17.1** | 17.8 |

`echo` returns its argument, `obj` returns a small object (it travels through the port),
`spin50` busy-waits 50 µs. On these workloads vortex had the highest throughput of the four
pools in every cell, 1.4–3.1× piscina and 1.2–1.9× tinypool, and the lowest median latency.
**Its p99 latency is the worst of the four**, and its median latency is not stable: one of
five repetitions per thread count measured 13.9 / 13.2 µs, close to piscina.

The raw data is [`bench/results/final-t4.jsonl`](bench/results/final-t4.jsonl) and
[`final-t8.jsonl`](bench/results/final-t8.jsonl), one line per cell with the CPU, Node
version and load before and after. The method, the ablation engines, the fix series that got
here (vortex measured 122k echo tasks/s at 4 threads before it) and the full analysis are in
[docs/design/09-bench.md](docs/design/09-bench.md). The charts and the table above are drawn
from the jsonl by one script, configured in [`bench/charts.json`](bench/charts.json); CI
fails if the committed charts differ from what it draws:

```sh
node scripts/bench-charts.mjs bench/charts.json assets
```

### How the four compare

| | vortex | piscina | tinypool | workerpool |
|---|---|---|---|---|
| API | piscina 5.3.2's, tested by piscina's suite | its own | piscina-like, not identical | its own |
| Version measured | 0.1.0 (pre-release) | 5.3.2 | 2.2.0 | 10.0.3 |
| Licence | MIT OR Apache-2.0 | MIT | MIT | Apache-2.0 |
| Task transport | shared-memory slots for small values, `postMessage` otherwise | `postMessage` | `postMessage` | `postMessage` |

## What this does not prove

- **No "fastest" claim beyond these cells.** One machine (Apple M4 Pro), one OS (macOS), one
  Node.js version (22.23.3), four workloads, 4 and 8 threads, library defaults. Not
  measured: Linux or x86, Node.js 20 or 24, payloads over 240 bytes beyond `obj`, transfer
  lists, abortable tasks, custom balancers, `concurrentTasksPerWorker > 1`,
  `atomics: 'async'`, many pools in one process, long mixed workloads.
- **The numbers are for the current Rust/wasm core.** In the same run, a minimal engine
  using the same algorithms in plain JS matched or beat the same engine on the Rust/wasm
  core in every cell. The speed comes from the design (per-worker inboxes, prefetch,
  batched completion), not from Rust. The plain-JS core has not been measured inside vortex
  yet; its numbers will be published when it lands.
- **Tail latency is worse.** p99 is 29–30 µs against 17–24 µs for the other three.
- **Open defect: a terminated worker can survive `terminate()`.** Under the `tsx` loader
  (`--import=tsx`, as piscina's test suite runs), a worker running a `while (true)` task
  occasionally keeps running after `terminate()`, so `destroy()` never settles. In cold
  runs of one piscina test it hung 2 of 60 and 3 of 150 times before the Phase 3 fixes and
  5 of 150 and 2 of 80 after; 0 of 100 without the loader; 0 of 150 for piscina.
  `spin: false` and `atomics: 'async'` do not avoid it. The cause is not yet known. Details:
  [docs/design/08-node-shim.md §8.8](docs/design/08-node-shim.md).

## Compatibility

piscina 5.3.2's test suite is vendored unmodified in `compat/piscina-5.3.2/` (pinned by
sha256) and runs against vortex and against piscina itself through the same harness. On
Node.js 22.23.3 (macOS, arm64): **154 tests, 149 pass, 5 skipped, 0 fail**, for both. The
skips are the suite's own conditions (`nice` tests that run only on Linux or Windows, Node.js 24-only dispose
tests, a test for machines with at most 8 CPUs). The same counts hold on Node.js 20.20.2
and 25.1.0. The Node.js 24-only tests have not been run against vortex yet.

```sh
npm run build && node scripts/compat.mjs vortex 4   # vortex
node scripts/compat.mjs piscina 4                   # piscina, same harness
```

## How it works

- **`crates/vortex-core`**: the pool core. `no_std`, no allocator, no locks, no I/O. A
  worker can die at any instruction and the core recovers its tasks. Checked with loom
  models, property tests and native stress tests in `crates/vortex-core-tests`.
- **`crates/vortex-wasm`**: the core compiled for `wasm32-unknown-unknown` with shared
  memory, behind a flat FFI. No wasm-bindgen.
- **`js/src`**: the TypeScript shim that is piscina's interface: options, queues,
  balancers, abort, histograms, async resources, close and destroy.

Design notes, proofs and measurements: [docs/DESIGN.md](docs/DESIGN.md).

## Questions people ask

**Is vortex a drop-in replacement for piscina?** For piscina 5.3.2, yes: change the import.
piscina's own suite passes unmodified; the differences we know of are in
[docs/COMPAT.md](docs/COMPAT.md).

**Is it faster than piscina?** On the measured cells (Apple M4 Pro, Node.js 22.23.3, 4 and 8
threads), throughput was 1.4–3.1× piscina's and median latency about half; p99 latency was
worse. Nothing else has been measured.

**Does it need Rust at runtime?** No. The core ships as a `.wasm` file inside `dist/`. Rust
is needed only to build from source.

**Can I install it from npm?** Not yet. Build from source as shown in
[Quick start](#quick-start).

**Which Node.js versions?** 20 and newer (`engines`). The piscina suite has been run on
20.20.2, 22.23.3 and 25.1.0.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md).
Report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

vortex is a project of **[Avarok Cybersecurity](https://github.com/Avarok-Cybersecurity)**.

## License

Licensed under either of

- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE) or
  <https://www.apache.org/licenses/LICENSE-2.0>)
- MIT license ([LICENSE-MIT](LICENSE-MIT) or <https://opensource.org/licenses/MIT>)

at your option. Material from piscina and Node.js is credited in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md); see also [NOTICE](NOTICE).

Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion
in this work by you, as defined in the Apache-2.0 license, shall be dual licensed as above,
without any additional terms or conditions.
