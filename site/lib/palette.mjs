// The glass palette every Refreshed Software site shares: Avarok's purples (#6E59A5, #9B87F5) on
// #0c0a18 (dark) or #f5f3fc (light). A project brings only its accent, refresh.toml [accent].
// Pure. lib/contrast.mjs measures these values; lib/theme.mjs writes them as custom properties.

/** Tokens written as `--name`, in this order, for each theme. `accent` comes from refresh.toml. */
export const TOKENS = [
  'bg', 'fg', 'muted', 'faint', 'line', 'glass', 'glass2', 'hi', 'solid', 'brand', 'link', 'accent',
  'code', 'chip', 'bar', 'orb1', 'orb2', 'orb3', 'del', 'str', 'shadow',
];

const BASE = {
  dark: {
    bg: '#0c0a18', fg: '#ece9f8', muted: '#c3bde0', faint: '#aaa3c9',
    line: 'rgba(255,255,255,.12)', glass: 'rgba(255,255,255,.055)', glass2: 'rgba(255,255,255,.085)',
    hi: 'rgba(255,255,255,.16)', solid: '#1a1630', brand: '#a998f7', link: '#c2b6ff',
    code: 'rgba(8,6,20,.55)', chip: 'rgba(155,135,245,.16)', bar: 'rgba(255,255,255,.18)',
    orb1: 'rgba(110,89,165,.34)', orb2: 'rgba(155,135,245,.22)', del: '#f38ba8', str: '#f9c97a',
    shadow: '0 20px 60px rgba(4,2,16,.55)',
  },
  light: {
    bg: '#f5f3fc', fg: '#1b1730', muted: '#4b4566', faint: '#5d5679',
    line: 'rgba(80,60,150,.16)', glass: 'rgba(255,255,255,.58)', glass2: 'rgba(255,255,255,.8)',
    hi: 'rgba(255,255,255,.9)', solid: '#ffffff', brand: '#5b47a0', link: '#4f3d93',
    code: 'rgba(255,255,255,.7)', chip: 'rgba(110,89,165,.12)', bar: 'rgba(60,40,130,.16)',
    orb1: 'rgba(155,135,245,.28)', orb2: 'rgba(110,89,165,.18)', del: '#b4234d', str: '#8a5a00',
    shadow: '0 20px 50px rgba(60,40,130,.14)',
  },
};

/** How strongly the accent tints the third orb, behind the benchmark chart. */
const ORB3_ALPHA = 0.14;

function tint(hex, alpha) {
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${alpha})`;
}

/** Both themes with the project's accent ({ light, dark }) filled in. */
export function makePalette(accent) {
  return {
    light: { ...BASE.light, accent: accent.light, orb3: tint(accent.light, ORB3_ALPHA) },
    dark: { ...BASE.dark, accent: accent.dark, orb3: tint(accent.dark, ORB3_ALPHA) },
  };
}

const decls = (tokens) => TOKENS.map((t) => `--${t}:${tokens[t]};`).join('');

/**
 * Light by default; dark when the OS asks and no choice is stored, or when the visitor chose it.
 * The head script sets data-theme before first paint; without script the media query alone applies.
 */
export function paletteCss(palette) {
  // --show-light / --show-dark: display values for markup drawn per theme (the header mark).
  const dark = `${decls(palette.dark)}color-scheme:dark;--show-light:none;--show-dark:inline;`;
  return [
    `:root{${decls(palette.light)}color-scheme:light;--show-light:inline;--show-dark:none;}`,
    `@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${dark}}}`,
    `:root[data-theme="dark"]{${dark}}`,
  ].join('\n');
}
