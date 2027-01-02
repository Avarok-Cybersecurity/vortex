'use strict';
// A task file for bench/profile/tail.mjs: echoes, and on -1 returns what the instrumented
// task loop counted (idle waits by length, the spin rate it calibrated and the rate now).
module.exports = (x) => {
  if (x !== -1) return x;
  const idle = globalThis.__vortexIdle;
  if (idle === undefined) return null;
  return { calibrated: idle.calibrated, now: idle.recalibrate(), under: idle.under.map(String), counts: idle.counts };
};
