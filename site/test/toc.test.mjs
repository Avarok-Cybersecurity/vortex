import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readingMinutes, tocFrom, tocHtml } from '../lib/toc.mjs';

const headings = [
  { depth: 1, text: 'Title', id: 'title' },
  { depth: 2, text: '8.1 Options', id: '81-options' },
  { depth: 3, text: 'Detail', id: 'detail' },
  { depth: 2, text: 'A <b> & c', id: 'a-b--c' },
];

test('the TOC lists the second-level headings in order, and only those', () => {
  assert.deepEqual(tocFrom(headings), [{ text: '8.1 Options', id: '81-options' }, { text: 'A <b> & c', id: 'a-b--c' }]);
});

test('the TOC links each heading by its id, escaped', () => {
  const html = tocHtml(tocFrom(headings));
  assert.match(html, /<aside class="toc" aria-labelledby="toc-h">/);
  assert.match(html, /<a href="#81-options">8\.1 Options<\/a>/);
  assert.match(html, /<a href="#a-b--c">A &lt;b&gt; &amp; c<\/a>/);
});

test('a page with fewer than two sections gets no TOC', () => {
  assert.equal(tocHtml(tocFrom(headings.slice(0, 3))), '');
  assert.equal(tocHtml([]), '');
});

test('reading time counts prose words at 220 a minute, code excluded, at least one', () => {
  assert.equal(readingMinutes('word '.repeat(660)), 3);
  assert.equal(readingMinutes(`hi\n\`\`\`\n${'code '.repeat(5000)}\n\`\`\``), 1);
});
