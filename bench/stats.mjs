// Medians and an interval for a ratio of medians, shared by the comparison scripts.

export const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A fixed-seed generator (mulberry32): the same samples give the same interval. */
function generator (seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RESAMPLES = 10000;

/** median(numerators) / median(denominators) with a 95% bootstrap interval. The two lists
 * hold one value per repetition, in the same order: repetitions are resampled as pairs,
 * because both sides of one repetition ran next to each other on the same machine. */
export function ratioInterval (numerators, denominators) {
  if (numerators.length !== denominators.length || numerators.length === 0) {
    throw new Error(`ratioInterval: ${numerators.length} and ${denominators.length} samples`);
  }
  const n = numerators.length;
  const random = generator(n);
  const ratios = new Float64Array(RESAMPLES);
  const a = new Array(n);
  const b = new Array(n);
  for (let r = 0; r < RESAMPLES; r++) {
    for (let i = 0; i < n; i++) {
      const pick = Math.floor(random() * n);
      a[i] = numerators[pick];
      b[i] = denominators[pick];
    }
    ratios[r] = median(a) / median(b);
  }
  ratios.sort();
  return {
    ratio: median(numerators) / median(denominators),
    low: ratios[Math.floor(0.025 * RESAMPLES)],
    high: ratios[Math.ceil(0.975 * RESAMPLES) - 1]
  };
}
