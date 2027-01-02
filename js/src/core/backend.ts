// Chooses the core for a pool. The shim talks to a region only through CoreApi; which core
// implements it is decided here, once. Workers attach through core/attach.ts.
import { createRustRegion } from '../wasm/module';
import { type CoreApi, type CoreKind, u32 } from './api';
import type { RegionHandle } from './attach';
import { MAX_SLOTS, MAX_WORKERS, type Config } from './layout';
import { createJsRegion } from './js/region';

export interface Region extends RegionHandle { api: CoreApi }

/** Spec §1 limits, the same for both cores (js/test/core-conformance.test.mjs). */
export const coreLimits = { maxWorkers: MAX_WORKERS, maxSlots: MAX_SLOTS } as const;

export function createRegion (core: CoreKind, config: Config): Region {
  if (core === 'js') {
    const r = createJsRegion(config);
    return { core, memory: r.memory, base: r.base, module: null, stackTops: [], api: r.api };
  }
  const r = createRustRegion(config);
  const stackTops = Array.from({ length: config.workers }, (_, w) => u32(r.api.vortex_stack_top(r.base, w)));
  return { core, memory: r.memory, base: r.base, module: r.module, stackTops, api: r.api };
}
