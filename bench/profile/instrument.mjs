// A copy of dist/ in a temporary folder with timing points added, so that a profile
// never touches the build it measures. Every anchor must be found, or the copy is refused.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
// One clock for every thread, and part of a thread from its start: reading `performance`
// in a worker would first load a dozen modules, inside the time being measured.
const NOW = 'Number(process.hrtime.bigint()) / 1e6';

function edit (file, edits) {
  let src = readFileSync(file, 'utf8');
  for (const [anchor, replacement] of edits) {
    if (!src.includes(anchor)) throw new Error(`profile: anchor not found in ${file}: ${anchor}`);
    src = src.replace(anchor, replacement);
  }
  writeFileSync(file, src);
}

/** Returns the path of the copy's main.js. The worker entry posts `{ __profile }` (absolute
 * ms at each start-up point) before its first task; the task loop counts its idle waits by
 * length and keeps them, with the spin rate in use and a probe to measure it afresh, in
 * `globalThis.__vortexIdle` for a task to return. */
export function instrumentedBuild () {
  const dir = mkdtempSync(join(tmpdir(), 'vortex-profile-'));
  cpSync(here('../../dist'), join(dir, 'dist'), { recursive: true });
  cpSync(here('../../package.json'), join(dir, 'package.json'));
  const mark = (name) => `__p.${name} = ${NOW};`;
  // The file a thread starts from: its first line, the built-ins it requires, the message
  // and the source in hand, the script compiled (from the code cache or not).
  const early = (name) => `globalThis.__vortexStart.${name} = ${NOW};`;
  edit(join(dir, 'dist', 'worker', 'entry.js'), [
    ['const node_fs_1', `globalThis.__vortexStart = {}; ${early('file')}\nconst node_fs_1`],
    ['const BODY', `${early('required')}\nconst BODY`],
    ['const script = new', `${early('source')}\nconst script = new`],
    ['const boot = {', `${early('compiled')} globalThis.__vortexStart.cached = script.cachedDataRejected === false;\nconst boot = {`]
  ]);
  edit(join(dir, 'dist', 'worker', 'body.js'), [
    ['const node_worker_threads_1', `const __p = globalThis.__vortexStart; ${mark('entry')}\nconst node_worker_threads_1`],
    ['const envDisablesAtomics', `${mark('loaded')}\nconst envDisablesAtomics`],
    ['(0, nice_1.applyNice)(msg.niceIncrement);', `${mark('startup')}\n(0, nice_1.applyNice)(msg.niceIncrement);`],
    ['node_worker_threads_1.parentPort.postMessage({ [protocol_1.READY]: true });',
      `${mark('handler')}\nnode_worker_threads_1.parentPort.postMessage({ [protocol_1.READY]: true });`],
    ['new runtime_1.WorkerRuntime(msg, blocking).pump();',
      `const __rt = new runtime_1.WorkerRuntime(msg, blocking); ${mark('runtime')}
        __p.files = Object.keys(require.cache).length; __p.builtins = process.moduleLoadList.length;
        node_worker_threads_1.parentPort.postMessage({ __profile: __p }); __rt.pump();`]
  ]);
  edit(join(dir, 'dist', 'worker', 'body.js'), [
    ['this.#v.vortex_idle_wait_assigned(this.#base, this.#record, this.#spinsPerUs());',
      `const __t = process.hrtime.bigint();
                    this.#v.vortex_idle_wait_assigned(this.#base, this.#record, this.#spinsPerUs());
                    const __us = Number(process.hrtime.bigint() - __t) / 1000;
                    const __i = (globalThis.__vortexIdle ??= {
                      rate: () => this.#spin === null ? 0 : this.#spin.perUs,
                      probe: (n) => { const t = process.hrtime.bigint(); this.#v.vortex_spin_probe(this.#base, this.#record, n); return Math.round(n / (Number(process.hrtime.bigint() - t) / 1000)); },
                      under: [5, 10, 20, 35, 50, 75, 100, 200, 1000, Infinity], counts: new Array(10).fill(0) });
                    __i.counts[__i.under.findIndex((limit) => __us < limit)]++;`]
  ]);
  return join(dir, 'dist', 'main.js');
}
