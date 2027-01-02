'use strict';
// What a worker thread of a pool has loaded, and what the package sees when the task
// itself requires it (a second copy of the modules the worker entry already contains).
const { isMainThread, workerData } = require('node:worker_threads');

module.exports = ({ main, move } = {}) => {
  if (main === undefined) return { files: Object.keys(require.cache), builtins: [...process.moduleLoadList] };
  const Pool = require(main);
  if (move) return Pool.move(new Uint8Array([1, 2, 3]).buffer);
  return {
    isMainThread,
    isWorkerThread: Pool.isWorkerThread,
    sameWorkerData: Pool.workerData === workerData,
    workerData: Pool.workerData
  };
};
