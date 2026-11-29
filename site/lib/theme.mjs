// The inline stylesheet: the glass palette (lib/palette.mjs, with the project's accent), the
// self-hosted font faces, then theme.css's layout. Pure.
import { paletteCss } from './palette.mjs';
import { fontFaceCss } from './fonts.mjs';

/** `host` names the site in the leading comment; `layout` is theme.css, its own leading comment dropped. */
export function themeCss({ host, palette, faces, layout }) {
  const rules = layout.trim().replace(/^\/\*[\s\S]*?\*\/\s*/, '');
  return `/* ${host} theme, inlined into every page by site/build.mjs; the CSP allows only its hash.
   The Refreshed Software glass theme: palette in site/lib/palette.mjs, layout in site/theme.css. */
${paletteCss(palette)}
${fontFaceCss(faces)}
${rules}`;
}
