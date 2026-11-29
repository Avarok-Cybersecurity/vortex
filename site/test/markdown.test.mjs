import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clip, makeSlugger, renderMarkdown, splitReadme } from '../lib/markdown.mjs';

const resolve = (href) => (href === 'docs/COMPAT.md' ? '/docs/compat/' : href.startsWith('assets/') ? `/${href}` : href);
const imageSize = (src) => (src === '/assets/chart.svg' ? { width: 960, height: 356 } : undefined);
const render = (md) => renderMarkdown(md, { from: 'README.md', resolve, imageSize });

test('headings get GitHub anchors, repeats numbered', () => {
  const slug = makeSlugger();
  assert.equal(slug('What this does not prove'), 'what-this-does-not-prove');
  assert.equal(slug('2.1 Shape'), '21-shape');
  assert.equal(slug('Which Node.js versions?'), 'which-nodejs-versions');
  assert.equal(slug('Results'), 'results');
  assert.equal(slug('Results'), 'results-1');
  const { html } = render('# vortex\n\n## Quick start\n');
  assert.match(html, /<h2 id="quick-start">Quick start<\/h2>/);
});

test('markdown links and inline HTML sources go through the resolver', () => {
  const { html } = render('See [the list](docs/COMPAT.md).\n\n<picture>\n  <img src="assets/chart.svg" alt="chart" width="100%">\n</picture>\n');
  assert.match(html, /<a href="\/docs\/compat\/">the list<\/a>/);
  assert.match(html, /<img width="960" height="356" src="\/assets\/chart.svg" alt="chart">/);
});

test('a bold question opening a paragraph becomes a heading below its section', () => {
  const { html, headings } = render('## Questions people ask\n\n**Is it fast?** On these cells, yes.\n\n**What it is.** A pool.\n');
  assert.match(html, /<h3 id="is-it-fast">Is it fast\?<\/h3>\n<p>On these cells, yes.<\/p>/);
  assert.match(html, /<p><strong>What it is.<\/strong> A pool.<\/p>/);
  assert.deepEqual(headings.map((h) => h.depth), [2, 3]);
});

test('tables and code blocks can be scrolled with the keyboard', () => {
  const { html } = render('| a | b |\n|---|---|\n| 1 | 2 |\n\n```sh\nnpm ci\n```\n');
  assert.match(html, /<div class="table" role="region" aria-label="Table 1" tabindex="0"><table>/);
  assert.match(html, /<\/table><\/div>/);
  assert.match(html, /<pre tabindex="0"><code class="language-sh">/);
});

test('title and lede are plain text', () => {
  const { title, lede } = render('# 1. The `run` method\n\nvortex matches **piscina** (`5.3.2`).\n\n## 1.1 Next\n');
  assert.equal(title, '1. The run method');
  assert.equal(lede, 'vortex matches piscina (5.3.2).');
});

test('with no prose before the first section, the lede is the first paragraph', () => {
  assert.equal(render('# Title\n\n## 1.1 Part\n\nFirst words.\n').lede, 'First words.');
});

test('clip keeps whole words', () => {
  assert.equal(clip('one two three', 20), 'one two three');
  assert.equal(clip('one two three four', 12), 'one two…');
});

test('the README header block gives name, tagline and intro; the body follows ---', () => {
  const md = '<div align="center">\n\n<img src="x.svg">\n\n# vortex\n\n**A pool: fast\nand small.**\n\nSame API.\nMIT.\n\n[![b](x)](y)\n\n</div>\n\n---\n\n**What it is.** Text.\n';
  const r = splitReadme(md);
  assert.deepEqual([r.name, r.tagline, r.intro], ['vortex', 'A pool: fast and small.', 'Same API. MIT.']);
  assert.doesNotMatch(r.body, /^---/m);
  assert.match(r.body, /What it is/);
});

test('a README without the header block is an error', () => {
  assert.throws(() => splitReadme('# vortex\n\ntext\n'), /no --- line/);
});

test('a paragraph that opens with a bold link renders (plain text of a link needs a parser)', () => {
  const { html } = render('## Links\n\n**[heic-rs.avarok.net](https://heic-rs.avarok.net/) runs it live.** On your device.\n\n**[Is it fast?](docs/COMPAT.md)** Yes.\n');
  assert.match(html, /<p><strong><a href="https:\/\/heic-rs.avarok.net\/">heic-rs.avarok.net<\/a> runs it live.<\/strong> On your device.<\/p>/);
  assert.match(html, /<h3 id="is-it-fast">.*<a href="\/docs\/compat\/">Is it fast\?<\/a><\/h3>\n<p>Yes.<\/p>/);
});

test('each table region is named by its own heading, never one shared label', () => {
  const { html } = render('## Results\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n## Hardware\n\nThe machine.\n\n| c |\n|---|\n| 3 |\n');
  const labels = [...html.matchAll(/<div class="table" role="region" ([^>]*)>/g)].map((m) => m[1]);
  assert.equal(labels.length, 2);
  assert.ok(labels.every((l) => !/aria-label="Table"/.test(l)), labels.join(' | '));
  assert.match(labels[0], /aria-labelledby="results"/);
  assert.match(labels[1], /aria-labelledby="hardware"/);
});

test('a table before any heading gets a numbered label of its own', () => {
  const { html } = render('| a |\n|---|\n| 1 |\n\n| b |\n|---|\n| 2 |\n');
  const labels = [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(labels, ['Table 1', 'Table 2']);
});

test('a second table under the same heading gets a distinct label', () => {
  const { html } = render('## Results\n\n| a |\n|---|\n| 1 |\n\n| b |\n|---|\n| 2 |\n');
  assert.match(html, /role="region" aria-labelledby="results" tabindex="0"><table>/);
  assert.match(html, /role="region" aria-label="Results, table 2" tabindex="0"><table>/);
});
