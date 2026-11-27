## What this changes

<!-- One or two sentences. Link the issue if there is one. -->

## Checklist

- [ ] `cargo fmt --all -- --check` and `cargo clippy --workspace --all-targets -- -D warnings` pass
- [ ] `cargo test -p vortex-core-tests --release` passes, and the loom models if the core changed
- [ ] `npm run build`, `npm run typecheck` and `npm run test:js` pass
- [ ] piscina's suite passes: `node scripts/compat.mjs vortex 4`
- [ ] `compat/piscina-5.3.2/` is untouched
- [ ] Any new behaviour difference from piscina 5.3.2 is listed in `docs/COMPAT.md`
- [ ] Every file we write is still 250 lines or fewer
- [ ] No test-only code in `js/src` or `crates/*/src`
- [ ] Each fix has a negative control: the guarding test fails with the fix reverted
- [ ] Performance claims cite committed `bench/results/`, with machine and Node.js version
- [ ] `CHANGELOG.md` updated under `[Unreleased]` if this changes observable behaviour

## Notes for the reviewer

<!-- Anything non-obvious: a piscina behaviour being matched, a loom model, a bench cell. -->
