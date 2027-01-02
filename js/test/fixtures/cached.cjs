'use strict';
// Whether this worker thread's code came from the code cache (js/src/worker/boot.ts).
module.exports = () => globalThis[Symbol.for('@avarok/vortex.thread')].codeCached;
