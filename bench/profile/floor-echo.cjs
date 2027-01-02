'use strict';
// The floor with one round trip: answer the first message, with no pool around it.
const { parentPort } = require('node:worker_threads');
parentPort.once('message', (m) => parentPort.postMessage(m));
