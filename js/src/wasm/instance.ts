// One instance of the compiled Rust core over a shared memory. Worker threads need only
// this (the module arrives in their startup message); compiling it is wasm/module.ts.
import type { VortexExports } from './exports';

/** Instantiates the core against `memory`. Its only import is the memory. */
export function instantiate (module: WebAssembly.Module, memory: WebAssembly.Memory): VortexExports {
  return new WebAssembly.Instance(module, { env: { memory } }).exports as unknown as VortexExports;
}
