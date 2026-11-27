'use strict';
// The task functions every implementation runs. Fixed work, no I/O.

/** Busy-waits `us` microseconds of wall time on the calling thread. */
function busy (us) {
  const end = process.hrtime.bigint() + BigInt(us) * 1000n;
  while (process.hrtime.bigint() < end);
}

module.exports = {
  echo: (x) => x,
  obj: (x) => ({ v: x, s: 'payload', a: [x, x + 1] }),
  spin50: (x) => { busy(50); return x; }
};
