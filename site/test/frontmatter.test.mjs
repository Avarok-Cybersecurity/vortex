import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitFrontMatter } from '../lib/frontmatter.mjs';
import { docPage, makeRender } from '../lib/pages.mjs';
const site = () => ({ name: 'vortex' });

const article = `---
title: "Announcing heic-rs: a pure-Rust HEIC decoder"
description: A decoder for the format iPhones save photos in, 4.28x faster than the heic crate.
published: true
tags: [rust, wasm, heic]
canonical_url: https://heic-rs.avarok.net/docs/announcing-0-1-5/
# syndication tools read the keys above; the site uses title and description
---
# Announcing heic-rs

heic-rs decodes HEIC.
`;

test('front matter is split off and its values parsed', () => {
  const { data, body } = splitFrontMatter(article, 'docs/a.md');
  assert.equal(data.title, 'Announcing heic-rs: a pure-Rust HEIC decoder');
  assert.equal(data.description, 'A decoder for the format iPhones save photos in, 4.28x faster than the heic crate.');
  assert.equal(data.published, true);
  assert.deepEqual(data.tags, ['rust', 'wasm', 'heic']);
  assert.match(body, /^# Announcing heic-rs\n/);
});

test('a file without front matter is returned whole', () => {
  assert.deepEqual(splitFrontMatter('# T\n\ntext\n---\nmore', 'docs/b.md'), { data: {}, body: '# T\n\ntext\n---\nmore' });
});

test('an unknown key, a malformed line or an unclosed block is an error naming file and line', () => {
  assert.throws(() => splitFrontMatter('---\nlayout: post\n---\n# T\n', 'docs/c.md'), /docs\/c\.md front matter line 2: unknown key "layout"/);
  assert.throws(() => splitFrontMatter('---\njust text\n---\n# T\n', 'docs/c.md'), /docs\/c\.md front matter line 2: expected "key: value"/);
  assert.throws(() => splitFrontMatter('---\ntitle: T\n# T\n', 'docs/c.md'), /docs\/c\.md: front matter has no closing ---/);
  assert.throws(() => splitFrontMatter('---\npublished: maybe\n---\n', 'docs/c.md'), /line 2: published must be true or false/);
});

test('a docs page takes its title and description from front matter, and never renders it', () => {
  const render = makeRender({ resolve: (h) => h, imageSize: () => undefined });
  const p = docPage(site(), { source: 'docs/a.md', route: '/docs/a/', markdown: article, updated: '2026-11-29', render });
  assert.equal(p.title, 'Announcing heic-rs: a pure-Rust HEIC decoder · vortex');
  assert.equal(p.description, 'A decoder for the format iPhones save photos in, 4.28x faster than the heic crate.');
  assert.equal(p.heading, 'Announcing heic-rs');
  assert.doesNotMatch(p.html, /canonical_url|published|<hr>/);
});
