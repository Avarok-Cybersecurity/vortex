# Announcing vortex 0.2.0: a piscina replacement that installs no other package

vortex 0.2.0, a drop-in replacement for piscina 5.3.2, installs 0 other packages; piscina 5.3.2 and vortex 0.1.1 install at least 2 (64-bit Linux, counted on 31 December 2026).

By [Thomas Braun](https://thomaspbraun.com), founder of Avarok Cybersecurity and creator of the Citadel Protocol. Published 2027-01-01.

[piscina](https://github.com/piscinajs/piscina) is the usual worker pool for Node.js: proven in production, maintained by
people who know Node.js from the inside, and light, with one optional package. vortex keeps its interface and its tests,
and is up to 5.2× faster on the [measured workloads](../README.md#benchmarks). This release removes the last package that
came with it.

## What do I have to do?

- **If you do not use the option `niceIncrement`: nothing.** Change the version:

  ```sh
  npm install --save-exact @avarok/vortex@0.2.0
  ```

- **If you use `niceIncrement`:** install the package that does it, too.

  ```sh
  npm install --save-exact @napi-rs/nice@1.1.1
  ```

Without that package, `new Piscina({ niceIncrement: 5 })` now throws an error that names the package and this command.
Before, as in piscina, the option silently had no effect when the package could not be loaded. Everything else behaves as in
0.1.1, and piscina's own test suite passes unmodified on both cores.

## What was the other package?

`@napi-rs/nice` sets the priority of a thread, which Node.js cannot do by itself. It is a compiled library: npm installs
the package and the build for your platform. Most pools never use it, so it is now yours to choose. How the numbers were
counted is in [Dependencies](DEPENDENCIES.md).

Fewer packages means fewer publishers whose next release can reach your machine. It does not mean that vortex cannot be
attacked. The exact version in the commands above means that no later version of vortex reaches you before you choose it.

## Does it install cleanly everywhere?

Every change is packed and installed into empty projects with npm 10 and 11, pnpm 12, Yarn 1 and Yarn 4 (with Plug'n'Play
and with `node_modules`). In each, vortex must be the only package, without a warning; with `@napi-rs/nice` beside it,
`niceIncrement` must work; and a project that already has another version of that package must not be refused
([`scripts/check-install.mjs`](../scripts/check-install.mjs)).

## Is it as fast as 0.1.1?

Yes, within what two runs of the same code differ by. The benchmark ran 0.1.1 and 0.2.0 in turn on two GitHub runners with 4
CPUs and Node.js 22.24.0, 9 times each: five workloads, 2 and 4 threads, both cores. Above 1×, 0.2.0 is faster:

| Runner | 0.2.0 against 0.1.1 | 0.1.1 against itself |
|---|---|---|
| Linux x86-64, AMD EPYC 9V74 | 0.96× to 1.15× | 0.93× to 1.50× |
| Linux arm64 | 0.95× to 1.04× | 0.68× to 1.09× |

Only creating a pool was touched, and it takes as long as before (1.44 ms and 1.44 ms for 4 threads on the AMD machine). The raw
data is in [`bench/results/`](../bench/results/compare-0.2.0-github-x64.jsonl).

The same runs show a weakness we had not measured before: with as many threads as CPUs and tasks that keep a CPU busy for 50 µs,
the Rust core is slower than the JavaScript core (24.7k against 42.2k tasks/s on the AMD machine, 34.1k against 43.9k on arm64).
The cause is not known yet. Use the default core there. The comparison with piscina was not repeated for this release: its
numbers are from an Apple M4 Pro and the code before 0.1.0.

## What else changed?

The Rust core, which you get with `core: 'rust'`, forbids `unsafe` code. The nine `unsafe` blocks that WebAssembly needs
(raw pointers into shared memory, and the instructions that put a thread to sleep and wake it) are in the thin layer
around it. The default core is plain JavaScript.

## Who should stay with piscina?

- Who runs more than 2047 threads, or needs more than 4096 tasks in flight at once: vortex has those limits.
- Who uses piscina 6: vortex follows 5.3.2.
- Who is not limited by the pool. If a task takes milliseconds, a faster pool changes little.

Every known difference is in [the compatibility notes](COMPAT.md). Going back is the same one line.

## Who builds vortex?

[vortex](../README.md) is an open-source project of [Avarok Cybersecurity](https://avarok.net), written by Thomas Braun and
licensed MIT OR Apache-2.0. It owes its interface and its test suite to piscina and its authors; material from piscina and
Node.js is credited in the [third-party notices](../THIRD-PARTY-NOTICES.md). The source, issues and changelog are on
[GitHub](https://github.com/Avarok-Cybersecurity/vortex).
