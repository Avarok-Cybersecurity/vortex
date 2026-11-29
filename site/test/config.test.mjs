import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillTemplate, fillWith, validateRefresh } from '../lib/config.mjs';
import { refresh } from './fixtures.mjs';

/** refresh() with the key at `path` ("a.b", "stats[0].from.file") removed. */
const without = (path) => {
  const r = refresh();
  const keys = path.replace(/\[(\d+)\]/g, '.$1').split('.');
  const last = keys.pop();
  delete keys.reduce((o, k) => o[k], r)[last];
  return r;
};
const fails = (r, pattern) => assert.throws(() => validateRefresh(r), pattern);

test('a complete refresh.toml validates as it is', () => {
  assert.deepEqual(validateRefresh(refresh()), refresh());
});

test('each missing required key fails with a message naming it', () => {
  for (const path of ['contact', 'docsDirs', 'docsDescription', 'replaces', 'replaces.version', 'software.programmingLanguage',
    'accent', 'accent.light', 'accent.dark', 'hero', 'hero.headline', 'hero.lede', 'hero.actions', 'hero.migration',
    'stats', 'stats[0].label', 'stats[2].sub', 'stats[0].from.file', 'stats[0].from.ours', 'stats[1].from.better',
    'bench', 'bench.file', 'bench.key', 'bench.where', 'bench.metric', 'bench.title', 'bench.caption', 'bench.unit',
    'bench.rows', 'bench.rows[0].ours', 'homeCards', 'nav']) {
    const name = path.replace(/[.[\]]/g, (c) => `\\${c}`);
    fails(without(path), new RegExp(`\\n  ${name}: required`));
  }
});

test('manifest and installCommand are the optional keys', () => {
  assert.doesNotThrow(() => validateRefresh(without('manifest')));
  assert.doesNotThrow(() => validateRefresh({ ...refresh(), installCommand: 'make install' }));
});

test('a stat needs exactly one of value and from', () => {
  const both = refresh();
  both.stats[2].from = refresh().stats[0].from;
  fails(both, /stats\[2\]: needs exactly one of value and from/);
  fails(without('stats[2].value'), /stats\[2\]: needs exactly one of value and from/);
});

test('every failure is reported, each with its path', () => {
  const r = without('contact');
  r.accent.dark = 'teal';
  r.nav[1] = { label: 'GitHub' };
  fails(r, (e) => {
    assert.match(e.message, /contact: required/);
    assert.match(e.message, /accent\.dark: must be a #rgb or #rrggbb colour/);
    assert.match(e.message, /nav\[1\]\.href: required/);
    return true;
  });
});

test('unknown keys are errors, as GeoHarness treats its own', () => {
  const r = refresh();
  r.theme = {};
  r.hero.subtitle = 'x';
  r.stats[0].from.colour = 'x';
  fails(r, /theme: unknown key[\s\S]*hero\.subtitle: unknown key[\s\S]*stats\[0\]\.from\.colour: unknown key/);
});

test('values are checked, not just present', () => {
  const set = (mutate) => { const r = refresh(); mutate(r); return r; };
  fails({ ...refresh(), contact: 'not-an-address' }, /contact: must be an email address/);
  fails({ ...refresh(), docsDirs: ['docs/../src'] }, /docsDirs: every entry must be docs/);
  fails({ ...refresh(), nav: [] }, /nav: must be an array of at least 1 tables/);
  fails(set((r) => { r.stats.pop(); }), /stats: must be an array of 3 tables/);
  fails(set((r) => { r.hero.actions.push(r.hero.actions[0]); }), /hero\.actions: must be an array of 1 to 2 tables/);
  fails(set((r) => { r.hero.migration = ['+ added only']; }), /hero\.migration: must be an array of lines with at least one "- "/);
  fails(set((r) => { r.bench.file = '../secrets.jsonl'; }), /bench\.file: must be a relative path inside the repository/);
  fails(set((r) => { r.bench.file = '/etc/passwd'; }), /bench\.file: must be a relative path/);
  fails(set((r) => { r.bench.where = {}; }), /bench\.where: must be a non-empty table/);
  fails(set((r) => { r.bench.where = { threads: [4] }; }), /bench\.where: must be a non-empty table of string, number or boolean/);
  fails(set((r) => { r.stats[0].from.better = 'more'; }), /stats\[0\]\.from\.better: must be one of "higher", "lower"/);
  fails(set((r) => { r.bench.rows[0].ours = 'yes'; }), /bench\.rows\[0\]\.ours: must be true or false/);
  fails(set((r) => { r.bench.rows = [r.bench.rows[0]]; }), /bench\.rows: must be an array of 2 to 12 tables/);
});

test('placeholders fill from the values this project has, and an absent one is an error', () => {
  assert.equal(fillTemplate('{repo}/x', { repo: 'https://r' }, 'nav[0].href'), 'https://r/x');
  assert.throws(() => fillTemplate('{apiDocs}', { repo: 'r', apiDocs: undefined }, 'nav[2].href'),
    /refresh\.toml nav\[2\]\.href: \{apiDocs\} has no value here \(known: \{repo\}\)/);
  assert.equal(fillWith('a {stat1} b', { stat1: '5×' }, 'hero', (k, v) => `[${k}=${v}]`), 'a [stat1=5×] b');
});
