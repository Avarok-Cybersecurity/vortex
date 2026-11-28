'use strict';
// workerpool registers named functions instead of exporting a handler.
require('workerpool').worker(require('./fns.cjs'));
