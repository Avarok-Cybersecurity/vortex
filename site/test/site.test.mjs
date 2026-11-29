import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readManifest } from '../lib/manifest.mjs';
import { authorX, installCommand, makeSite } from '../lib/site.mjs';
import { renderPage } from '../lib/page.mjs';
import { benchData, faces, geoharness as config, packageJson, refresh } from './fixtures.mjs';
import { NO_ADDON } from '../lib/addon.mjs';

const layout = '/* not shipped */\nbody { color: var(--fg); }\n';
const pkg = readManifest('package.json', packageJson);
const make = (over = {}) => makeSite({ config, refresh: refresh(), pkg, layout, faces, data: benchData, addon: NO_ADDON, ...over });
const site = make();
const html = renderPage(site, { route: '/x/', layout: 'plain', title: 't', description: 'd', body: '<p>b</p>' });

test('nav and the docs-index description come from refresh.toml, placeholders filled', () => {
  assert.deepEqual(site.nav.map((n) => n.href), ['/docs/', 'https://github.com/Avarok-Cybersecurity/vortex', 'https://www.npmjs.com/package/@avarok/vortex']);
  assert.equal(site.docsDescription, 'The vortex documentation: compatibility with piscina 5.3.2.');
  assert.match(html, /<li><a href="https:\/\/www\.npmjs\.com\/package\/@avarok\/vortex">npm<\/a><\/li>/);
});

test('theme-color is each scheme\'s bg, the palette and faces lead the stylesheet, theme.css\'s comment is dropped', () => {
  assert.match(html, /<meta name="theme-color" content="#f5f3fc" media="\(prefers-color-scheme: light\)">/);
  assert.match(html, /<meta name="theme-color" content="#0c0a18" media="\(prefers-color-scheme: dark\)">/);
  assert.match(site.style, /^\/\* vortex\.avarok\.net theme[\s\S]*:root\{--bg:#f5f3fc;[\s\S]*@font-face\{font-family:"Inter"[\s\S]*body \{ color: var\(--fg\); \}/);
  assert.doesNotMatch(site.style, /not shipped/);
});

test('the head runs the theme script before the stylesheet and preloads two fonts', () => {
  assert.match(html, /<link rel="preload" href="\/fonts\/inter-latin-wght-normal\.woff2" as="font" type="font\/woff2" crossorigin>/);
  assert.ok(html.indexOf('<script>') < html.indexOf('<style>'));
  assert.doesNotMatch(html, /fonts\.googleapis|style="/);
});

test('the theme control is three labelled buttons with aria-pressed, inline and in the phone menu', () => {
  for (const label of ['Light theme', 'Match system theme', 'Dark theme']) {
    assert.equal(html.match(new RegExp(`<button class="segbtn" type="button" data-set-theme="[a-z]+" aria-pressed="(true|false)" aria-label="${label}">`, 'g')).length, 2, label);
  }
  assert.match(html, /<details class="menu"><summary aria-label="Menu">/);
});

test('the footer carries contact, the registry link and the author\'s X profile as rel="me"', () => {
  assert.match(html, /<a href="mailto:contact@avarok\.net">Contact<\/a>/);
  assert.match(html, /<a href="https:\/\/www\.npmjs\.com\/package\/@avarok\/vortex">npm<\/a>/);
  assert.match(html, /<a href="https:\/\/x\.com\/tbraun96" rel="me noopener">X<\/a>/);
  assert.doesNotMatch(html, /docs\.rs/);
});

test('the X profile comes from geoharness.toml [identity] sameAs; a site without one does not build', () => {
  assert.equal(authorX(config.identity), 'https://x.com/tbraun96');
  const identity = { ...config.identity, sameAs: ['https://github.com/tbraun96'] };
  assert.throws(() => make({ config: { ...config, identity } }), /\[identity\] sameAs: must list the author's X profile/);
});

test('the install command is derived from the registry; "other" must name one, the rest must not', () => {
  assert.equal(installCommand(pkg, undefined), 'npm i @avarok/vortex');
  assert.equal(installCommand({ registry: 'crates', name: 'heic-rs' }, undefined), 'cargo add heic-rs');
  assert.equal(installCommand({ registry: 'pypi', name: 'x' }, undefined), 'pip install x');
  assert.equal(installCommand({ registry: 'other', name: 'x' }, 'make install'), 'make install');
  assert.throws(() => installCommand({ registry: 'other', name: 'x' }, undefined), /installCommand: required/);
  assert.throws(() => installCommand(pkg, 'npm i x'), /installCommand: remove it; npm packages derive "npm i @avarok\/vortex"/);
});

test('an accent that fails contrast stops the build', () => {
  const r = refresh();
  r.accent.light = '#0b8a68';
  assert.throws(() => make({ refresh: r }), /light accent #0b8a68 on bg: 3\.94:1/);
});

test('a nav placeholder this registry cannot fill is an error', () => {
  const r = refresh();
  r.nav.push({ label: 'API', href: '{apiDocs}' });
  assert.throws(() => make({ refresh: r }), /nav\[3\]\.href: \{apiDocs\}/);
});

test('a manifest homepage that is not site.origin stops the build', () => {
  assert.throws(() => make({ pkg: { ...pkg, homepage: 'https://github.com/x/y' } }), /is not geoharness\.toml's site\.origin/);
});
