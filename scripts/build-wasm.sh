#!/usr/bin/env bash
# Builds vortex-wasm for wasm32-unknown-unknown with shared memory.
# Usage: scripts/build-wasm.sh <max-memory-bytes>
# The precompiled core for this target lacks atomics, so core is rebuilt (build-std);
# lld then refuses nothing and emits passive data segments + __wasm_init_memory.
set -euo pipefail
max_memory="${1:?usage: build-wasm.sh <max-memory-bytes (multiple of 65536)>}"
if (( max_memory % 65536 != 0 )); then
  echo "max memory must be a multiple of 65536" >&2
  exit 2
fi
cd "$(dirname "$0")/.."
export RUSTFLAGS="-C target-feature=+atomics,+bulk-memory,+mutable-globals \
-C link-arg=--shared-memory -C link-arg=--import-memory \
-C link-arg=--max-memory=${max_memory} -C link-arg=--export=__stack_pointer"
cargo build -p vortex-wasm --release --target wasm32-unknown-unknown \
  -Z build-std=core --target-dir target/wasm
ls -l target/wasm/wasm32-unknown-unknown/release/vortex_wasm.wasm
