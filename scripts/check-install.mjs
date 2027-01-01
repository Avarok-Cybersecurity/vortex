// What a user sees when installing this package: node scripts/check-install.mjs <tarball> <other version>
// Installs the packed tarball with npm, pnpm and Yarn into empty projects and requires that
//   alone:  nothing else is installed, there is no warning, and the missing optional package is explained;
//   tested: with the optional package at the version we test, the part that needs it works;
//   other:  a project that already has <other version> of it is not refused.
// The optional package is the one package.json names in peerDependenciesMeta; the code each project
// runs is scripts/install-probe.cjs.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [tarballArg, otherVersion] = process.argv.slice(2);
if (!tarballArg || !otherVersion) throw new Error('usage: check-install.mjs <tarball> <other version>');
const tarball = resolve(tarballArg);
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const [optional] = Object.keys(manifest.peerDependenciesMeta);
const testedVersion = manifest.devDependencies[optional];
const probe = fileURLToPath(new URL('./install-probe.cjs', import.meta.url));
const ours = `${manifest.name}@file:${tarball}`;

const npm = (version) => ({
  name: `npm ${version}`, cli: `npm@${version}`, add: ['install', '--save-exact'], run: ['node'],
  lock: 'package-lock.json',
  locked: (text) => Object.keys(JSON.parse(text).packages).filter(Boolean).map((path) => path.split('node_modules/').pop())
});
const yarn4 = (linker) => ({
  name: `Yarn 4.19.0 (${linker})`, cli: '@yarnpkg/cli-dist@4.19.0', bin: 'yarn', add: ['add', '--exact'], run: ['yarn', 'node'],
  lock: 'yarn.lock', files: { '.yarnrc.yml': `nodeLinker: ${linker}\nenableGlobalCache: false\nenableTelemetry: false\n`, 'yarn.lock': '' },
  locked: (text) => [...text.matchAll(/^"(@?[^@"]+)@(?!workspace:)[^"]*":$/gm)].map((m) => m[1])
});
const MANAGERS = [
  npm('10.9.11'),
  npm('11.21.3'),
  {
    name: 'pnpm 12.31.0', cli: 'pnpm@12.31.0', add: ['add', '--save-exact'], run: ['node'], lock: 'pnpm-lock.yaml',
    locked: (text) => [...(text.split(/^packages:$/m)[1] ?? '').split(/^snapshots:$/m)[0].matchAll(/^ {2}'?(@?[^@'\s]+)@.*:$/gm)].map((m) => m[1])
  },
  {
    name: 'Yarn 1.22.22', cli: 'yarn@1.22.22', add: ['add', '--exact'], run: ['node'], lock: 'yarn.lock',
    locked: (text) => [...text.matchAll(/^"?(@?[^@"\s]+)@.*:$/gm)].map((m) => m[1])
  },
  yarn4('pnp'),
  yarn4('node-modules')
];

const work = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), 'check-install-'));
const env = { ...process.env, npm_config_update_notifier: 'false', YARN_ENABLE_IMMUTABLE_INSTALLS: 'false', YARN_CACHE_FOLDER: join(work, 'yarn-cache'), NO_COLOR: '1' };
const failures = [];

function execute (cwd, command, args) {
  const r = spawnSync(command, args, { cwd, env, encoding: 'utf8', timeout: 300000 });
  return { ok: r.status === 0, text: `${r.stdout}${r.stderr}`.trim() };
}

function managerCommand (manager) {
  const home = join(work, 'managers', manager.cli.replace(/[@/]/g, '_'));
  if (!existsSync(home)) {
    mkdirSync(home, { recursive: true });
    const got = execute(home, 'npm', ['install', '--prefix', home, '--no-audit', '--no-fund', manager.cli]);
    if (!got.ok) throw new Error(`cannot fetch ${manager.cli}:\n${got.text}`);
  }
  return join(home, 'node_modules/.bin', manager.bin ?? manager.cli.split('@')[0]);
}

function project (manager, kind) {
  const dir = join(work, `${manager.name}-${kind}`.replace(/[^a-zA-Z0-9.]+/g, '-'));
  mkdirSync(dir);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'install-check', version: '1.0.0', private: true, license: 'MIT' }));
  for (const [name, text] of Object.entries(manager.files ?? {})) writeFileSync(join(dir, name), text);
  copyFileSync(probe, join(dir, 'install-probe.cjs'));
  return dir;
}

// Alone, every warning counts. Beside the optional package, whose own packages may be deprecated,
// only what is said about us or about peers counts.
const PEER = /\bpeer\b|ERESOLVE|YN0002|YN0060|YN0086/i;
const warnings = (text, strict) => text.split('\n').filter((line) =>
  PEER.test(line) || (/\bwarn(ing)?\b/i.test(line) && (strict || line.includes(manifest.name))));

function check (manager, kind, specs) {
  const command = managerCommand(manager);
  const dir = project(manager, kind);
  const problems = [];
  let output = '';
  for (const spec of specs) {
    const added = execute(dir, command, [...manager.add, spec]);
    output += `$ ${manager.name}: ${manager.add.join(' ')} ${spec.replace(tarball, '<tarball>')}\n${added.text}\n`;
    if (!added.ok) problems.push(`${spec} was refused`);
  }
  const strict = kind === 'alone';
  const noisy = warnings(output, strict);
  if (noisy.length > 0) problems.push(`warnings:\n${noisy.join('\n')}`);
  const installed = [...new Set(manager.locked(readFileSync(join(dir, manager.lock), 'utf8')))];
  if (!installed.includes(manifest.name)) problems.push(`${manifest.name} is not in ${manager.lock}: the count below means nothing`);
  const others = installed.filter((name) => name !== manifest.name);
  if (strict && others.length > 0) problems.push(`also installed: ${others.join(', ')}`);
  const [first, ...rest] = manager.run;
  const ran = execute(dir, first === 'yarn' ? command : first, [...rest, 'install-probe.cjs', kind, manifest.name]);
  output += `$ install-probe.cjs ${kind}\n${ran.text}\n`;
  if (!ran.ok) problems.push('the probe failed');
  const verdict = problems.length === 0 ? 'ok' : 'FAILED';
  console.log(`${verdict} | ${manager.name} | ${kind} | ${others.length} other package(s) | ${ran.text.split('\n').pop()}`);
  if (strict || problems.length > 0) console.log(output.replace(/^/gm, '    '));
  for (const p of problems) failures.push(`${manager.name}, ${kind}: ${p}`);
}

try {
  for (const manager of MANAGERS) {
    check(manager, 'alone', [ours]);
    check(manager, 'tested', [ours, `${optional}@${testedVersion}`]);
    check(manager, 'other', [`${optional}@${otherVersion}`, ours]);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
for (const f of failures) console.error(`::error::${f.replace(/\n/g, '%0A')}`);
process.exit(failures.length === 0 ? 0 : 1);
