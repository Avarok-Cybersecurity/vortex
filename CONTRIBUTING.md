# Contributing to vortex

Thanks for considering it. vortex has one promise to keep, that it behaves like piscina
5.3.2, so most of the rules below exist to protect that promise, and CI enforces most of
them.

## Building and testing

You need Node.js 20 or newer and the Rust toolchain pinned in `rust-toolchain.toml` (a
nightly, with `rust-src`, `clippy`, `rustfmt` and the `wasm32-unknown-unknown` target;
rustup installs it on first use). The wasm build rebuilds `core` with atomics
(`-Z build-std=core`), which is why the toolchain is a nightly.

```sh
npm ci
npm run build                 # scripts/build-wasm.sh, then tsc and scripts/finish-build.mjs
npm run typecheck
npm run test:js               # js/test/*.test.mjs
node scripts/compat.mjs vortex 4   # piscina 5.3.2's suite against vortex
node scripts/compat.mjs vortex-rust 4   # the same, on the Rust core

cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test -p vortex-core-tests --release
RUSTFLAGS="--cfg loom" cargo test -p vortex-core-tests --test loom_models --test loom_push --test loom_main_wait --release
node crates/vortex-wasm/tests-node/smoke.mjs \
  target/wasm/wasm32-unknown-unknown/release/vortex_wasm.wasm 100000 4
```

Run them before opening a pull request; CI runs the same commands. To compare a behaviour
with piscina itself, run the suite against it through the same harness:
`node scripts/compat.mjs piscina 4`.

## House rules

A pull request that breaks one of these will fail CI or be sent back.

- **piscina's suite stays unmodified.** `compat/piscina-5.3.2/` is pinned by
  `compat/piscina-5.3.2.sha256`. If vortex fails a test, vortex changes, not the test.
- **Every behaviour difference from piscina is documented** in `docs/COMPAT.md`, in the
  same pull request that introduces it.
- **250 lines per file, maximum**, for everything we write (vendored files and lockfiles
  are exempt). Split along a real seam rather than at line 250.
- **No I/O in the core (SBIO).** `vortex-core` is `no_std`, has no allocator and performs
  no I/O; waiting and time enter through the `Futex` and `Clock` traits.
- **No implicit defaults in the core (PCND).** Every capacity comes from an explicit
  `Config`; `Layout` is the single source of every offset.
- **No test-only code in production paths.** Tests drive the real code; a test hook in
  `js/src` or `crates/*/src` will be sent back.
- **Every fix carries a negative control.** Show that the guarding test fails when the fix
  is reverted. The design chapters list the controls run so far.
- **Performance claims come from `bench/results/`.** A pull request that changes a number
  in the README regenerates the charts with
  `node scripts/bench-charts.mjs bench/charts.json assets` from committed results, and
  states the machine and Node.js version.

## Benchmarks

The harness is in `bench/`; the method is in `docs/design/09-bench.md`. Benchmarks need a
quiet machine: the runner refuses to start a cell while the 1-minute load is 15 or more or
a CI job is running, and re-runs any cell that fails the gate afterwards.

## Commit style

Conventional-style subjects, lowercase, naming the area:

```
core: read the clock every 64 spin iterations, not on every one
shim: build each worker's balancer view once, not on every dispatch
bench: vortex@<label> runs a build snapshot, for paired A/B cells
docs: phase 3 benchmark results and what they do and do not show
```

If your change alters behaviour a user can observe, add a line to the `[Unreleased]`
section of [CHANGELOG.md](CHANGELOG.md) in the same pull request.

## Licensing of contributions

There is no CLA and no DCO sign-off requirement.

Unless you explicitly state otherwise, any contribution intentionally submitted for
inclusion in this work by you, as defined in the Apache-2.0 license, shall be dual licensed
as MIT OR Apache-2.0, without any additional terms or conditions. Do not contribute code you
are not entitled to license this way. Material adapted from piscina or Node.js must be
recorded in `THIRD-PARTY-NOTICES.md`.
