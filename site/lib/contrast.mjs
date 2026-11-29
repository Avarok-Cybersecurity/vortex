// WCAG 2 contrast of the glass palette, computed on the surfaces text actually sits on. Pure.
//
// Translucent layers are composited over what lies beneath them, so a ratio is measured against
// the colour a reader sees: the page, the page under an orb at its strongest, a glass panel over
// that, and a code box over the panel. Orbs fade from their centre, so the peak is the worst case.

/** "#rgb", "#rrggbb" or "rgba(r,g,b,a)" → { rgb: [r, g, b], a }. */
export function parseColour(text) {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex !== null) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
    return { rgb: [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)), a: 1 };
  }
  const rgba = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/.exec(text);
  if (rgba !== null) return { rgb: rgba.slice(1, 4).map(Number), a: Number(rgba[4]) };
  throw new Error(`not a colour this palette understands: ${text}`);
}

/** `top` (possibly translucent) painted over the opaque `under`. */
export function over(top, under) {
  const t = parseColour(top);
  const u = typeof under === 'string' ? parseColour(under).rgb : under;
  return t.rgb.map((c, i) => Math.round(c * t.a + u[i] * (1 - t.a)));
}

const channel = (c) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/** Contrast ratio of two opaque colours (rgb arrays or opaque colour strings). */
export function ratio(a, b) {
  const [x, y] = [a, b].map((c) => luminance(typeof c === 'string' ? parseColour(c).rgb : c));
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Every surface text can sit on in one theme, by name, as opaque rgb. */
export function surfaces(tokens) {
  // solid: the panel colour under prefers-reduced-transparency, and the phone menu.
  const out = { bg: parseColour(tokens.bg).rgb, solid: parseColour(tokens.solid).rgb };
  for (const orb of ['orb1', 'orb2', 'orb3']) {
    const under = over(tokens[orb], tokens.bg);
    out[orb] = under;
    out[`glass/${orb}`] = over(tokens.glass, under);
    out[`code/${orb}`] = over(tokens.code, out[`glass/${orb}`]);
  }
  return out;
}

/**
 * What each text token must reach, and where. `on` filters surface names; body text needs 7:1,
 * everything else 4.5:1. The accent is text only on panels and code (stat values, added diff
 * lines), never straight on an orb, so it is held to the surfaces it is used on.
 */
export const RULES = [
  { token: 'fg', min: 7, on: () => true },
  ...['muted', 'faint', 'brand', 'link'].map((token) => ({ token, min: 4.5, on: () => true })),
  { token: 'accent', min: 4.5, on: (s) => s === 'bg' || s === 'solid' || s.includes('/') },
  ...['del', 'str'].map((token) => ({ token, min: 4.5, on: (s) => s.startsWith('code/') })),
];

/** The primary button: white text on both ends of its gradient. */
export const BUTTON = { text: '#ffffff', stops: ['#7660cf', '#5b47a0'] };

/** One row per (theme, token, surface): the measured ratio and whether it passes. */
export function contrastTable(palette) {
  const rows = [];
  for (const [theme, tokens] of Object.entries(palette)) {
    const s = surfaces(tokens);
    for (const { token, min, on } of RULES) {
      for (const [surface, rgb] of Object.entries(s)) {
        if (!on(surface)) continue;
        const r = ratio(parseColour(tokens[token]).rgb, rgb);
        rows.push({ theme, token, colour: tokens[token], surface, ratio: r, min, ok: r >= min });
      }
    }
  }
  for (const stop of BUTTON.stops) {
    const r = ratio(BUTTON.text, stop);
    rows.push({ theme: 'both', token: 'button', colour: BUTTON.text, surface: stop, ratio: r, min: 4.5, ok: r >= 4.5 });
  }
  return rows;
}

/** Throws one error naming every failing pair, e.g. "light accent #0b8a68 on bg: 3.94:1, needs 4.5:1". */
export function assertContrast(palette) {
  const bad = contrastTable(palette).filter((r) => !r.ok);
  if (bad.length === 0) return;
  const lines = bad.map((r) => `${r.theme} ${r.token} ${r.colour} on ${r.surface}: ${r.ratio.toFixed(2)}:1, needs ${r.min}:1`);
  throw new Error(`palette contrast:\n  ${lines.join('\n  ')}`);
}
