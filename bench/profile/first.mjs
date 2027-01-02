// The first pool of a process, from loading the library to its first result:
// node bench/profile/first.mjs <threads> <processes> [core]
// Each sample is a fresh process (bench/profile/first-child.mjs), the libraries in turn.
// Prints, per library, the 10th, 50th and 90th percentile of every duration, in ms.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { instrumentedBuild } from './instrument.mjs';

const [threads, processesArg, core = 'js'] = process.argv.slice(2);
if (!threads || !processesArg) throw new Error('usage: first.mjs <threads> <processes> [core]');
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const child = here('./first-child.mjs');
const subjects = [
  { what: `first pool: vortex (${core} core), phases`, args: [instrumentedBuild(), threads, core, '1'] },
  { what: `first pool: vortex (${core} core)`, args: [here('../../dist/main.js'), threads, core, '0'] },
  { what: 'first pool: piscina 5.4.0', args: [here('../../node_modules/piscina-5.4.0/dist/main.js'), threads, '-', '0'] }
];
const samples = subjects.map(() => []);
for (let i = 0; i < Number(processesArg); i++) {
  subjects.forEach((subject, s) => {
    samples[s].push(JSON.parse(execFileSync(process.execPath, [child, ...subject.args], { encoding: 'utf8' })));
  });
}
const at = (sorted, p) => Number(sorted[Math.round(p * (sorted.length - 1))].toFixed(2));
subjects.forEach((subject, s) => {
  const row = { what: subject.what, threads: Number(threads) };
  for (const key of Object.keys(samples[s][0])) {
    const sorted = samples[s].map((sample) => sample[key]).sort((a, b) => a - b);
    row[key] = [at(sorted, 0.1), at(sorted, 0.5), at(sorted, 0.9)];
  }
  process.stdout.write(JSON.stringify(row) + '\n');
});
