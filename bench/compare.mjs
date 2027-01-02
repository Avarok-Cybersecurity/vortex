// This build against a released one, on one machine: node bench/compare.mjs <version> <reps> <threads,...> <out.jsonl>
// For a machine that runs nothing else (a GitHub runner): no load gate. The released package is measured
// twice, under two names, so that the table shows how much two runs of the same code differ. A second
// table compares both cores of this build with piscina 5.3.2 and 5.4.0.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { cpus, platform, arch, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORKLOADS } from './workloads.mjs';

const [version, repsArg, threadsArg, out] = process.argv.slice(2);
if (!version || !repsArg || !threadsArg || !out) throw new Error('usage: compare.mjs <version> <reps> <threads,...> <out.jsonl>');
const COPIES = ['released', 'again'];
const CORES = ['js', 'rust'];
const PISCINAS = ['piscina', 'piscina@5.4.0'];
const METRICS = {
  throughput: [['tasksPerSec', 'tasks/s', 'higher']],
  latency: [['p50us', 'p50 µs', 'lower'], ['p99us', 'p99 µs', 'lower']],
  start: [['constructUs', 'constructor µs', 'lower'], ['firstResultUs', 'to first result µs', 'lower']]
};
const path = (p) => fileURLToPath(new URL(p, import.meta.url));

function fetchReleased () {
  const dir = mkdtempSync(join(tmpdir(), 'vortex-released-'));
  const tarball = execFileSync('npm', ['pack', '--silent', '--pack-destination', dir, `@avarok/vortex@${version}`], { encoding: 'utf8' }).trim();
  for (const copy of COPIES) {
    const home = path(`../steps/${copy}`);
    if (existsSync(home)) throw new Error(`${home} exists; remove it first`);
    mkdirSync(home, { recursive: true });
    execFileSync('tar', ['-xzf', join(dir, tarball), '-C', home, '--strip-components=1']);
  }
}

const machine = { node: process.version, cpu: cpus()[0].model, cores: cpus().length, os: `${platform()} ${arch()}`, released: version };
const records = [];
function runCell (impl, workload, threads, rep) {
  const result = JSON.parse(execFileSync(process.execPath, [path('./cell.mjs'), impl, workload, threads], { encoding: 'utf8', timeout: 120000 }));
  const record = { ...result, rep, ...machine };
  records.push(record);
  appendFileSync(out, JSON.stringify(record) + '\n');
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const shown = (x) => x >= 1000 ? Math.round(x).toLocaleString('en-US') : x.toFixed(1);

function table (threadCounts) {
  console.log(`${machine.cpu}, ${machine.cores} CPUs, ${machine.os}, Node.js ${machine.node}; median of ${repsArg} runs\n`);
  console.log(`| workload | threads | core | ${version} | this build | this build / ${version} | ${version} / itself |\n|---|---|---|---|---|---|---|`);
  for (const [workload, { kind }] of Object.entries(WORKLOADS)) {
    for (const [metric, label, better] of METRICS[kind]) {
      for (const threads of threadCounts) {
        for (const core of CORES) {
          const of = (impl) => median(records.filter((r) => r.impl === `${impl}:${core}` && r.workload === workload && r.threads === Number(threads)).map((r) => r[metric]));
          const [released, again, current] = [of('vortex@released'), of('vortex@again'), of('vortex')];
          const speed = (x) => (better === 'higher' ? x / released : released / x).toFixed(2);
          console.log(`| ${workload}, ${label} | ${threads} | ${core} | ${shown(released)} | ${shown(current)} | ${speed(current)} | ${speed(again)} |`);
        }
      }
    }
  }
  console.log('\nRatios above 1 mean faster.');
}

function piscinaTable (threadCounts) {
  console.log('\n| workload | threads | piscina 5.3.2 | piscina 5.4.0 | JS core | Rust core | JS / 5.3.2 | JS / 5.4.0 | Rust / 5.3.2 | Rust / 5.4.0 |\n|---|---|---|---|---|---|---|---|---|---|');
  for (const [workload, { kind }] of Object.entries(WORKLOADS)) {
    for (const [metric, label, better] of METRICS[kind]) {
      for (const threads of threadCounts) {
        const of = (impl) => median(records.filter((r) => r.impl === impl && r.workload === workload && r.threads === Number(threads)).map((r) => r[metric]));
        const theirs = PISCINAS.map(of);
        const ours = CORES.map((core) => of(`vortex:${core}`));
        const speeds = ours.flatMap((x) => theirs.map((y) => `${(better === 'higher' ? x / y : y / x).toFixed(2)}×`));
        console.log(`| ${[`${workload}, ${label}`, threads, ...[...theirs, ...ours].map(shown), ...speeds].join(' | ')} |`);
      }
    }
  }
}

fetchReleased();
const builds = ['vortex@released', 'vortex', 'vortex@again'];
const threadCounts = threadsArg.split(',');
for (let rep = 0; rep < Number(repsArg); rep++) {
  for (const workload of Object.keys(WORKLOADS)) {
    for (const threads of threadCounts) {
      for (const core of CORES) {
        for (let i = 0; i < builds.length; i++) runCell(`${builds[(i + rep) % builds.length]}:${core}`, workload, threads, rep);
      }
      for (const impl of PISCINAS) runCell(impl, workload, threads, rep);
    }
  }
}
table(threadCounts);
piscinaTable(threadCounts);
