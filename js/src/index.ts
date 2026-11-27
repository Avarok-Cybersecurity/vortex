import Piscina from './piscina';
import { kQueueOptions, kTransferable, kValue } from './symbols';
import { FixedQueue } from './queue/fixed_queue';
import { ArrayTaskQueue } from './queue/array_queue';
import { version } from './version';

export type { PiscinaTask, TaskQueue, Task } from './queue/task_queue';
export type { Options, FilledOptions } from './config/options';
export type { RunOptions, CloseOptions } from './piscina';
export type { PiscinaWorker } from './pool/worker_info';
export type { PiscinaLoadBalancer } from './pool/balancer';
export type { PiscinaHistogram, PiscinaHistogramSummary } from './pool/histogram';

const move = Piscina.move;
const isWorkerThread = Piscina.isWorkerThread;
const workerData = Piscina.workerData;

export default Piscina;
export {
  Piscina,
  kTransferable as transferableSymbol,
  kValue as valueSymbol,
  kQueueOptions as queueOptionsSymbol,
  version,
  FixedQueue,
  ArrayTaskQueue,
  move,
  isWorkerThread,
  workerData
};
