export interface AbortSignalEventTarget {
  addEventListener: (name: 'abort', listener: () => void, options?: { once: boolean }) => void;
  removeEventListener: (name: 'abort', listener: () => void) => void;
  aborted?: boolean;
  reason?: unknown;
}

export interface AbortSignalEventEmitter {
  off: (name: 'abort', listener: () => void) => void;
  once: (name: 'abort', listener: () => void) => void;
}

export type AbortSignalAny = AbortSignalEventTarget | AbortSignalEventEmitter;

export class AbortError extends Error {
  constructor (reason?: unknown) {
    super('The task has been aborted', { cause: reason });
  }

  override get name (): string {
    return 'AbortError';
  }
}

/** Subscribes once to `abort`; returns the unsubscribe function. */
export function onabort (signal: AbortSignalAny, listener: () => void): () => void {
  if ('addEventListener' in signal) {
    signal.addEventListener('abort', listener, { once: true });
    return () => signal.removeEventListener('abort', listener);
  }
  signal.once('abort', listener);
  return () => signal.off('abort', listener);
}

export function abortReason (signal: AbortSignalAny): unknown {
  return (signal as AbortSignalEventTarget).reason;
}
