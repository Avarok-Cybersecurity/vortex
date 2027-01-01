# Announcing vortex 0.1.1: a drop-in replacement for piscina with up to 5.2× its throughput

vortex 0.1.1 is a drop-in replacement for piscina 5.3.2 with up to 5.2× its throughput (echo task, 4 threads, Apple M4 Pro).

By [Thomas Braun](https://thomaspbraun.com), founder of Avarok Cybersecurity and creator of the Citadel Protocol. Published 2026-11-29.

vortex is a Node.js worker thread pool with piscina's public interface: the same `run()`,
`close()`, `destroy()`, options, events and error messages. piscina's own test suite runs
against it unmodified and passes. Install it with `npm install --save-exact @avarok/vortex@0.1.1`
([npm](https://www.npmjs.com/package/@avarok/vortex)); it needs Node.js 20 or newer and is
licensed MIT OR Apache-2.0. Release 0.1.1 fixes a `destroy()` hang that 0.1.0 could hit when
source maps were enabled.

## What is vortex?

vortex runs JavaScript functions on a pool of Node.js `worker_threads`, as
[piscina](https://github.com/piscinajs/piscina) does, and keeps piscina 5.3.2's interface:
`run()`, `close()`, `destroy()`, abort signals, `move()`, task queues, custom load balancers,
histograms and every option piscina accepts.

What differs is underneath. Queues, placement, completion and worker accounting live in one
`SharedArrayBuffer`. Each worker takes tasks from its own inbox in shared memory, and small
arguments and results (`undefined`, `null`, booleans, numbers, strings up to 240 UTF-8 bytes)
never touch a `MessagePort`. Two implementations of one
[core specification](design/10-core-spec.md) manage that memory: plain JavaScript (the default)
and Rust (`no_std`, no allocator, no locks) compiled to WebAssembly, chosen with
`core: 'rust'`. No Rust is needed at runtime; the core ships as a `.wasm` file.

## How do I switch from piscina to vortex?

Change the import. Nothing else.

```diff
- import { Piscina } from 'piscina';
+ import { Piscina } from '@avarok/vortex';
```

```diff
- const Piscina = require('piscina');
+ const Piscina = require('@avarok/vortex');
```

Options keep their names, defaults, validation and error messages, and worker files written for
piscina run as they are. vortex adds two options: `spin` (default `true`, an idle worker spins
adaptively for at most 50 µs before it sleeps) and `core` (`'js'` by default, or `'rust'`).
Every known behaviour difference is listed in [the compatibility notes](COMPAT.md); the two most
likely to matter are that `maxThreads` is capped at 2047 and that at most 4096 tasks are in
flight at once.

## How much faster is vortex than piscina?

On the measured cells, vortex's throughput was 1.3–5.2× piscina's, and both vortex cores had
the lowest p50 and p99 latency of the five pools. The largest gap is the echo task at 4
threads: 686k tasks per second for the Rust core and 622k for the JS core, against 131k for
piscina. At p50, a sequential round trip took 4.4 µs on either vortex core against 11.7 µs on
piscina.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../assets/bench-throughput-dark.svg">
  <img src="../assets/bench-throughput.svg" alt="Throughput in tasks per second, median of five, in the order vortex JS core, vortex Rust core, piscina, tinypool, workerpool. echo at 4 threads: 622k, 686k, 131k, 207k, 182k; at 8 threads: 274k, 559k, 107k, 182k, 163k. obj at 4 threads: 405k, 428k, 123k, 202k, 176k; at 8 threads: 227k, 355k, 102k, 181k, 155k. spin50 at 4 threads: 74.9k, 74.7k, 55.7k, 56.1k, 55.8k; at 8 threads: 143k, 142k, 80.9k, 97.6k, 89.7k." width="100%">
</picture>

Median of five repetitions; bold marks the best in each row.

| workload | threads | vortex, JS core (default) | vortex, Rust/wasm core | piscina 5.3.2 | tinypool 2.2.0 | workerpool 10.0.3 |
|---|---|---|---|---|---|---|
| echo, tasks/s | 4 | 622k | **686k** | 131k | 207k | 182k |
| echo, tasks/s | 8 | 274k | **559k** | 107k | 182k | 163k |
| obj, tasks/s | 4 | 405k | **428k** | 123k | 202k | 176k |
| obj, tasks/s | 8 | 227k | **355k** | 102k | 181k | 155k |
| spin50, tasks/s (ideal 80k) | 4 | **74.9k** | 74.7k | 55.7k | 56.1k | 55.8k |
| spin50, tasks/s (ideal 160k) | 8 | **143k** | 142k | 80.9k | 97.6k | 89.7k |
| latency p50, µs | 4 | **4.4** | **4.4** | 11.7 | 10.3 | 9.5 |
| latency p50, µs | 8 | **4.5** | **4.5** | 13.7 | 10.6 | 9.5 |
| latency p99, µs | 4 | 12.1 | **10.7** | 19.9 | 17.2 | 17.4 |
| latency p99, µs | 8 | 13.2 | **12.1** | 24.3 | 17.6 | 18.0 |

`echo` returns its argument, `obj` returns a small object (which travels through the port), and
`spin50` busy-waits 50 µs. The latency rows are sequential round trips, one task at a time; the
throughput rows keep 1,024 tasks in flight.

## How was it measured?

Everything ran on one machine: an Apple M4 Pro (12 cores, 8P + 4E) with 48 GB, on macOS, with
Node.js v22.23.3. Each workload ran a fixed number of iterations (echo 200,000 tasks, obj
100,000, spin50 40,000, latency 20,000 sequential round trips). Every cell ran in a fresh
process with a warmup and five repetitions, and all five pools were interleaved within each
repetition. A load gate (1-minute load under 15, no CI job on the machine) was checked before
and after every cell, and no cell was discarded. Pools ran at `minThreads = maxThreads =
threads` with library defaults otherwise.

The figures were measured on a pre-release build (commit e90e5f4). The only code change in
0.1.1 is the `destroy()` fix below. The raw data is one line per cell, with CPU, Node.js
version and load, in [`bench/results/cores-t4.jsonl`](../bench/results/cores-t4.jsonl) and
[`cores-t8.jsonl`](../bench/results/cores-t8.jsonl). One script draws both the charts and the
table from those files, and CI fails if they differ. The method and the step-by-step analysis
are in [the benchmark chapter](design/09-bench.md).

## What does 0.1.1 fix?

In 0.1.0, `destroy()` could hang. With source maps enabled (`--enable-source-maps`, or the
`tsx` loader), Node.js can lose a `terminate()` that lands while V8 compiles code from a string
(`eval`, `new Function`), and the worker keeps running. This is Node's behaviour, not either
core's, and piscina 5.3.2 is exposed too. In cold processes with source maps, 3,200 runs each,
the test hung 28 times on the Rust core, 45 times on the JS core and 6 times on piscina 5.3.2.

0.1.1 repeats `terminate()` until the worker's `'exit'` event arrives. With the fix, 0 of 3,200
runs hung on each core. A regression test drops each worker's first `terminate()` and requires
`destroy()` to settle, and it fails with the repeat removed. The full investigation is in
[the Node.js shim chapter, section 8.8](design/08-node-shim.md#88-phase-3-fixes-measured-in-chapter-9).

## How do we know it is a drop-in replacement?

piscina 5.3.2's test suite is vendored unmodified in the repository (pinned by sha256) and runs
through one harness against vortex and against piscina itself. On Node.js 22.23.3 (macOS,
arm64), both get the same result: 154 tests, 149 pass, 5 skipped, 0 fail. The five skips are the
suite's own conditions: two `nice` tests that run only on Linux or Windows, two tests that need
Node.js 24, and one test for machines with at most 8 CPUs. The same counts hold on Node.js
20.20.2 and 25.1.0. The Node.js 24-only tests have not been run against vortex yet.

## What do these numbers not prove?

- **Nothing beyond the measured cells.** One machine (Apple M4 Pro), one OS (macOS), one Node.js
  version (22.23.3), four workloads, 4 and 8 threads, library defaults. Not measured: Linux or
  x86, Node.js 20 or 24, payloads over 240 bytes other than `obj`, transfer lists, abortable
  tasks, custom balancers, `concurrentTasksPerWorker > 1`, many pools in one process, and long
  mixed workloads.
- **The JS core is the slower of the two at 8 threads** (echo 274k against 559k tasks/s) and
  its 8-thread throughput varied between repetitions (echo 270k–381k). The cause has not been
  investigated yet.
- **Most of the latest gain came from one change in the Node.js layer, not the core.** For the
  Rust core, echo at 4 threads went from 395k to 432k tasks/s with the core's call-cost work,
  and to 686k when the main thread was woken by port message alone.

## Who builds vortex?

[vortex](../README.md) is an open-source project of [Avarok Cybersecurity](https://avarok.net), written by
Thomas Braun. Avarok's main product is [Citadel Workspace](https://work.avarok.net), a
post-quantum, peer-to-peer collaborative workspace built on the Citadel Protocol. vortex owes
its interface and its test suite to piscina and its authors; material from piscina and Node.js
is credited in the [third-party notices](../THIRD-PARTY-NOTICES.md).

The source, issues and changelog are on
[GitHub](https://github.com/Avarok-Cybersecurity/vortex). Release notes and benchmark updates
are posted on [X at @tbraun96](https://x.com/tbraun96).
