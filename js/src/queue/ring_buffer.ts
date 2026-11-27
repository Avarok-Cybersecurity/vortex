// One fixed-size circular buffer of FixedQueue. The layout (one wasted cell so that
// `top === bottom` means empty) follows Node.js lib/internal/fixed_queue.js (MIT).
import assert from 'node:assert';

import type { Task } from './task_queue';

/** Cells per buffer; a power of two. Same as piscina 5.3.2, whose behaviour at
 * buffer boundaries (2047 items per buffer) its tests pin. */
export const kSize = 2048;
const kMask = kSize - 1;

export class RingBuffer {
  bottom = 0;
  top = 0;
  list: Array<Task | undefined> = new Array<Task | undefined>(kSize);
  next: RingBuffer | null = null;

  isEmpty (): boolean {
    return this.top === this.bottom;
  }

  isFull (): boolean {
    return ((this.top + 1) & kMask) === this.bottom;
  }

  push (task: Task): void {
    this.list[this.top] = task;
    this.top = (this.top + 1) & kMask;
  }

  unshift (task: Task): void {
    this.bottom = (this.bottom - 1) & kMask;
    this.list[this.bottom] = task;
  }

  shift (): Task | null {
    const item = this.list[this.bottom];
    if (item === undefined) return null;
    this.list[this.bottom] = undefined;
    this.bottom = (this.bottom + 1) & kMask;
    return item;
  }

  includes (task: Task): boolean {
    return this.list.includes(task);
  }

  /** Removes `task`, closing the gap by moving every later item back by one. */
  remove (task: Task): void {
    const at = this.list.indexOf(task);
    assert.notStrictEqual(at, -1);
    let curr = at;
    for (;;) {
      const next = (curr + 1) & kMask;
      this.list[curr] = this.list[next];
      if (this.list[curr] === undefined) break;
      if (next === at) {
        this.list[curr] = undefined;
        break;
      }
      curr = next;
    }
    this.top = (this.top - 1) & kMask;
  }
}
