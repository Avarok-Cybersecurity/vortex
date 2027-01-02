# vortex: design

vortex is a worker thread pool whose core (queues, scheduling, worker accounting,
backpressure, timing) is Rust compiled to `wasm32-unknown-unknown` with shared memory,
and whose public interface is a drop-in replacement for
[piscina](https://github.com/piscinajs/piscina) **5.3.2**.

Status: phases 2a–2c done (core, Node.js shim; piscina 5.3.2's suite passes
unmodified). Behaviour differences: [COMPAT.md](COMPAT.md).

## Chapters

1. [The interface vortex matches](design/01-interface.md): pinned version, every
   export, option, method, event, property, static, worker convention and error
   string, with defaults and validation.
2. [Architecture](design/02-architecture.md): one shared `WebAssembly.Memory`, the
   Rust core (`no_std`, lock-free, no allocator, survives a worker killed at any
   instruction), the JS shim and why each JS piece cannot be Rust, task lifecycle,
   scheduling modes, the three-lane codec, browsers.
3. [Where the speed comes from](design/03-speed.md): piscina's per-task costs read
   from its source, the techniques that remove them, their risks, and honest limits.
4. [Proof plan](design/04-proof.md): piscina's own test suite run unmodified against
   vortex, the benchmark harness and its rules, Rust concurrency tests (loom, death
   injection).
5. [Phased plan and owner decisions](design/05-plan.md).
6. [Where piscina spends per-task time](design/06-piscina-profile.md): CPU-profile
   shares (not benchmarks) behind the scheduling decisions.
7. [The Rust core as built](design/07-core.md): protocols, why SeqCst fences,
   histograms, verification record with negative controls, gaps for phase 2c.
8. [The Node.js shim as built](design/08-node-shim.md): push placement through
   per-worker inboxes (and why it replaced pull for now), the per-task path, worker
   waits, worker records, verification record with negative controls.
9. [Benchmarks](design/09-bench.md): method, every cell, the ablation, the Linux runners.
10. [The core's specification](design/10-core-spec.md): the layout and protocol both cores implement.
11. [Start-up and the slowest round trips](design/11-start.md): where a pool's start went, the idle spin's
    timing, every cell against piscina 5.4.0 with its interval, what the changes cost, what is still behind.

## Decisions in one place

- Reference: piscina `v5.3.2` (commit `6c7e546`); 6.x is a later additive layer.
- Shared state lives in one shared wasm memory; the main thread is the only allocator;
  workers never allocate and the core never takes a lock.
- The balancer (default or custom) places every task, as in piscina; the worker
  receives it through its own shared-memory inbox. Pull from the shared ring with
  prefetch stays in the core as a phase 4 ablation (chapter 8.1).
- The main thread never blocks: one `Atomics.waitAsync` drains completions in batches.
- Idle workers spin for an adaptive, capped budget, then park with
  `memory.atomic.wait32`.
- Values move through a fast shared-memory lane when exactness against
  `structuredClone` is proven, otherwise through `postMessage`, which is also the only
  lane for transfers and `SharedArrayBuffer`.
- exception (unsafe): `crates/vortex-wasm`, the WebAssembly binding, has nine `unsafe` blocks; `crates/vortex-core` forbids
  them. Three call the wait and wake instructions, which take a raw pointer; six turn the region's address, which
  JavaScript passes as a number, into views of shared memory or read and write its result list. The language offers no safe
  form of either. Each block states its reason, and `tests-node/smoke.mjs` runs them in real worker threads. The default
  core is plain JavaScript and uses none of this.
- Every performance claim is measured with machine load beside the number.

## Fuzzing

The targets in `fuzz/` run the Rust core for two minutes each on every pull request and push and for half an hour each every
week (`.github/workflows/fuzz.yml`), with overflow checks:

- `push`: any sequence of handing out, staging, taking back, running, finishing and recovering tasks, against a plain queue per
  worker; every slot is accounted for after each call.
- `pull`: the same for publishing, cancelling and taking from the shared queue.
- `histogram`: any durations, against a sorted list.

Not covered: what several threads do at once, which the loom models and `scripts/stress.mjs` cover; parking; and the JS core,
which `js/test/core-conformance.test.mjs` holds to the same bytes as the Rust core.
