// Compiles the core once per process and creates one shared-memory region per pool.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { memoryImportLimits, type MemoryLimits } from './binary';
import { u32, type VortexExports } from './exports';

const PAGE = 65536;
const WASM_FILE = join(__dirname, '..', 'vortex_wasm.wasm');

export interface RegionConfig {
  slots: number
  workers: number
  workerHistograms: boolean
  spinCapUs: number
  slotBytes: number
  stackBytes: number
}

/** Everything a worker needs to attach to a region (sent in its startup message). */
export interface RegionHandle {
  module: WebAssembly.Module
  memory: WebAssembly.Memory
  base: number
  epochMs: number
}

interface Compiled { module: WebAssembly.Module, limits: MemoryLimits, planner: VortexExports }
let compiled: Compiled | null = null;

export function nowMs (): number {
  return performance.timeOrigin + performance.now();
}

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

export function coreLimits (): { maxWorkers: number, maxSlots: number } {
  const { planner } = compile();
  return { maxWorkers: u32(planner.vortex_max_workers()), maxSlots: u32(planner.vortex_max_slots()) };
}

export interface Region extends RegionHandle { exports: VortexExports }

/** Creates a region in a memory sized exactly for it; throws on an invalid config. */
export function createRegion (c: RegionConfig): Region {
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
  const exports = instantiate(module, memory, epochMs);
  const base = u32(exports.vortex_create(...args));
  if (base === 0) throw new Error('vortex: region creation failed');
  return { module, memory, base, epochMs, exports };
}
