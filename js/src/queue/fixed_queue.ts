// A queue made of linked fixed-size ring buffers: `tail` is where items leave (shift)
// and `head` where they arrive (push), following Node.js lib/internal/fixed_queue.js
// (MIT), extended with `unshift` and `remove` with piscina 5.3.2's semantics.
import type { Task, TaskQueue } from './task_queue';
import { RingBuffer } from './ring_buffer';

export class FixedQueue implements TaskQueue {
  head: RingBuffer;
  tail: RingBuffer;
  #size = 0;

  constructor () {
    this.head = this.tail = new RingBuffer();
  }

  isEmpty (): boolean {
    return this.head.isEmpty();
  }

  push (task: Task): void {
    if (this.head.isFull()) {
      this.head = this.head.next = new RingBuffer();
    }
    this.head.push(task);
    this.#size++;
  }

  unshift (task: Task): void {
    if (this.tail.isFull()) {
      const newTail = new RingBuffer();
      newTail.next = this.tail;
      this.tail = newTail;
    }
    this.tail.unshift(task);
    this.#size++;
  }

  shift (): Task | null {
    const tail = this.tail;
    const next = tail.shift();
    if (next !== null) this.#size--;
    if (tail.isEmpty() && tail.next !== null) {
      this.tail = tail.next;
      tail.next = null;
    }
    return next;
  }

  remove (task: Task): void {
    let prev: RingBuffer | null = null;
    let buffer = this.tail;
    for (;;) {
      if (buffer.includes(task)) {
        buffer.remove(task);
        this.#size--;
        break;
      }
      if (buffer.next === null) break;
      prev = buffer;
      buffer = buffer.next;
    }
    if (!buffer.isEmpty()) return;
    if (prev === null) {
      if (buffer.next !== null) this.tail = buffer.next;
    } else if (buffer.next === null) {
      this.head = prev;
    } else {
      prev.next = buffer.next;
    }
  }

  get size (): number {
    return this.#size;
  }
}
