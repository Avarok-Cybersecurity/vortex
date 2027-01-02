// Implementations side by side on one machine that runs nothing else (a GitHub runner):
//   node bench/ab.mjs <reps> <threads,...> <out.jsonl> <reference,impl,...> <workload,...>
// Every repetition runs every implementation once per cell, in an order that rotates, each in
// a fresh process. The table gives each implementation against the first one: the ratio of the
// medians, above 1 when it is faster, with a 95% interval (bench/stats.mjs). `impl` as in
// bench/impls.mjs; `vortex@<label>` is a build in steps/<label>/dist.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { cpus, platform, arch } from 'node:os';
import { fileURLToPath } from 'node:url';

import { median, ratioInterval } from './stats.mjs';
import { WORKLOADS } from './workloads.mjs';

const [repsArg, threadsArg, out, implArg, workloadArg] = process.argv.slice(2);
if (!repsArg || !threadsArg || !out || !implArg || !workloadArg) {
  throw new Error('usage: ab.mjs <reps> <threads,...> <out.jsonl> <reference,impl,...> <workload,...>');
}
const reps = Number(repsArg);
const impls = implArg.split(',');
const workloads = workloadArg.split(',');
const threadCounts = threadsArg.split(',').map(Number);
const METRICS = {
  throughput: [['tasksPerSec', 'tasks/s', 'higher']],
  latency: [['p50us', 'p50 µs', 'lower'], ['p99us', 'p99 µs', 'lower']],
  start: [['constructUs', 'constructor µs', 'lower'], ['firstResultUs', 'to first result µs', 'lower']]
};
const cell = fileURLToPath(new URL('./cell.mjs', import.meta.url));
const machine = { node: process.version, cpu: cpus()[0].model, cores: cpus().length, os: `${platform()} ${arch()}` };
const records = [];

for (let rep = 0; rep < reps; rep++) {
  for (const workload of workloads) {
    if (WORKLOADS[workload] === undefined) throw new Error(`unknown workload: ${workload}`);
    for (const threads of threadCounts) {
      for (let i = 0; i < impls.length; i++) {
        const impl = impls[(i + rep) % impls.length];
        const result = JSON.parse(execFileSync(process.execPath, [cell, impl, workload, threads], { encoding: 'utf8', timeout: 120000 }));
        const record = { ...result, rep, ...machine };
        records.push(record);
        appendFileSync(out, JSON.stringify(record) + '\n');
      }
    }
  }
}

const shown = (x) => x >= 1000 ? Math.round(x).toLocaleString('en-US') : x.toFixed(1);
const [reference, ...others] = impls;
console.log(`${machine.cpu}, ${machine.cores} CPUs, ${machine.os}, Node.js ${machine.node}; median of ${reps} runs; ratios against ${reference}, above 1 is faster, 95% interval in brackets\n`);
console.log(`| workload | threads | ${impls.join(' | ')} | ${others.map((o) => `${o} / ${reference}`).join(' | ')} |\n|${'---|'.repeat(2 + impls.length + others.length)}`);
for (const workload of workloads) {
  for (const [metric, label, better] of METRICS[WORKLOADS[workload].kind]) {
    for (const threads of threadCounts) {
      const of = (impl) => records.filter((r) => r.impl === impl && r.workload === workload && r.threads === threads)
        .sort((a, b) => a.rep - b.rep).map((r) => r[metric]);
      const base = of(reference);
      const ratios = others.map((impl) => {
        const { ratio, low, high } = better === 'higher' ? ratioInterval(of(impl), base) : ratioInterval(base, of(impl));
        return `${ratio.toFixed(2)} [${low.toFixed(2)}, ${high.toFixed(2)}]`;
      });
      console.log(`| ${[`${workload}, ${label}`, threads, ...impls.map((impl) => shown(median(of(impl)))), ...ratios].join(' | ')} |`);
    }
  }
}
