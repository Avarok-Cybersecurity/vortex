// Summarises a results file: node bench/report.mjs <results.jsonl>
// Valid cells only; median with min-max over repetitions, load range beside each.
import { readFileSync } from 'node:fs';

const all = readFileSync(process.argv[2], 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const rows = all.filter((r) => r.valid);
for (const r of all.filter((x) => x.failed !== undefined)) console.log(`FAILED cell: ${r.impl} ${r.workload} rep ${r.rep} (${r.failed})`);
const groups = new Map();
for (const r of rows) {
  const key = `${r.workload}|${r.impl}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(r);
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fmt = (x) => x >= 1000 ? Math.round(x).toLocaleString('en-US') : x.toFixed(1);
const first = rows[0];
console.log(`Node ${first.node}, ${first.cpu} (${first.cores} cores), ${first.threads} worker threads\n`);
let last = '';
for (const [key, rs] of groups) {
  const [workload, impl] = key.split('|');
  if (workload !== last) {
    const metric = rs[0].tasksPerSec !== undefined ? 'tasks/s median (min–max)' : 'p50 µs median (min–max) | p99 µs median';
    console.log(`\n| ${workload} | ${metric} | reps | load (1-min) before–after |\n|---|---|---|---|`);
    last = workload;
  }
  const loads = rs.flatMap((r) => [r.before.load1, r.after.load1]);
  const loadText = `${Math.min(...loads).toFixed(1)}–${Math.max(...loads).toFixed(1)}`;
  if (rs[0].tasksPerSec !== undefined) {
    const v = rs.map((r) => r.tasksPerSec);
    console.log(`| ${impl} | ${fmt(median(v))} (${fmt(Math.min(...v))}–${fmt(Math.max(...v))}) | ${rs.length} | ${loadText} |`);
  } else {
    const p50 = rs.map((r) => r.p50us);
    const p99 = rs.map((r) => r.p99us);
    console.log(`| ${impl} | ${fmt(median(p50))} (${fmt(Math.min(...p50))}–${fmt(Math.max(...p50))}) \\| ${fmt(median(p99))} | ${rs.length} | ${loadText} |`);
  }
}
