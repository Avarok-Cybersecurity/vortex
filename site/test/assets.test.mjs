import { test } from 'node:test';
import assert from 'node:assert/strict';
import { servedAssets } from '../lib/assets.mjs';

test('only web media from assets/ is served; sources such as og-image.html stay in the repository', () => {
  const files = ['mark.svg', 'mark-ondark.svg', 'og-image.png', 'og-image.html', 'card/source.html', 'shots/a.webp', 'notes.md', '.DS_Store', 'logo.afdesign'];
  assert.deepEqual(servedAssets(files), ['mark.svg', 'mark-ondark.svg', 'og-image.png', 'shots/a.webp']);
});

test('extensions match regardless of case', () => {
  assert.deepEqual(servedAssets(['A.PNG', 'b.Html']), ['A.PNG']);
});
