// The orbs are painted on one viewport-sized fixed layer. As a background of .page they were
// rasterised over the full page height on every repaint (font swap included): on a CPU-only
// GitHub runner that was a 40-90 ms first-frame task and Lighthouse TBT of up to 300 ms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(import.meta.dirname, '..', 'theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));

test('no page-height element paints the orb gradients', () => {
  for (const r of rules.filter((x) => /radial-gradient/.test(x.body))) {
    assert.equal(r.sel, '.page::before', `${r.sel} paints radial gradients`);
  }
});

test('the orb layer is fixed to the viewport and sits behind the page', () => {
  const orb = rules.find((r) => r.sel === '.page::before' && /radial-gradient/.test(r.body));
  assert.ok(orb, 'no .page::before orb layer');
  assert.match(orb.body, /position:\s*fixed/);
  assert.match(orb.body, /inset:\s*0/);
  assert.match(orb.body, /z-index:\s*-1/);
  assert.match(orb.body, /pointer-events:\s*none/);
  const page = rules.find((r) => r.sel === '.page');
  assert.match(page.body, /isolation:\s*isolate/, '.page must isolate so the layer stays above body');
});

test('reduced transparency removes the orb layer', () => {
  const block = css.slice(css.indexOf('prefers-reduced-transparency'));
  assert.match(block.slice(0, block.indexOf('@media', 1)), /\.page::before\s*\{[^}]*display:\s*none/);
});
