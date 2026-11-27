// Workers become ready asynchronously; the pool tracks pending and ready ones
// (piscina's AsynchronouslyCreatedResource / AsynchronouslyCreatedResourcePool).
import assert from 'node:assert';

export abstract class AsynchronouslyCreatedResource {
  onreadyListeners: Array<() => void> | null = [];
  ondestroyListeners: Array<() => void> | null = [];

  markAsReady (): void {
    const listeners = this.onreadyListeners;
    assert(listeners != null);
    this.onreadyListeners = null;
    for (const listener of listeners) listener();
  }

  isReady (): boolean {
    return this.onreadyListeners == null;
  }

  onReady (fn: () => void): void {
    if (this.onreadyListeners == null) {
      fn();
      return;
    }
    this.onreadyListeners.push(fn);
  }

  onDestroy (fn: () => void): void {
    this.ondestroyListeners?.push(fn);
  }

  markAsDestroyed (): void {
    const listeners = this.ondestroyListeners;
    assert(listeners != null);
    this.ondestroyListeners = null;
    for (const listener of listeners) listener();
  }

  isDestroyed (): boolean {
    return this.ondestroyListeners == null;
  }

  abstract currentUsage (): number;
}

export class AsynchronouslyCreatedResourcePool<T extends AsynchronouslyCreatedResource> {
  pendingItems = new Set<T>();
  readyItems = new Set<T>();
  onAvailableListeners: Array<(item: T) => void> = [];
  onTaskDoneListeners: Array<(item: T) => void> = [];

  constructor (readonly maximumUsage: number) {}

  add (item: T): void {
    this.pendingItems.add(item);
    item.onReady(() => {
      if (this.pendingItems.has(item)) {
        this.pendingItems.delete(item);
        this.readyItems.add(item);
        this.maybeAvailable(item);
      }
    });
  }

  delete (item: T): void {
    this.pendingItems.delete(item);
    this.readyItems.delete(item);
  }

  * [Symbol.iterator] (): Generator<T> {
    yield * this.pendingItems;
    yield * this.readyItems;
  }

  get size (): number {
    return this.pendingItems.size + this.readyItems.size;
  }

  maybeAvailable (item: T): void {
    if (item.currentUsage() < this.maximumUsage) {
      for (const listener of this.onAvailableListeners) listener(item);
    }
  }

  onAvailable (fn: (item: T) => void): void {
    this.onAvailableListeners.push(fn);
  }

  taskDone (item: T): void {
    for (let i = 0; i < this.onTaskDoneListeners.length; i++) this.onTaskDoneListeners[i]!(item);
  }

  onTaskDone (fn: (item: T) => void): void {
    this.onTaskDoneListeners.push(fn);
  }

  getCurrentUsage (): number {
    let inFlight = 0;
    for (const worker of this.readyItems) {
      const usage = worker.currentUsage();
      if (Number.isFinite(usage)) inFlight += usage;
    }
    return inFlight;
  }
}
