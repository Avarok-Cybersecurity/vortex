'use strict';
// Aggregates self time of a .cpuprofile by function and by coarse category.
// Usage: node analyze.cjs <file.cpuprofile> <top-n>
const fs = require('node:fs');

const [file, topArg] = process.argv.slice(2);
if (!file || !topArg) throw new Error('usage: analyze.cjs <file.cpuprofile> <top-n>');
const top = Number(topArg);
const prof = JSON.parse(fs.readFileSync(file, 'utf8'));

const byId = new Map(prof.nodes.map((n) => [n.id, n]));
const selfUs = new Map();
for (let i = 0; i < prof.samples.length; i++) {
  const dt = prof.timeDeltas[i] ?? 0;
  selfUs.set(prof.samples[i], (selfUs.get(prof.samples[i]) ?? 0) + dt);
}

function category (cf) {
  const url = cf.url || '';
  const fn = cf.functionName || '';
  if (fn === '(idle)') return 'idle';
  if (fn === '(garbage collector)') return 'gc';
  if (fn === '(program)') return 'program (native, unattributed)';
  if (/piscina/.test(url)) return 'piscina js';
  if (/empty-task/.test(url)) return 'user task';
  if (/node:internal\/(worker|per_context\/messageport|event_target)/.test(url)) return 'node messaging';
  if (/async_hooks/.test(url)) return 'async_hooks';
  if (/node:internal\/process\/task_queues|node:internal\/timers/.test(url)) return 'microtask/timers';
  if (/node:events/.test(url)) return 'events';
  if (url.startsWith('node:')) return 'node other';
  if (!url) return `native: ${fn || '(anonymous)'}`;
  return 'other js';
}

const fnAgg = new Map();
const catAgg = new Map();
let total = 0;
for (const [id, us] of selfUs) {
  const cf = byId.get(id).callFrame;
  const where = `${(cf.url || '').replace(/^.*\//, '')}:${cf.lineNumber + 1}`;
  const key = `${cf.functionName || '(anonymous)'} ${where}`;
  fnAgg.set(key, (fnAgg.get(key) ?? 0) + us);
  const c = category(cf);
  catAgg.set(c, (catAgg.get(c) ?? 0) + us);
  total += us;
}

const pct = (us) => ((100 * us) / total).toFixed(1).padStart(5);
const out = [`total sampled ${(total / 1e3).toFixed(0)} ms`, '-- categories --'];
for (const [k, v] of [...catAgg].sort((a, b) => b[1] - a[1])) out.push(`${pct(v)}%  ${k}`);
out.push(`-- top ${top} functions (self) --`);
const ranked = [...fnAgg].sort((a, b) => b[1] - a[1]).slice(0, top);
for (const [k, v] of ranked) out.push(`${pct(v)}%  ${k}`);
process.stdout.write(`${out.join('\n')}\n`);
