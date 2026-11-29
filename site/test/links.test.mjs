import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeResolver, repoWebUrl, routeForSource } from '../lib/links.mjs';

const repoUrl = 'https://github.com/Avarok-Cybersecurity/vortex';
const routes = new Map(['README.md', 'docs/COMPAT.md', 'docs/DESIGN.md', 'docs/design/09-bench.md'].map((s) => [s, routeForSource(s)]));
const resolve = makeResolver({ routes, repoUrl, assetDir: 'assets' });

test('README is the home page and docs keep their path, in lower case', () => {
  assert.equal(routeForSource('README.md'), '/');
  assert.equal(routeForSource('docs/COMPAT.md'), '/docs/compat/');
  assert.equal(routeForSource('docs/design/09-bench.md'), '/docs/design/09-bench/');
});

test('a file that is neither README.md nor under docs/ has no route', () => {
  assert.throws(() => routeForSource('CONTRIBUTING.md'), /no route rule/);
  assert.throws(() => routeForSource('docs/notes.txt'), /no route rule/);
});

test('links between pages become routes, keeping the fragment', () => {
  assert.equal(resolve('docs/COMPAT.md', 'README.md'), '/docs/compat/');
  assert.equal(resolve('docs/design/09-bench.md#method', 'README.md'), '/docs/design/09-bench/#method');
  assert.equal(resolve('../COMPAT.md', 'docs/design/09-bench.md'), '/docs/compat/');
  assert.equal(resolve('design/09-bench.md', 'docs/DESIGN.md'), '/docs/design/09-bench/');
});

test('assets are served by the site; other repository files link to GitHub', () => {
  assert.equal(resolve('assets/bench-latency.svg', 'README.md'), '/assets/bench-latency.svg');
  assert.equal(resolve('LICENSE-MIT', 'README.md'), `${repoUrl}/blob/HEAD/LICENSE-MIT`);
  assert.equal(resolve('../../bench/results/cores-t4.jsonl', 'docs/design/09-bench.md'), `${repoUrl}/blob/HEAD/bench/results/cores-t4.jsonl`);
});

test('absolute URLs, fragments and mail links are kept', () => {
  for (const href of ['https://github.com/piscinajs/piscina', '#quick-start', 'mailto:a@b.c', '/llms.txt']) {
    assert.equal(resolve(href, 'README.md'), href);
  }
});

test('a link out of the repository is an error, not a guess', () => {
  assert.throws(() => resolve('../../outside.md', 'docs/COMPAT.md'), /leaves the repository/);
});

test('the GitHub URL comes from the manifest repository', () => {
  assert.equal(repoWebUrl({ type: 'git', url: 'git+https://github.com/Avarok-Cybersecurity/vortex.git' }), repoUrl);
  assert.throws(() => repoWebUrl({ url: 'git@github.com:o/r.git' }), /not a GitHub https URL/);
});
