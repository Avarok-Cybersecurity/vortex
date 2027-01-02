// The worker thread's code, run by worker/entry.ts with the startup message if it had arrived.
import { parentPort, workerData } from 'node:worker_threads';

import { READY, type StartupMessage } from './protocol';
import { commonState } from './common';
import { applyNice } from './nice';
import { threadShared } from './thread_shared';
import { boot } from './worker/boot';
import { getHandler } from './worker/handler';
import { WorkerRuntime } from './worker/runtime';
import { deliverStartup } from './worker/startup';

commonState.isWorkerThread = true;
commonState.workerData = workerData;
threadShared.codeCached = boot.cached;

// piscina's environment switches, read the same way.
const envDisablesAtomics = process.env.PISCINA_DISABLE_ATOMICS === '1';
const envEnablesAsyncAtomics = process.env.PISCINA_ENABLE_ASYNC_ATOMICS === '1';

async function start (msg: StartupMessage): Promise<void> {
  applyNice(msg.niceIncrement);
  try {
    if (msg.filename != null) await getHandler(msg.filename, msg.name);
    const useAtomics = !envDisablesAtomics && msg.atomics !== 'disabled';
    const blocking = useAtomics && !envEnablesAsyncAtomics && msg.atomics !== 'async';
    parentPort!.postMessage({ [READY]: true });
    new WorkerRuntime(msg, blocking).pump();
  } catch (error) {
    queueMicrotask(() => { throw error; });
  }
}

deliverStartup(parentPort!, boot.startup, (msg) => { void start(msg); });
