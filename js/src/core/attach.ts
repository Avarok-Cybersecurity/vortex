// A worker's way into a region the main thread created (core/backend.ts creates them).
// Kept apart from creation so that a worker thread loads neither the file system modules
// nor the wasm compile step.
import { instantiate } from '../wasm/instance';
import type { CoreApi, CoreKind } from './api';
import { attachJsRegion } from './js/region';

/** Everything a worker needs to attach to a region (sent in its startup message). */
export interface RegionHandle {
  core: CoreKind
  memory: WebAssembly.Memory
  base: number
  /** The compiled Rust core; null for the JS core. */
  module: WebAssembly.Module | null
  /** Per-record wasm shadow-stack tops (Rust core); empty for the JS core. */
  stackTops: number[]
}

/** Worker side: the core over a region created on the main thread, for one record. */
export function attachRegion (handle: RegionHandle, record: number): CoreApi {
  if (handle.core === 'js') return attachJsRegion(handle.memory, handle.base);
  if (handle.module === null) throw new Error('vortex: a Rust-core region arrived without its module');
  const api = instantiate(handle.module, handle.memory);
  api.__stack_pointer.value = handle.stackTops[record]!;
  return api;
}
