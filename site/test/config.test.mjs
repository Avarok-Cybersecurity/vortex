import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillTemplate, validateRefresh } from '../lib/config.mjs';
import { refresh } from './fixtures.mjs';

const without = (path) => {
  const r = refresh();
  const keys = path.split('.');
  const last = keys.pop();
  delete keys.reduce((o, k) => o[k], r)[last];
  return r;
};

test('a complete refresh.toml validates as it is', () => {
  assert.deepEqual(validateRefresh(refresh()), refresh());
});

test('each missing required key fails with a message naming it', () => {
  for (const path of ['contact', 'docsDirs', 'docsDescription', 'replaces', 'replaces.version', 'software.programmingLanguage',
    'theme.dark', 'theme.light.bg', 'nav', 'homeLinks']) {
    assert.throws(() => validateRefresh(without(path)), new RegExp(`\\n  ${path.replace(/\./g, '\\.')}: required`), path);
  }
});

test('manifest is the one optional key', () => {
  assert.doesNotThrow(() => validateRefresh(without('manifest')));
});

test('every failure is reported, each with its path', () => {
  const r = without('contact');
  r.theme.dark.link = 'blue';
  r.nav[1] = { label: 'GitHub' };
  assert.throws(() => validateRefresh(r), (e) => {
    assert.match(e.message, /contact: required/);
    assert.match(e.message, /theme\.dark\.link: must be a #rgb or #rrggbb colour/);
    assert.match(e.message, /nav\[1\]\.href: required/);
    return true;
  });
});

test('unknown keys are errors, as GeoHarness treats its own', () => {
  const r = refresh();
  r.colour = 'x';
  r.theme.light.brand = '#fff';
  assert.throws(() => validateRefresh(r), /colour: unknown key[\s\S]*theme\.light\.brand: unknown key/);
});

test('values are checked, not just present', () => {
  assert.throws(() => validateRefresh({ ...refresh(), contact: 'not-an-address' }), /contact: must be an email address/);
  assert.throws(() => validateRefresh({ ...refresh(), docsDirs: ['src'] }), /docsDirs: every entry must be docs/);
  assert.throws(() => validateRefresh({ ...refresh(), docsDirs: ['docs/../src'] }), /docsDirs: every entry must be docs/);
  assert.throws(() => validateRefresh({ ...refresh(), nav: [] }), /nav: must be a non-empty array/);
  assert.doesNotThrow(() => validateRefresh({ ...refresh(), homeLinks: [] }));
});

test('placeholders fill from the values this project has, and an absent one is an error', () => {
  assert.equal(fillTemplate('{repo}/x', { repo: 'https://r' }, 'nav[0].href'), 'https://r/x');
  assert.throws(() => fillTemplate('{apiDocs}', { repo: 'r', apiDocs: undefined }, 'nav[2].href'),
    /refresh\.toml nav\[2\]\.href: \{apiDocs\} has no value here \(known: \{repo\}\)/);
});
