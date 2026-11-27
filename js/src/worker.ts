// Worker thread entry. The first message on parentPort is the startup message.
import { parentPort, workerData } from 'node:worker_threads';

import { READY, type StartupMessage } from './protocol';
import { commonState } from './common';
import { getHandler } from './worker/handler';
import { WorkerRuntime } from './worker/runtime';

commonState.isWorkerThread = true;
commonState.workerData = workerData;

// piscina's environment switches, read the same way.
const envDisablesAtomics = process.env.PISCINA_DISABLE_ATOMICS === '1';
const envEnablesAsyncAtomics = process.env.PISCINA_ENABLE_ASYNC_ATOMICS === '1';

async function applyNice (increment: number): Promise<void> {
  if (increment === 0) return;
  // Optional dependency, as in piscina: only a failed import is ignored.
  const nice = await import('@napi-rs/nice').catch(() => null) as { nice: (n: number) => void } | null;
  nice?.nice(increment);
}

parentPort!.on('message', async (msg: StartupMessage) => {
  await applyNice(msg.niceIncrement);
  try {
    if (msg.filename != null) await getHandler(msg.filename, msg.name);
    const useAtomics = !envDisablesAtomics && msg.atomics !== 'disabled';
    const blocking = useAtomics && !envEnablesAsyncAtomics && msg.atomics !== 'async';
    parentPort!.postMessage({ [READY]: true });
    new WorkerRuntime(msg, blocking).pump();
  } catch (error) {
    queueMicrotask(() => { throw error; });
  }
});
