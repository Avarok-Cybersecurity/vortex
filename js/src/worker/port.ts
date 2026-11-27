// The worker's end of its MessagePort. Names and lane-3 arguments are posted before
// the ticket that needs them, so a missing one can always be pulled synchronously.
import { receiveMessageOnPort, type MessagePort } from 'node:worker_threads';

import { MSG_DROP, MSG_NAME, MSG_NUDGE, MSG_TASK, type ToWorker } from '../protocol';

export interface TaskName { filename: string, name: string }

export class WorkerPort {
  readonly #names = new Map<number, TaskName>();
  readonly #tasks = new Map<number, unknown>();

  constructor (readonly port: MessagePort) {}

  /** Stores what a message carries; true if it asks the worker to look for work. */
  absorb (message: ToWorker): boolean {
    switch (message.k) {
      case MSG_NAME:
        this.#names.set(message.id, { filename: message.filename, name: message.name });
        return false;
      case MSG_TASK:
        this.#tasks.set(message.ticket, message.task);
        return false;
      case MSG_NUDGE:
        return true;
      case MSG_DROP:
        this.#tasks.delete(message.ticket);
        return false;
    }
  }

  name (id: number): TaskName {
    for (;;) {
      const entry = this.#names.get(id);
      if (entry !== undefined) return entry;
      this.#pull();
    }
  }

  task (ticket: number): unknown {
    while (!this.#tasks.has(ticket)) this.#pull();
    const task = this.#tasks.get(ticket);
    this.#tasks.delete(ticket);
    return task;
  }

  #pull (): void {
    const entry = receiveMessageOnPort(this.port);
    if (entry === undefined) throw new Error('vortex: a message the inbox refers to is missing');
    this.absorb(entry.message as ToWorker);
  }
}
