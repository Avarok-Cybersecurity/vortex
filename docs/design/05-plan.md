# 5. Phased plan and owner questions

Sizes: S ≈ half a day, M ≈ 1–2 days, L ≈ 3–5 days of lane time. Vortex is the lowest
priority on the machine: builds only when load < 30, never a release lane's build slot
or the hook lock; benchmarks only in a granted window.

| Phase | Content | Size | Exit criterion |
|---|---|---|---|
| 1 | This design; reference clone; repo skeleton | S | Coordinator go |
| 2a | Toolchain (`nightly` + `wasm32-unknown-unknown` + `rust-src`, pinned in `rust-toolchain.toml`); piscina per-task cost breakdown (profile, not benchmark: no window needed for a breakdown by `--cpu-prof` sample share) | S | Breakdown recorded; first wasm module with shared memory instantiated in two workers |
| 2b | Rust core: `sync` facade, slot allocator, MPMC dispatch ring, MPSC completion ring, park/unpark, worker records, recovery; loom + death-injection models | L | All models green with negative controls |
| 2c | JS shim, Node: pool, worker entry, loader, codec lanes 1 and 3, events, admission rules, close/destroy, abort, histograms | L | piscina 5.3.2 suite green unmodified (4.1) |
| 2d | Codec lane 2 (`v8.serialize`) behind measurement; differential fuzz vs `structuredClone` | M | Kept only if it measurably wins; fuzz green |
| 3 | `bench/` harness, ablations, first report | M | Report with load < 15 beside each number |
| 4 | Tuning from the report (spin budget, batch sizes, ring sizing) | M | Each change justified by a before/after cell |
| 5 | Browser target: Web Worker shim, COOP/COEP check, browser test page under Playwright (Chromium + WebKit) | M | Same core, browser suite green |
| 6 | Optional: piscina 6.x surface (`channels`, diagnostics messages) as an additive layer | S–M | 6.0 suite subset green |

Repository layout planned: `crates/vortex-core` (no_std core), `crates/vortex-core-tests`
(loom/proptest/stress, host only), `js/` (TypeScript shim, strict), `compat/` (vendored
piscina tests + resolver shim), `bench/`, `docs/`. Files ≤ 250 lines throughout.

## Owner questions (with recommendations)

**Q1 Licence.** piscina is MIT; vortex copies no piscina code (the interface is
reimplemented), but vendoring piscina's tests into `compat/` requires keeping their MIT
notice. *Recommendation:* MIT OR Apache-2.0 dual licence (Rust ecosystem norm, patent
grant from Apache-2.0, MIT compatibility with the piscina ecosystem). Alternative if the
owner wants to keep it proprietary for now: "all rights reserved" until publication;
the vendored tests stay MIT either way.

**Q2 Package name.** `npm view vortex` (read-only, 2026-11-27): **taken** (`vortex`
1.0.12, "Virtual machine management toolkit", last modified 2022, maintainer
websecurify). `vortexjs` is also taken (0.0.30). Free at check time: `vortex-pool`,
`vortex-threads`, `vortex-wasm`, `@avarok/vortex` (scope availability depends on the
npm org existing). crates.io not checked (not required until publication).
*Recommendation:* publish as **`@avarok/vortex`** (scoped: cannot be squatted once the
org exists, keeps the "vortex" name the owner chose), crate `vortex-pool-core` or
similar. Requesting the dormant unscoped `vortex` via npm's dispute process is possible
but slow and uncertain.

**Q3 GitHub.** *Recommendation:* `Avarok-Cybersecurity/vortex`, private until phase 3
produces numbers worth publishing, then public. Not created by this lane.

**Q4 Version promise.** Match piscina 5.3.2 now and add 6.x later (phase 6), or target
6.0 directly? *Recommendation:* 5.3.2: it is npm `latest`, it is what users have
installed, and 6.0 is still a release candidate.

**Q5 PCND exception for compatibility defaults.** A drop-in replacement must reproduce
piscina's implicit defaults (`minThreads`, `maxThreads`, `idleTimeout`, …).
*Recommendation:* allow them in exactly one module that is the compatibility table,
tested value by value against piscina; no other implicit default anywhere. vortex-only
options (e.g. spin budget) also get defaults there, each stated in the docs, or are
required, at the owner's choice.

**Q6 `Piscina.version`.** Report vortex's own version, or piscina's (`5.3.2`) for
libraries that branch on it? *Recommendation:* vortex's own version, plus a separate
`compatibleWith: '5.3.2'` static.

**Q7 Spin policy.** Adaptive spinning trades CPU for latency. *Recommendation:* on by
default with a small cap that decays to zero when idle, documented, with an explicit
option to turn it off; the benchmark report shows both settings.
