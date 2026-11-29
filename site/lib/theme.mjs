// The inline stylesheet: the palette from refresh.toml [theme] ahead of theme.css's layout. Pure.
import { THEME_TOKENS } from './config.mjs';

/** Five tokens per line, as the hand-written vortex palette had them. */
function tokenLines(colours, indent) {
  const decls = THEME_TOKENS.map((t) => `--${t}: ${colours[t]};`);
  const lines = [];
  for (let i = 0; i < decls.length; i += 5) lines.push(`${indent}${decls.slice(i, i + 5).join(' ')}`);
  return lines.join('\n');
}

/** `host` names the site in the leading comment; `layout` is theme.css, its own leading comment dropped. */
export function themeCss({ host, theme, layout }) {
  const rules = layout.trim().replace(/^\/\*[\s\S]*?\*\/\s*/, '');
  return `/* ${host} theme, inlined into every page by site/build.mjs; the CSP allows only its hash.
   Palette and layout from geo.avarok.net (site/theme.css in Avarok-Cybersecurity/geoharness). */
:root {
  color-scheme: light dark;
${tokenLines(theme.light, '  ')}
}
@media (prefers-color-scheme: dark) {
  :root {
${tokenLines(theme.dark, '    ')}
  }
}
${rules}`;
}
