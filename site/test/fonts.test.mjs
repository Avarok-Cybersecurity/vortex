import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FONTS, FONT_VERSION, fontFaceCss, latinFace, licenceFile, preloadLinks } from '../lib/fonts.mjs';
import { faces } from './fixtures.mjs';

const site = join(import.meta.dirname, '..');
const installed = (pkg, file) => readFileSync(join(site, 'node_modules', pkg, file), 'utf8');

test('each installed package yields its latin variable woff2 (the devDependencies are what ships)', () => {
  for (const f of FONTS) {
    const face = latinFace(f.pkg, installed(f.pkg, 'wght.css'));
    assert.match(face.file, /^[a-z-]+-latin-wght-normal\.woff2$/, f.pkg);
    assert.match(face.weight, /^\d+ \d+$/, f.pkg);
    assert.match(face.unicodeRange, /^U\+0000-00FF,/, f.pkg);
  }
});

test('the fallback metrics were measured from the installed font version', () => {
  const pinned = JSON.parse(readFileSync(join(site, 'package.json'), 'utf8')).devDependencies;
  for (const f of FONTS) {
    assert.equal(pinned[f.pkg], FONT_VERSION, `${f.pkg} in package.json`);
    assert.equal(JSON.parse(installed(f.pkg, 'package.json')).version, FONT_VERSION, `${f.pkg} installed`);
  }
});

test('CSS without a latin face is an error naming the package', () => {
  assert.throws(() => latinFace('@x/font', '/* x-cyrillic-wght-normal */\n@font-face { src: url(./files/a.woff2); }'),
    /@x\/font: no latin-wght-normal @font-face/);
});

test('web faces swap and load only from the site', () => {
  const rules = fontFaceCss(faces);
  assert.equal(rules.match(/font-display:swap/g).length, 3);
  assert.match(rules, /font-family:"Space Grotesk";[^}]*src:url\(\/fonts\/space-grotesk-latin-wght-normal\.woff2\)/);
  assert.doesNotMatch(rules, /googleapis|gstatic|https?:/);
});

test('each family has metric-matched local fallbacks, and its stack puts them right after it', () => {
  const rules = fontFaceCss(faces);
  assert.match(rules, /font-family:"Inter fallback";font-style:normal;font-weight:400;src:local\("Arial"\),[^}]*local\("Liberation Sans"\)[^}]*;size-adjust:106\.63%;ascent-override:90\.87%;descent-override:22\.6%;line-gap-override:0%;\}/);
  assert.match(rules, /font-family:"JetBrains Mono fallback";[^}]*local\("Liberation Mono"\)/);
  assert.equal(rules.match(/fallback";/g).length, 4);
  assert.doesNotMatch(rules.split(':root')[0].split('\n').filter((r) => r.includes('fallback')).join(''), /url\(/);
  assert.match(rules, /:root\{--font-body:"Inter","Inter fallback",system-ui,[^;]*;--font-head:"Space Grotesk","Space Grotesk fallback",[^;]*;--font-code:"JetBrains Mono","JetBrains Mono fallback",[^;]*monospace;\}/);
});

test('the layout names no font family itself: it uses the --font-* stacks', () => {
  const css = readFileSync(join(site, 'theme.css'), 'utf8');
  const families = [...css.matchAll(/font(?:-family)?:\s*([^;}]*)/g)].map((m) => m[1]);
  for (const f of FONTS) assert.ok(!families.some((v) => v.includes(f.family)), `theme.css names ${f.family}`);
  assert.ok(families.some((v) => v.includes('var(--font-code)')));
});

test('Inter and Space Grotesk are always preloaded; JetBrains Mono only on pages with code', () => {
  const plain = preloadLinks(faces, '<p>prose</p>');
  assert.equal(plain.split('\n').length, 2);
  assert.doesNotMatch(plain, /jetbrains/);
  assert.match(plain, /as="font" type="font\/woff2" crossorigin/);
  assert.match(preloadLinks(faces, '<p>run <code>npm i</code></p>'), /jetbrains-mono-latin-wght-normal\.woff2/);
  assert.doesNotMatch(preloadLinks(faces, '<p>encode the codec</p>'), /jetbrains/);
});

test('the licence ships beside each font', () => {
  assert.equal(licenceFile('@fontsource-variable/inter'), 'inter-OFL.txt');
});
