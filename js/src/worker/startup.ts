// How a worker thread gets its startup message. The pool posts it when it constructs the
// worker, so it is normally on the port before the thread runs: taking it off the port at
// once saves the turn of the event loop that would deliver it. A worker that had to wait
// for a record gets it later, as an event.
import type { MessagePort } from 'node:worker_threads';

import type { StartupMessage } from '../protocol';

type Receive = (port: MessagePort) => { message: unknown } | undefined;

export function deliverStartup (port: MessagePort, receive: Receive, start: (msg: StartupMessage) => void): void {
  port.on('message', start);
  const waiting = receive(port);
  if (waiting !== undefined) start(waiting.message as StartupMessage);
}
