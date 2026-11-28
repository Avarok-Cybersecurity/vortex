// Orchestrates cells: node bench/run.mjs <reps> <threads> <out.jsonl> [impl,...] [workload,...]
// Gate (before AND after every cell): 1-min load < 15 and no CI job running (a
// GitHub Actions `Runner.Worker` process). A cell that fails the gate afterwards is
// discarded and re-run. Implementations are interleaved within each repetition.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { IMPLS, LANE1_ONLY } from './impls.mjs';
import { WORKLOADS } from './workloads.mjs';

const LOAD_LIMIT = 15;
const MAX_ATTEMPTS = 4;
/** A cell takes seconds; one still running after two minutes has hung. */
const CELL_TIMEOUT_MS = 120000;
const [repsArg, threadsArg, out, implArg, workloadArg] = process.argv.slice(2);
if (!repsArg || !threadsArg || !out) throw new Error('usage: run.mjs <reps> <threads> <out.jsonl> [impls] [workloads]');
const impls = implArg ? implArg.split(',') : IMPLS;
const workloads = workloadArg ? workloadArg.split(',') : Object.keys(WORKLOADS);
const cellScript = fileURLToPath(new URL('./cell.mjs', import.meta.url));

function ciJobs () {
  const ps = execFileSync('ps', ['-axo', 'comm'], { encoding: 'utf8' });
  return ps.split('\n').filter((l) => l.trim().endsWith('Runner.Worker')).length;
}

function gate () {
  return { load1: loadavg()[0], ciJobs: ciJobs() };
}

const ok = (g) => g.load1 < LOAD_LIMIT && g.ciJobs === 0;

async function waitForGate () {
  for (;;) {
    const g = gate();
    if (ok(g)) return g;
    process.stderr.write(`gate closed (load ${g.load1.toFixed(2)}, ci jobs ${g.ciJobs}); waiting\n`);
    await sleep(30000);
  }
}

const machine = { node: process.version, cpu: cpus()[0].model, cores: cpus().length };
for (let rep = 0; rep < Number(repsArg); rep++) {
  for (const workload of workloads) {
    for (const impl of impls) {
      if (LANE1_ONLY.has(impl) && workload === 'obj') continue;
      for (let attempt = 1; ; attempt++) {
        const before = await waitForGate();
        let result;
        try {
          result = JSON.parse(execFileSync(process.execPath, [cellScript, impl, workload, threadsArg], { encoding: 'utf8', timeout: CELL_TIMEOUT_MS }));
        } catch (err) {
          // A cell that hangs or crashes is a result (a defect to report), not a reason to stop.
          if (err.signal !== 'SIGTERM' && err.status == null) throw err;
          result = { impl, workload, threads: Number(threadsArg), failed: err.signal === 'SIGTERM' ? 'timeout' : `exit ${err.status}` };
        }
        const after = gate();
        const record = { ...result, rep, attempt, ...machine, before, after, valid: result.failed === undefined && ok(after) };
        appendFileSync(out, JSON.stringify(record) + '\n');
        process.stderr.write(`${impl} ${workload} rep ${rep} -> ${record.valid ? 'kept' : result.failed !== undefined ? `FAILED (${result.failed})` : 'DISCARDED'} (load ${before.load1.toFixed(2)} -> ${after.load1.toFixed(2)})\n`);
        if (record.valid || result.failed !== undefined) break;
        if (attempt === MAX_ATTEMPTS) throw new Error(`${impl} ${workload}: gate failed ${MAX_ATTEMPTS} times`);
      }
    }
  }
}
