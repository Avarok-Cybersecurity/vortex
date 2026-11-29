import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_ADDON, validateAddon } from '../lib/addon.mjs';
import { headersFile } from '../lib/headers.mjs';
import { homePage, makeRender } from '../lib/pages.mjs';
import { renderPage } from '../lib/page.mjs';
import { makeSite } from '../lib/site.mjs';
import { readManifest } from '../lib/manifest.mjs';
import { validateRefresh } from '../lib/config.mjs';
import { benchData, faces, geoharness as config, packageJson, refresh } from './fixtures.mjs';

// A live demo shaped like heic-rs's (references/live-demo.md).
const demo = {
  css: '.live{display:grid}',
  home: { afterStats: '<section class="live" aria-label="Live">hero</section>', endOfMain: '<dialog id="demo"></dialog>' },
  script: "import('/demo/boot.mjs');",
  files: { 'demo/boot.mjs': 'demo/boot.mjs', 'demo/heic_rs_wasm_bg.wasm': 'demo/.build/heic_rs_wasm_bg.wasm' },
  csp: { selfScripts: true, wasm: true, workers: true },
};
const pkg = readManifest('package.json', packageJson);
const make = (addon) => makeSite({ config, refresh: refresh(), pkg, layout: '', faces, data: benchData, addon });
const README = "# vortex\n\n**A pool.**\n\nIntro.\n\n---\n\n## Migrating\n\n```diff\n- import { Piscina } from 'piscina';\n+ import { Piscina } from '@avarok/vortex';\n```\n\n## How it works\n\nx\n\n## What this does not prove\n\ny\n";
const home = (site) => homePage(site, { markdown: README, updated: '2026-11-29', render: makeRender({ resolve: (h) => h, imageSize: () => undefined }) });

test('refresh.toml addon is an optional repository path', () => {
  assert.equal(validateRefresh({ ...refresh(), addon: 'demo/addon.mjs' }).addon, 'demo/addon.mjs');
  assert.throws(() => validateRefresh({ ...refresh(), addon: '../x.mjs' }), /addon: must be a relative path inside the repository/);
});

test('an add-on result names every key; a missing or unknown one is an error naming it', () => {
  assert.deepEqual(validateAddon(demo, 'demo/addon.mjs'), demo);
  const { script, ...noScript } = demo;
  assert.throws(() => validateAddon(noScript, 'demo/addon.mjs'), /demo\/addon\.mjs: script: required/);
  assert.throws(() => validateAddon({ ...demo, head: '' }, 'demo/addon.mjs'), /demo\/addon\.mjs: head: unknown key/);
  assert.throws(() => validateAddon({ ...demo, csp: { ...demo.csp, eval: true } }, 'x'), /csp\.eval: unknown key/);
});

test('served files stay inside the site and are never pages', () => {
  assert.throws(() => validateAddon({ ...demo, files: { '../evil.js': 'a' } }, 'x'), /files\["\.\.\/evil\.js"\]: must be a relative path/);
  assert.throws(() => validateAddon({ ...demo, files: { 'demo/page.html': 'demo/page.html' } }, 'x'), /files\["demo\/page\.html"\]: an add-on serves no HTML/);
  assert.throws(() => validateAddon({ ...demo, files: { 'demo/a.js': '/etc/passwd' } }, 'x'), /must be a relative path inside the repository/);
});

test('the add-on CSS joins the one inline stylesheet, so one hash still covers it', () => {
  assert.ok(make(demo).style.endsWith('.live{display:grid}'));
  assert.ok(!make(NO_ADDON).style.includes('.live'));
});

test('the home page carries the add-on section after the stat cards and its dialog at the end of main', () => {
  const p = home(make(demo));
  assert.match(p.body, /<section class="stats"[\s\S]*?<\/section>\n<section class="live" aria-label="Live">hero<\/section>\n<section class="chart"/);
  assert.ok(p.body.trimEnd().endsWith('<dialog id="demo"></dialog>'));
  assert.equal(p.script, "import('/demo/boot.mjs');");
  const html = renderPage(make(demo), p);
  assert.match(html, /<script type="module">import\('\/demo\/boot\.mjs'\);<\/script>\n<\/body>/);
  assert.doesNotMatch(renderPage(make(NO_ADDON), home(make(NO_ADDON))), /type="module"/);
});

test('the CSP widens only as far as the add-on asks', () => {
  const plain = headersFile({ styleHash: 'S', scriptHashes: ['T'], csp: NO_ADDON.csp, cached: [] });
  assert.match(plain, /script-src 'sha256-T'; /);
  assert.doesNotMatch(plain, /worker-src|wasm-unsafe-eval|'self' 'sha256/);
  const wide = headersFile({ styleHash: 'S', scriptHashes: ['T', 'B'], csp: demo.csp, cached: [] });
  assert.match(wide, /script-src 'self' 'sha256-T' 'sha256-B' 'wasm-unsafe-eval'; /);
  assert.match(wide, /worker-src 'self'/);
  assert.doesNotMatch(wide, /unsafe-inline|'unsafe-eval'/);
});
