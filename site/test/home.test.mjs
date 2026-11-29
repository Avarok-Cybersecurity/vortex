import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chartCss, chartHtml, checkMigration, heroHtml, readmePanels, statsHtml } from '../lib/home.mjs';
import { makeSite } from '../lib/site.mjs';
import { readManifest } from '../lib/manifest.mjs';
import { benchData, faces, geoharness as config, packageJson, refresh } from './fixtures.mjs';
import { NO_ADDON } from '../lib/addon.mjs';

const site = makeSite({ config, refresh: refresh(), pkg: readManifest('package.json', packageJson), layout: '', faces, data: benchData, addon: NO_ADDON });
const README = "## Migrating\n\n```diff\n- import { Piscina } from 'piscina';\n+ import { Piscina } from '@avarok/vortex';\n```\n";

test('the headline emphasises the replaced package and carries the derived stat', () => {
  const html = heroHtml(site);
  assert.match(html, /<h1 class="h">A drop-in replacement for <span class="em">piscina<\/span>, up to 5\.2× faster\.<\/h1>/);
  assert.match(html, /<p class="lede">Same API &amp; options\.<\/p>/);
  assert.match(html, /v0\.1\.1 on npm/);
  assert.match(html, /<a class="btn ghost glass" href="https:\/\/github\.com\/Avarok-Cybersecurity\/vortex">Source<\/a>/);
});

test('the install card has the derived command, a labelled copy button and the migration lines', () => {
  const html = heroHtml(site);
  assert.match(html, /<span class="cm">\$<\/span> npm i @avarok\/vortex<\/code><button class="segbtn copy" type="button" data-copy="npm i @avarok\/vortex" aria-label="Copy install command"/);
  assert.match(html, /<span class="del">- import \{ Piscina \} from <span class="str">'piscina'<\/span>;<\/span>/);
  assert.match(html, /<span class="ctx"><span class="kw">const<\/span> pool = <span class="kw">new<\/span> Piscina\(\);<\/span>/);
  assert.match(html, /<span class="gap"><\/span>/);
});

test('hero migration lines must come from a README diff block', () => {
  assert.doesNotThrow(() => checkMigration(refresh().hero.migration, README));
  assert.throws(() => checkMigration(['- import x', '+ import y'], README), /hero\.migration: not in a README\.md diff block: "- import x", "\+ import y"/);
});

test('stats and chart render the derived numbers; bar widths are stylesheet rules, not style attributes', () => {
  assert.match(statsHtml(site.stats), /<p class="big h">5\.2×<\/p><div><p class="lab">throughput<\/p><p class="sub">686k vs 131k tasks\/s<\/p>/);
  const chart = chartHtml(site.chart, site.repoUrl);
  assert.doesNotMatch(chart, /style=/);
  assert.match(chart, /<li class="barrow ours"><span class="name">vortex<\/span>/);
  assert.match(chart, /href="https:\/\/github\.com\/Avarok-Cybersecurity\/vortex\/blob\/HEAD\/bench\/results\/cores-t4\.jsonl"/);
  assert.equal(chartCss(site.chart), '.bars li:nth-child(1) .fill{width:100%}\n.bars li:nth-child(2) .fill{width:19.1%}');
  assert.match(site.style, /\.bars li:nth-child\(2\) \.fill\{width:19\.1%\}$/);
});

test('README sections become panels; homeCards are set side by side at the end; a missing card is an error', () => {
  const html = '<p>intro</p>\n<h2 id="a">A</h2>\n<p>a</p>\n<h2 id="how-it-works">How it works</h2>\n<p>h</p>\n';
  const heads = [{ depth: 2, text: 'A', id: 'a' }, { depth: 2, text: 'How it works', id: 'how-it-works' }];
  const out = readmePanels(html, heads, ['How it works']);
  assert.match(out, /^<section class="glass panel prose" aria-label="Overview">\n<p>intro<\/p>/);
  assert.match(out, /<section class="glass panel prose" aria-labelledby="a">\n<h2 id="a">A<\/h2>/);
  assert.match(out, /<div class="cards">\n<section class="glass panel prose card" aria-labelledby="how-it-works">/);
  assert.throws(() => readmePanels(html, heads, ['FAQ']), /homeCards: no README\.md section named "FAQ"/);
});
