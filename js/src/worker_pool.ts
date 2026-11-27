// Module path kept from piscina (`dist/worker_pool`), which typed code imports from.
export type { PiscinaWorker } from './pool/worker_info';
export { WorkerInfo } from './pool/worker_info';
export { LeastBusyBalancer } from './pool/balancer';
export type { PiscinaLoadBalancer, LeastBusyBalancerOptions } from './pool/balancer';
