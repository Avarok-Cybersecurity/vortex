// The Rust core: compiled once per process; one shared-memory region per pool.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { u32 } from '../core/api';
import { nowMs } from '../core/clock';
import { PAGE, type Config } from '../core/layout';
import { memoryImportLimits, type MemoryLimits } from './binary';
import type { VortexExports } from './exports';

const WASM_FILE = join(__dirname, '..', 'vortex_wasm.wasm');

interface Compiled { module: WebAssembly.Module, limits: MemoryLimits, planner: VortexExports }
let compiled: Compiled | null = null;

/** Instantiates the core against `memory`; the clock counts µs since `epochMs`. */
export function instantiate (module: WebAssembly.Module, memory: WebAssembly.Memory, epochMs: number): VortexExports {
  const imports = {
    env: { memory },
    vortex: { vortex_now_us: (): number => (nowMs() - epochMs) * 1000 }
  };
  return new WebAssembly.Instance(module, imports).exports as unknown as VortexExports;
}

function compile (): Compiled {
  if (compiled === null) {
    const bytes = readFileSync(WASM_FILE);
    const module = new WebAssembly.Module(bytes);
    const limits = memoryImportLimits(bytes);
    const scratch = new WebAssembly.Memory({ initial: limits.minPages, maximum: limits.minPages, shared: true });
    compiled = { module, limits, planner: instantiate(module, scratch, nowMs()) };
  }
  return compiled;
}

/** The compiled module's planner, for checks that compare the cores. */
export function rustPlanner (): VortexExports {
  return compile().planner;
}

export interface RustRegion {
  module: WebAssembly.Module
  memory: WebAssembly.Memory
  base: number
  epochMs: number
  api: VortexExports
}

/** Creates a region in a memory sized exactly for it; throws on an invalid config. */
export function createRustRegion (c: Config): RustRegion {
  const { module, limits, planner } = compile();
  const args = [c.slots, c.workers, c.workerHistograms ? 1 : 0, c.spinCapUs, c.slotBytes, c.stackBytes] as const;
  const bytes = u32(planner.vortex_plan_bytes(...args));
  if (bytes === 0) throw new RangeError(`vortex: invalid region config ${JSON.stringify(c)}`);
  const pages = limits.minPages + Math.ceil(bytes / PAGE);
  if (pages > limits.maxPages) {
    throw new RangeError(`vortex: region needs ${pages} pages, the module allows ${limits.maxPages}`);
  }
  const memory = new WebAssembly.Memory({ initial: limits.minPages, maximum: pages, shared: true });
  const epochMs = nowMs();
  const api = instantiate(module, memory, epochMs);
  const base = u32(api.vortex_create(...args));
  if (base === 0) throw new Error('vortex: region creation failed');
  return { module, memory, base, epochMs, api };
}
