// The region layout of docs/design/10-core-spec.md, as the JS core computes it. The Rust
// core computes the same from crates/vortex-core/src/layout.rs and
// crates/vortex-wasm/src/region.rs; js/test/core-conformance.test.mjs fails if any
// offset differs.

export const MAX_SLOTS = 0xFFF0;
export const MAX_WORKERS = (1 << 12) - 1;
export const MAGIC = 0x56545831;
export const PAGE = 65536;

/** Meta: 13 u32 fields at the base (spec §2). */
export const META_WORDS = 13;
const META_BYTES = META_WORDS * 4;

/** Header word indices inside w32 (spec §3). */
export const HEAD = 0;
export const TAIL = 1;
export const DONE_SEQ = 2;
export const MAIN_WAITING = 3;
export const FREE_TOP = 4;
const HEADER_WORDS = 5;

const SUB_BITS = 7;
export const SUB_COUNT = 1 << SUB_BITS;
export const HALF_SUB = SUB_COUNT / 2;
export const BUCKETS = SUB_COUNT + (32 - SUB_BITS) * HALF_SUB;
/** 64-bit words per histogram: count, min, max, then the buckets. */
export const HIST_WORDS = 3 + BUCKETS;

export interface Config {
  slots: number
  workers: number
  workerHistograms: boolean
  spinCapUs: number
  slotBytes: number
  stackBytes: number
}

/** Word indices (w32 or w64) of every structure, and byte offsets from the base. */
export interface Plan {
  config: Config
  ringCapacity: number
  inboxCapacity: number
  states: number
  flags: number
  doneWords: number
  doneWordCount: number
  doneSummary: number
  doneSummaryCount: number
  parkMask: number
  parkWords: number
  spinBudget: number
  freeItems: number
  inboxHeads: number
  inboxTails: number
  inboxCells: number
  w32Len: number
  histograms: number
  histCount: number
  w64Len: number
  w32Off: number
  w64Off: number
  outOff: number
  arenaOff: number
  stacksOff: number
  total: number
}

const align = (n: number, to: number): number => Math.ceil(n / to) * to;
const nextPow2 = (n: number): number => 2 ** Math.ceil(Math.log2(n));
const wordsForBits = (bits: number): number => Math.ceil(bits / 32);
const isU32 = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= 0xFFFFFFFF;

/** The layout for `config`, or null if the config is invalid (no defaults, spec §1). */
export function plan (config: Config): Plan | null {
  const { slots, workers, slotBytes, stackBytes } = config;
  if (!isU32(slots) || slots === 0 || slots > MAX_SLOTS) return null;
  if (!isU32(workers) || workers === 0 || workers > MAX_WORKERS) return null;
  if (!isU32(slotBytes) || slotBytes === 0 || slotBytes % 8 !== 0) return null;
  if (!isU32(stackBytes) || stackBytes === 0 || stackBytes % 16 !== 0) return null;
  if (!isU32(config.spinCapUs)) return null;
  const ringCapacity = nextPow2(2 * slots);
  const inboxCapacity = nextPow2(slots);
  const doneWordCount = wordsForBits(slots);
  const doneSummaryCount = wordsForBits(doneWordCount);
  let at = HEADER_WORDS;
  const take = (len: number): number => { const start = at; at += len; return start; };
  const states = take(slots);
  const flags = take(slots);
  take(ringCapacity);
  const doneWords = take(doneWordCount);
  const doneSummary = take(doneSummaryCount);
  const parkMask = take(wordsForBits(workers));
  const parkWords = take(workers);
  const spinBudget = take(workers);
  const freeItems = take(slots);
  const inboxHeads = take(workers);
  const inboxTails = take(workers);
  const inboxCells = take(workers * inboxCapacity);
  const w32Len = at;
  const histCount = 2 + (config.workerHistograms ? workers : 0);
  const histograms = slots;
  const w64Len = histograms + histCount * HIST_WORDS;
  const w32Off = align(META_BYTES, 8);
  const w64Off = align(w32Off + w32Len * 4, 8);
  const outOff = w64Off + w64Len * 8;
  const arenaOff = align(outOff + 2 * slots * 4, 16);
  const stacksOff = align(arenaOff + slots * slotBytes, 16);
  const total = stacksOff + workers * stackBytes;
  if (total > 0xFFFFFFFF) return null;
  return {
    config: { ...config },
    ringCapacity,
    inboxCapacity,
    states,
    flags,
    doneWords,
    doneWordCount,
    doneSummary,
    doneSummaryCount,
    parkMask,
    parkWords,
    spinBudget,
    freeItems,
    inboxHeads,
    inboxTails,
    inboxCells,
    w32Len,
    histograms,
    histCount,
    w64Len,
    w32Off,
    w64Off,
    outOff,
    arenaOff,
    stacksOff,
    total
  };
}

/** Meta words in spec order. */
export function metaWords (p: Plan): number[] {
  const c = p.config;
  return [MAGIC, c.slots, c.workers, c.workerHistograms ? 1 : 0, c.spinCapUs, c.slotBytes, c.stackBytes,
    p.w32Off, p.w64Off, p.outOff, p.arenaOff, p.stacksOff, p.total];
}

/** Rebuilds the plan from the Meta words at a base; throws if they are not a region. */
export function planFromMeta (meta: Uint32Array): Plan {
  if (meta[0] !== MAGIC) throw new Error('vortex: not a vortex region');
  const config: Config = {
    slots: meta[1]!,
    workers: meta[2]!,
    workerHistograms: meta[3] !== 0,
    spinCapUs: meta[4]!,
    slotBytes: meta[5]!,
    stackBytes: meta[6]!
  };
  const p = plan(config);
  if (p === null) throw new Error('vortex: region meta is invalid');
  return p;
}
