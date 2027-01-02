'use strict';
// Where this worker thread's code came from: 'source', 'main' or 'thread' (js/src/worker/boot.ts).
module.exports = () => globalThis[Symbol.for('@avarok/vortex.thread')].codeFrom;
