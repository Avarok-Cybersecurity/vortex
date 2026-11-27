'use strict';
// Drives a piscina build with empty tasks so --cpu-prof captures per-task overhead.
// Usage: node --cpu-prof --cpu-prof-dir=<out> run.cjs <piscina-dir> <tasks> <threads> <inflight>
const path = require('node:path');
const [piscinaDir, tasksArg, threadsArg, inflightArg] = process.argv.slice(2);
if (!piscinaDir || !tasksArg || !threadsArg || !inflightArg) {
  throw new Error('usage: run.cjs <piscina-dir> <tasks> <threads> <inflight>');
}
const Piscina = require(path.resolve(piscinaDir));
const tasks = Number(tasksArg);
const threads = Number(threadsArg);
const inflight = Number(inflightArg);
const pool = new Piscina({
  filename: path.join(__dirname, 'empty-task.cjs'),
  minThreads: threads,
  maxThreads: threads,
});

async function main () {
  let submitted = 0;
  async function lane () {
    while (submitted < tasks) {
      submitted++;
      await pool.run(0);
    }
  }
  await Promise.all(Array.from({ length: inflight }, lane));
  await pool.destroy();
  process.stdout.write(`done ${tasks} tasks, completed=${pool.completed}\n`);
}
main().catch((err) => { process.exitCode = 1; console.error(err); });
