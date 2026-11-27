// Creating and attaching a JS-core region: a shared WebAssembly.Memory holding the
// spec layout at base 0, so the arena codec works unchanged on either core.
import { nowMs } from '../clock';
import { META_WORDS, PAGE, metaWords, plan, type Config } from '../layout';
import { JsCore } from './core';
import * as hist from './hist';
import { initFree } from './parts';
import { Views } from './views';

const BASE = 0;

export function createJsRegion (config: Config): { memory: WebAssembly.Memory, base: number, epochMs: number, api: JsCore } {
  const p = plan(config);
  if (p === null) throw new RangeError(`vortex: invalid region config ${JSON.stringify(config)}`);
  const pages = Math.ceil(p.total / PAGE);
  const memory = new WebAssembly.Memory({ initial: pages, maximum: pages, shared: true });
  new Uint32Array(memory.buffer, BASE, META_WORDS).set(metaWords(p));
  const epochMs = nowMs();
  const api = attachJsRegion(memory, BASE, epochMs);
  initFree(api.v);
  for (let id = 0; id < p.histCount; id++) hist.reset(api.v, id);
  return { memory, base: BASE, epochMs, api };
}

export function attachJsRegion (memory: WebAssembly.Memory, base: number, epochMs: number): JsCore {
  return new JsCore(new Views(memory, base, () => (nowMs() - epochMs) * 1000));
}
