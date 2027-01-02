// How a worker thread gets its startup message. The pool posts it when it constructs the
// worker, so the file the thread starts from normally finds it on the port (worker/entry.ts)
// and the worker starts at once, with no listener. A worker that had to wait for a record
// gets it later, as an event.
import type { MessagePort } from 'node:worker_threads';

import type { StartupMessage } from '../protocol';

export function deliverStartup (port: MessagePort, waiting: StartupMessage | undefined, start: (msg: StartupMessage) => void): void {
  if (waiting !== undefined) start(waiting);
  else port.on('message', start);
}
