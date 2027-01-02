'use strict';
// A worker thread that is not part of a pool: reports the built-in modules it has loaded.
require('node:worker_threads').parentPort.postMessage([...process.moduleLoadList]);
