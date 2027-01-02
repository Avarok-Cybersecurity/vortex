// Messages between the main thread and a worker. Steady-state requests and results
// travel through shared memory; the port carries only what shared memory cannot.
import type { MessagePort } from 'node:worker_threads';

import type { RegionHandle } from './core/attach';

/** Sent by a worker on its parentPort once its default handler is loaded (piscina). */
export const READY = '_WORKER_READY';

export interface StartupMessage {
  filename: string | null
  name: string
  port: MessagePort
  atomics: 'sync' | 'async' | 'disabled'
  niceIncrement: number
  region: RegionHandle
  record: number
  arena: number
  slotBytes: number
  /** The worker code compiled by an earlier thread of this process, once there is one. */
  code: WorkerCode | null
  /** One shared word: whether the main thread wants this thread's compiled code. */
  codeWanted: Int32Array
  /** One shared word: the pool's live workers (pool/transport.ts). */
  live: Int32Array
  /** What the process may use in parallel, as the main thread sees it. */
  cpus: number
}

/** The worker's source and the code cache made from it, both in shared memory. */
export interface WorkerCode { source: Uint8Array, cache: Uint8Array }

/** The values of `codeWanted`: the main thread has the code, wants it, a thread is making it. */
export const CODE_HAVE = 0;
export const CODE_WANTED = 1;
export const CODE_CLAIMED = 2;

export const MSG_NAME = 0;
export const MSG_TASK = 1;
export const MSG_NUDGE = 2;
export const MSG_RESULT = 3;
export const MSG_DROP = 4;
export const MSG_WAKE = 5;
export const MSG_CODE = 6;

/** Main → worker: registers a (filename, name) pair under a numeric id. */
export interface NameMessage { k: typeof MSG_NAME, id: number, filename: string, name: string }
/** Main → worker: a task argument that lane 1 cannot carry. */
export interface TaskMessage { k: typeof MSG_TASK, ticket: number, task: unknown }
/** Main → worker: new work is in the inbox of a worker that is not parked. */
export interface NudgeMessage { k: typeof MSG_NUDGE }
/** Main → worker: a staged task was withdrawn; forget its lane-3 argument if any. */
export interface DropMessage { k: typeof MSG_DROP, ticket: number }
/** Worker → main: a result or error that lane 1 cannot carry. */
export interface ResultMessage { k: typeof MSG_RESULT, ticket: number, result: unknown, error: unknown }

export type ToWorker = NameMessage | TaskMessage | NudgeMessage | DropMessage;
/** Worker → main: a completion found the main thread waiting; drain now (a port
 * message reaches the main thread sooner than the resolution of its waitAsync). */
export interface WakeMessage { k: typeof MSG_WAKE }

/** Worker → main: this thread's compiled code (worker/code_offer.ts). */
export interface CodeMessage { k: typeof MSG_CODE, source: string, cache: Uint8Array }

export type ToMain = ResultMessage | WakeMessage | CodeMessage;
