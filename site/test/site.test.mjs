import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readManifest } from '../lib/manifest.mjs';
import { makeSite } from '../lib/site.mjs';
import { renderPage } from '../lib/page.mjs';
import { geoharness as config, packageJson, refresh } from './fixtures.mjs';

const layout = '/* not shipped */\nbody { color: var(--fg); }\n';
const site = makeSite({ config, refresh: refresh(), pkg: readManifest('package.json', packageJson), layout });
const html = renderPage(site, { route: '/x/', title: 't', description: 'd', body: '<p>b</p>' });

test('nav and the docs-index description come from refresh.toml, placeholders filled', () => {
  assert.deepEqual(site.nav.map((n) => n.href), ['/docs/', 'https://github.com/Avarok-Cybersecurity/vortex', 'https://www.npmjs.com/package/@avarok/vortex']);
  assert.equal(site.docsDescription, 'The vortex documentation: compatibility with piscina 5.3.2.');
  assert.match(html, /<li><a href="https:\/\/www\.npmjs\.com\/package\/@avarok\/vortex">npm<\/a><\/li>/);
});

test('theme-color is each scheme\'s bg token, and the palette leads the stylesheet', () => {
  assert.match(html, /<meta name="theme-color" content="#ff0000" media="\(prefers-color-scheme: light\)">/);
  assert.match(html, /<meta name="theme-color" content="#0b0000" media="\(prefers-color-scheme: dark\)">/);
  assert.match(site.style, /^\/\* vortex\.avarok\.net theme[\s\S]*--bg: #ff0000; --fg: #ff0001;[\s\S]*\n {4}--bg: #0b0000;/);
  assert.match(site.style, /body \{ color: var\(--fg\); \}$/);
  assert.doesNotMatch(site.style, /not shipped/);
});

test('the footer carries the contact address and the registry link', () => {
  assert.match(html, /<a href="mailto:contact@avarok\.net">Contact<\/a>/);
  assert.match(html, /<a href="https:\/\/www\.npmjs\.com\/package\/@avarok\/vortex">@avarok\/vortex on npm<\/a>/);
  assert.doesNotMatch(html, /docs\.rs/);
});

test('a nav placeholder this registry cannot fill is an error', () => {
  const r = refresh();
  r.nav.push({ label: 'API', href: '{apiDocs}' });
  assert.throws(() => makeSite({ config, refresh: r, pkg: readManifest('package.json', packageJson), layout }), /nav\[3\]\.href: \{apiDocs\}/);
});

test('a manifest homepage that is not site.origin stops the build', () => {
  const pkg = { ...readManifest('package.json', packageJson), homepage: 'https://github.com/x/y' };
  assert.throws(() => makeSite({ config, refresh: refresh(), pkg, layout }), /is not geoharness\.toml's site\.origin/);
});
