import { test } from 'node:test';
import assert from 'node:assert/strict';
import { breadcrumb, docsLayout, groupLabel, metaChips, sidebar, twinUrl } from '../lib/docs.mjs';

const docs = [
  { route: '/docs/design/', heading: 'Design', dir: 'docs' },
  { route: '/docs/design/08-node-shim/', heading: 'The Node.js shim', dir: 'docs/design' },
];
const site = { pkg: { name: '@avarok/vortex', version: '0.1.1' }, docsDirs: ['docs', 'docs/design'] };

test('groups are named after their directory', () => {
  assert.equal(groupLabel('docs'), 'Docs');
  assert.equal(groupLabel('docs/design'), 'Design');
  assert.equal(groupLabel('docs/how_to'), 'How to');
});

test('the sidebar lists the overview and every doc by group, marking the current page', () => {
  const html = sidebar(site.docsDirs, docs, '/docs/design/08-node-shim/');
  assert.match(html, /<p class="grp">Docs<\/p>\n<ul><li><a href="\/docs\/">Overview<\/a><\/li><li><a href="\/docs\/design\/">Design<\/a><\/li><\/ul>/);
  assert.match(html, /<a href="\/docs\/design\/08-node-shim\/" aria-current="page">The Node\.js shim<\/a>/);
  assert.equal(html.match(/aria-current/g).length, 1);
});

test('the breadcrumb links a group to its page when there is one', () => {
  assert.equal(breadcrumb(docs[1], docs), '<nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="/docs/">Docs</a></li><li><a href="/docs/design/">Design</a></li></ol></nav>');
  assert.equal(breadcrumb(docs[0], docs), '<nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="/docs/">Docs</a></li></ol></nav>');
});

test('meta chips: package@version, date, reading time, and the markdown twin', () => {
  const html = metaChips(site, { route: '/docs/x/', updated: '2026-11-28', minutes: 7 });
  assert.match(html, /<span class="chip">@avarok\/vortex@0\.1\.1<\/span>/);
  assert.match(html, /Updated <time datetime="2026-11-28">2026-11-28<\/time>/);
  assert.match(html, /7 min read/);
  assert.match(html, /<a href="\/docs\/x\/index\.md">View as markdown<\/a>/);
  assert.equal(twinUrl('/'), '/index.md');
});

test('the layout wraps the article, puts the breadcrumb before the title and the meta after it', () => {
  const doc = { ...docs[1], html: '<h1 id="t">T</h1>\n<p>x</p>\n', updated: '2026-11-28', minutes: 1,
    toc: [{ text: 'A', id: 'a' }, { text: 'B', id: 'b' }] };
  const out = docsLayout(site, docs, doc);
  assert.equal(out.layout, 'docs');
  assert.match(out.body, /^<article class="glass art">\n<nav class="crumbs"[^]*<\/nav>\n<h1 id="t">T<\/h1>\n\n<p class="meta">/);
  assert.match(out.after, /On this page/);
  assert.equal(docsLayout(site, docs, { ...doc, toc: [] }).layout, 'docs no-toc');
});
