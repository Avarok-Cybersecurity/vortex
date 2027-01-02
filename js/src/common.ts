// `node:url` and `node:os` are loaded where they are used: a worker thread runs this file
// and needs neither (js/test/worker-start.test.mjs).
import { kMovable, kTransferable, kValue } from './symbols';
import { threadShared } from './thread_shared';

export interface Transferable {
  readonly [kTransferable]: object;
  readonly [kValue]: object;
}

/** True if `value` implements the Transferable interface. */
export function isTransferable (value: unknown): value is Transferable {
  return (
    value != null &&
    typeof value === 'object' &&
    kTransferable in value &&
    kValue in value
  );
}

/** True if `value` is a Transferable returned by `move()`. */
export function isMovable (value: unknown): value is Transferable {
  return isTransferable(value) && (value as { [kMovable]?: unknown })[kMovable] === true;
}

export function markMovable (value: object): void {
  Object.defineProperty(value, kMovable, {
    enumerable: false,
    configurable: true,
    writable: true,
    value: true
  });
}

/** Per-thread state behind the `isWorkerThread` and `workerData` statics. */
export const commonState = threadShared.common;

export function maybeFileURLToPath (filename: string): string {
  if (!filename.startsWith('file:')) return filename;
  const { fileURLToPath } = require('node:url') as typeof import('node:url');
  return fileURLToPath(new URL(filename));
}

export function getAvailableParallelism (): number {
  return (require('node:os') as typeof import('node:os')).availableParallelism();
}

/** Copies own properties onto a prototype-less object, so that options are never
 * resolved through a polluted prototype chain. */
export function withNullPrototype<T extends object> (source: T, overrides?: Partial<T>): T {
  return Object.assign(Object.create(null) as T, source, overrides);
}

export interface Resolvers<T> { promise: Promise<T>, resolve: (value: T) => void, reject: (err: unknown) => void }

/** `Promise.withResolvers` (Node.js 22+), with piscina's fallback for Node.js 20. */
export function promiseResolvers<T> (): Resolvers<T> {
  if (typeof Promise.withResolvers === 'function') return Promise.withResolvers<T>();
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
