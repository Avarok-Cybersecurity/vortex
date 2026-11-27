import type { Transferable } from './common';
import type { PiscinaHistogram, PiscinaHistogramHandler, PiscinaHistogramSummary } from './pool/histogram';
import { kTransferable, kValue } from './symbols';

export class DirectlyTransferable implements Transferable {
  readonly #value: object;
  constructor (value: object) { this.#value = value; }
  get [kTransferable] (): object { return this.#value; }
  get [kValue] (): object { return this.#value; }
}

export class ArrayBufferViewTransferable implements Transferable {
  readonly #view: ArrayBufferView;
  constructor (view: ArrayBufferView) { this.#view = view; }
  get [kTransferable] (): object { return this.#view.buffer; }
  get [kValue] (): object { return this.#view; }
}

/** The `histogram` property's object, shaped exactly as piscina builds it: the
 * handler hangs off a non-enumerable `histogram` property, so with recordTiming off
 * the summaries read as undefined. */
export function buildHistogram (handler: PiscinaHistogramHandler | null): PiscinaHistogram {
  interface Self { histogram: PiscinaHistogramHandler | null }
  const h = {
    get runTime (): PiscinaHistogramSummary { return (this as unknown as Self).histogram?.runTimeSummary as PiscinaHistogramSummary; },
    get waitTime (): PiscinaHistogramSummary { return (this as unknown as Self).histogram?.waitTimeSummary as PiscinaHistogramSummary; },
    resetRunTime (): void { (this as unknown as Self).histogram?.resetRunTime(); },
    resetWaitTime (): void { (this as unknown as Self).histogram?.resetWaitTime(); }
  };
  Object.defineProperty(h, 'histogram', { value: handler, writable: false, enumerable: false, configurable: false });
  return h;
}
