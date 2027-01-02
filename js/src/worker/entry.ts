// The file a worker thread starts from. It takes the startup message off the port (the pool
// posts it when it constructs the worker, so it is there before the thread runs) and runs
// the worker's code, dist/worker/body.js, as one script, from the source and the code cache
// the message carries: it is compiled once per process for every worker
// (pool/worker_code.ts, docs/design/11-start.md). A cache the engine rejects costs the
// attempt: the source it came with is compiled. A worker whose message is not there yet
// compiles the file.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { parentPort, receiveMessageOnPort } from 'node:worker_threads';

import type { StartupMessage } from '../protocol';
import type { Boot } from './boot';

const BODY = join(__dirname, 'body.js');

// Constant code: an `import()` that TypeScript's CommonJS output does not rewrite. It is
// made here, in a module loaded from a file, because a script has no `import()` of its own.
// eslint-disable-next-line no-new-func
const importESM = new Function('specifier', 'return import(specifier)') as (s: string) => Promise<unknown>;

const waiting = receiveMessageOnPort(parentPort!);
const startup = waiting === undefined ? undefined : waiting.message as StartupMessage;
const given = startup === undefined ? null : startup.code;
const source = given === null
  ? readFileSync(BODY, 'utf8')
  : Buffer.from(given.source.buffer, given.source.byteOffset, given.source.byteLength).toString('utf8');
const script = new Script(source, { filename: BODY, cachedData: given === null ? undefined : given.cache });

const boot: Boot = {
  startup,
  importESM,
  from: given === null || script.cachedDataRejected !== false ? 'source' : given.ran ? 'thread' : 'main',
  cache: () => script.createCachedData()
};

(script.runInThisContext() as (require: NodeRequire, dirname: string, boot: Boot) => void)(require, __dirname, boot);
