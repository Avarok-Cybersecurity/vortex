// Fixed iteration counts per workload (no time-based runs). Shared by cell and run.
export const WORKLOADS = {
  // Throughput: `tasks` tasks, at most `window` in flight.
  echo: { fn: 'echo', kind: 'throughput', tasks: 200000, window: 1024, warmup: 5000 },
  obj: { fn: 'obj', kind: 'throughput', tasks: 100000, window: 1024, warmup: 5000 },
  spin50: { fn: 'spin50', kind: 'throughput', tasks: 40000, window: 1024, warmup: 2000 },
  // Latency: one task at a time, round trip per task.
  latency: { fn: 'echo', kind: 'latency', tasks: 20000, warmup: 2000 },
  // Start: a new pool per sample, until its first result, then closed.
  start: { fn: 'echo', kind: 'start', tasks: 60, warmup: 10 },
  // The same for the first pool of a process only: one sample per process, nothing before it.
  first: { fn: 'echo', kind: 'start', tasks: 1, warmup: 0 }
};
