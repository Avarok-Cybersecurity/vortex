import { threadShared } from './thread_shared';

// Symbol identities shared with piscina: the `Symbol.for` keys are part of the
// interface (user code and piscina-aware libraries look them up by these names).
// The two unregistered ones are one per thread (thread_shared.ts), not one per copy of this file.
export const kMovable: unique symbol = threadShared.kMovable as never;
export const kWorkerData: unique symbol = threadShared.kWorkerData as never;
export const kTransferable = Symbol.for('Piscina.transferable');
export const kValue = Symbol.for('Piscina.valueOf');
export const kQueueOptions = Symbol.for('Piscina.queueOptions');
