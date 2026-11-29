import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertContrast, contrastTable, over, parseColour, ratio } from '../lib/contrast.mjs';
import { makePalette, paletteCss } from '../lib/palette.mjs';

const vortex = makePalette({ light: '#08745a', dark: '#3fd6a8' });

test('ratios follow WCAG 2: black on white is 21:1, a colour on itself 1:1', () => {
  assert.equal(ratio('#000000', '#ffffff').toFixed(2), '21.00');
  assert.equal(ratio('#6e59a5', '#6e59a5'), 1);
  assert.deepEqual(parseColour('rgba(255,255,255,.5)'), { rgb: [255, 255, 255], a: 0.5 });
  assert.deepEqual(over('rgba(255,255,255,.5)', '#000000'), [128, 128, 128]);
  assert.throws(() => parseColour('teal'), /not a colour/);
});

test('the glass palette passes in both themes with vortex\'s accent', () => {
  assert.doesNotThrow(() => assertContrast(vortex));
  const rows = contrastTable(vortex);
  for (const theme of ['light', 'dark']) {
    for (const token of ['fg', 'muted', 'faint', 'brand', 'link', 'accent', 'del', 'str']) {
      assert.ok(rows.some((r) => r.theme === theme && r.token === token), `${theme} ${token} measured`);
    }
  }
  assert.ok(rows.filter((r) => r.token === 'fg').every((r) => r.min === 7), 'body text is held to 7:1');
  assert.ok(rows.filter((r) => r.token !== 'fg').every((r) => r.min === 4.5), 'everything else to 4.5:1');
});

test('the design\'s light accent (#0b8a68) fails on the light page, named with its ratio', () => {
  assert.throws(() => assertContrast(makePalette({ light: '#0b8a68', dark: '#3fd6a8' })),
    /light accent #0b8a68 on bg: 3\.94:1, needs 4\.5:1/);
});

test('an accent is held to panels and code too, not only the page', () => {
  const rows = contrastTable(vortex).filter((r) => r.token === 'accent' && r.theme === 'dark');
  assert.deepEqual([...new Set(rows.map((r) => r.surface))].sort(),
    ['bg', 'code/orb1', 'code/orb2', 'code/orb3', 'glass/orb1', 'glass/orb2', 'glass/orb3', 'solid']);
});

test('a stronger orb or a paler muted token is caught (the orbs are part of the check)', () => {
  const strong = makePalette({ light: '#08745a', dark: '#3fd6a8' });
  strong.dark.orb1 = 'rgba(110,89,165,.9)';
  assert.throws(() => assertContrast(strong), /dark faint #aaa3c9 on orb1/);
  const pale = makePalette({ light: '#08745a', dark: '#3fd6a8' });
  pale.light.muted = '#9a94b4';
  assert.throws(() => assertContrast(pale), /light muted #9a94b4 on bg/);
});

test('the white button text passes on both gradient stops', () => {
  assert.ok(contrastTable(vortex).filter((r) => r.token === 'button').every((r) => r.ok));
});

test('the palette CSS is light by default, dark by media query unless light was chosen, and dark when chosen', () => {
  const css = paletteCss(vortex);
  assert.match(css, /^:root\{--bg:#f5f3fc;[^}]*--accent:#08745a;[^}]*color-scheme:light;/);
  assert.match(css, /@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-theme="light"\]\)\{--bg:#0c0a18;/);
  assert.match(css, /:root\[data-theme="dark"\]\{--bg:#0c0a18;[^}]*--accent:#3fd6a8;/);
  assert.match(css, /--orb3:rgba\(63,214,168,0\.14\)/);
});
