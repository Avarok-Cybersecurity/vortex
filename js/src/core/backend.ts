// Chooses the core for a pool and lets workers attach to its region. The shim talks to
// a region only through CoreApi; which core implements it is decided here, once.
import { createRustRegion, instantiate } from '../wasm/module';
import { type CoreApi, type CoreKind, u32 } from './api';
import { MAX_SLOTS, MAX_WORKERS, type Config } from './layout';
import { attachJsRegion, createJsRegion } from './js/region';

/** Everything a worker needs to attach to a region (sent in its startup message). */
export interface RegionHandle {
  core: CoreKind
  memory: WebAssembly.Memory
  base: number
  epochMs: number
  /** The compiled Rust core; null for the JS core. */
  module: WebAssembly.Module | null
  /** Per-record wasm shadow-stack tops (Rust core); empty for the JS core. */
  stackTops: number[]
}

export interface Region extends RegionHandle { api: CoreApi }

/** Spec §1 limits, the same for both cores (js/test/core-conformance.test.mjs). */
export const coreLimits = { maxWorkers: MAX_WORKERS, maxSlots: MAX_SLOTS } as const;

export function createRegion (core: CoreKind, config: Config): Region {
  if (core === 'js') {
    const r = createJsRegion(config);
    return { core, memory: r.memory, base: r.base, epochMs: r.epochMs, module: null, stackTops: [], api: r.api };
  }
  const r = createRustRegion(config);
  const stackTops = Array.from({ length: config.workers }, (_, w) => u32(r.api.vortex_stack_top(r.base, w)));
  return { core, memory: r.memory, base: r.base, epochMs: r.epochMs, module: r.module, stackTops, api: r.api };
}

/** Worker side: the core over a region created on the main thread, for one record. */
export function attachRegion (handle: RegionHandle, record: number): CoreApi {
  if (handle.core === 'js') return attachJsRegion(handle.memory, handle.base, handle.epochMs);
  if (handle.module === null) throw new Error('vortex: a Rust-core region arrived without its module');
  const api = instantiate(handle.module, handle.memory, handle.epochMs);
  api.__stack_pointer.value = handle.stackTops[record]!;
  return api;
}
