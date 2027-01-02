'use strict';
// The floor a pool cannot go below: start, load the task file, answer one task.
const { parentPort } = require('node:worker_threads');
parentPort.once('message', async ({ filename, task, viaRequire }) => {
  const ns = viaRequire ? require(filename) : await import(filename);
  const fn = typeof ns === 'function' ? ns : ns.default;
  parentPort.postMessage(await fn(task));
});
