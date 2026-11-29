import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FONTS, fontFaceCss, latinFace, licenceFile, preloadLinks } from '../lib/fonts.mjs';
import { faces } from './fixtures.mjs';

const css = (pkg) => readFileSync(join(import.meta.dirname, '..', 'node_modules', pkg, 'wght.css'), 'utf8');

test('each installed package yields its latin variable woff2 (the devDependencies are what ships)', () => {
  for (const f of FONTS) {
    const face = latinFace(f.pkg, css(f.pkg));
    assert.match(face.file, /^[a-z-]+-latin-wght-normal\.woff2$/, f.pkg);
    assert.match(face.weight, /^\d+ \d+$/, f.pkg);
    assert.match(face.unicodeRange, /^U\+0000-00FF,/, f.pkg);
  }
});

test('CSS without a latin face is an error naming the package', () => {
  assert.throws(() => latinFace('@x/font', '/* x-cyrillic-wght-normal */\n@font-face { src: url(./files/a.woff2); }'),
    /@x\/font: no latin-wght-normal @font-face/);
});

test('faces swap, load only from the site, and only the two first-paint faces are preloaded', () => {
  const rules = fontFaceCss(faces);
  assert.equal(rules.match(/font-display:swap/g).length, 3);
  assert.match(rules, /font-family:"Space Grotesk";[^}]*src:url\(\/fonts\/space-grotesk-latin-wght-normal\.woff2\)/);
  assert.doesNotMatch(rules, /googleapis|gstatic/);
  const links = preloadLinks(faces);
  assert.equal(links.split('\n').length, 2);
  assert.doesNotMatch(links, /jetbrains/);
  assert.match(links, /as="font" type="font\/woff2" crossorigin/);
});

test('the licence ships beside each font', () => {
  assert.equal(licenceFile('@fontsource-variable/inter'), 'inter-OFL.txt');
});
