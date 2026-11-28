// Histogram summaries in piscina's shape (milliseconds), computed by the core over
// microsecond samples. An empty histogram reads like an empty Node.js
// RecordableHistogram, which piscina exposes directly.
import { HIST_RUN, HIST_WAIT, halves, type StatsOps } from '../core/api';

export interface PiscinaHistogramSummary {
  average: number, mean: number, stddev: number, min: number, max: number
  p0_001: number, p0_01: number, p0_1: number, p1: number, p2_5: number, p10: number
  p25: number, p50: number, p75: number, p90: number, p97_5: number, p99: number
  p99_9: number, p99_99: number, p99_999: number
}

export interface PiscinaHistogram {
  runTime: PiscinaHistogramSummary
  waitTime: PiscinaHistogramSummary
  resetRunTime (): void
  resetWaitTime (): void
}

/** `RecordableHistogram.min` before any sample (int64 max, as a double). */
const NODE_EMPTY_MIN = 9223372036854775807;

const PERCENTILES = [
  ['p0_001', 0.001], ['p0_01', 0.01], ['p0_1', 0.1], ['p1', 1], ['p2_5', 2.5],
  ['p10', 10], ['p25', 25], ['p50', 50], ['p75', 75], ['p90', 90], ['p97_5', 97.5],
  ['p99', 99], ['p99_9', 99.9], ['p99_99', 99.99], ['p99_999', 99.999]
] as const;

export function summarize (v: StatsOps, base: number, id: number): PiscinaHistogramSummary {
  const empty = v.vortex_hist_count(base, id) === 0;
  const mean = empty ? NaN : v.vortex_hist_mean(base, id);
  const stddev = empty ? NaN : Math.sqrt(v.vortex_hist_variance(base, id));
  const summary: Record<string, number> = {
    average: mean / 1000,
    mean: mean / 1000,
    stddev: stddev / 1000,
    min: (empty ? NODE_EMPTY_MIN : v.vortex_hist_min(base, id)) / 1000,
    max: (empty ? 0 : v.vortex_hist_max(base, id)) / 1000
  };
  for (const [key, p] of PERCENTILES) {
    summary[key] = (empty ? 0 : v.vortex_hist_percentile(base, id, p)) / 1000;
  }
  return summary as unknown as PiscinaHistogramSummary;
}

/** piscina's conversion of a millisecond duration to an integer sample (µs, ≥ 1). */
export function toHistogramIntegerNano (milliseconds: number): number {
  return Math.max(1, Math.trunc(milliseconds * 1000));
}

/** Pool-wide run and wait time (piscina's PiscinaHistogramHandler). */
export class PiscinaHistogramHandler {
  constructor (private readonly v: StatsOps, private readonly base: number) {}

  get runTimeSummary (): PiscinaHistogramSummary { return summarize(this.v, this.base, HIST_RUN); }
  get waitTimeSummary (): PiscinaHistogramSummary { return summarize(this.v, this.base, HIST_WAIT); }
  get runTimeCount (): number { return this.v.vortex_hist_count(this.base, HIST_RUN); }

  recordRunTime (ms: number): void { this.v.vortex_hist_record(this.base, HIST_RUN, ...halves(toHistogramIntegerNano(ms))); }
  recordWaitTime (ms: number): void { this.v.vortex_hist_record(this.base, HIST_WAIT, ...halves(toHistogramIntegerNano(ms))); }
  resetRunTime (): void { this.v.vortex_hist_reset(this.base, HIST_RUN); }
  resetWaitTime (): void { this.v.vortex_hist_reset(this.base, HIST_WAIT); }
}
