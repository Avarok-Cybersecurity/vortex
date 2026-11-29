// The three self-hosted typefaces: latin-subset variable woff2 files from the official
// @fontsource-variable packages (site/package.json devDependencies). Pure: build.mjs reads each
// package's wght.css and copies the files this module names; nothing is fetched from Google.

// Local faces with the same metrics as Arial and Courier New, on macOS/Windows and on Linux.
const SANS = ['Arial', 'ArialMT', 'Liberation Sans', 'Arimo'];
const SANS_BOLD = ['Arial Bold', 'Arial-BoldMT', 'Liberation Sans Bold', 'Arimo Bold'];
const MONO = ['Courier New', 'CourierNewPSMT', 'Liberation Mono', 'Cousine'];

/**
 * `family` is the CSS name; `role` the custom property the layout uses (--font-body, …), with
 * `generic` after it. `preload`: "always", or "code" for pages that contain <code>.
 *
 * `fallbacks` are local faces resized to occupy the web font's space (size-adjust, ascent and
 * descent in %), so the swap after first paint moves no text: a late swap otherwise re-wraps
 * every paragraph and fails the layout-shift gate. Measured in Chrome from these packages'
 * 5.3.0 files against Arial / Arial Bold / Courier New on vortex's docs text; FONT_VERSION pins
 * them, and a test fails when the installed packages differ.
 */
export const FONT_VERSION = '5.3.0';
export const FONTS = [
  { pkg: '@fontsource-variable/inter', family: 'Inter', role: 'body', preload: 'always',
    generic: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    fallbacks: [
      { weight: 400, local: SANS, size: 106.63, ascent: 90.87, descent: 22.6 },
      { weight: 700, local: SANS_BOLD, size: 102.76, ascent: 94.3, descent: 23.45 },
    ] },
  { pkg: '@fontsource-variable/space-grotesk', family: 'Space Grotesk', role: 'head', preload: 'always',
    generic: 'system-ui, sans-serif',
    fallbacks: [{ weight: 700, local: SANS_BOLD, size: 101.4, ascent: 97.03, descent: 28.8 }] },
  { pkg: '@fontsource-variable/jetbrains-mono', family: 'JetBrains Mono', role: 'code', preload: 'code',
    generic: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fallbacks: [{ weight: 400, local: MONO, size: 99.98, ascent: 102.02, descent: 30.01 }] },
];

/** Where the files land in site/dist. */
export const FONT_DIR = 'fonts';

/**
 * The latin, normal-style face of one package, read from its wght.css: the woff2 file, its
 * weight range and unicode-range. Throws, naming the package, when the CSS has no such block.
 */
export function latinFace(pkg, css) {
  const block = /\/\*\s*([a-z0-9-]+-latin-wght-normal)\s*\*\/\s*@font-face\s*\{([^}]*)\}/.exec(css);
  if (block === null) throw new Error(`${pkg}: no latin-wght-normal @font-face in wght.css`);
  const body = block[2];
  const field = (name) => {
    const m = new RegExp(`${name}:\\s*([^;]+);`).exec(body);
    if (m === null) throw new Error(`${pkg}: latin face has no ${name}`);
    return m[1].trim();
  };
  const file = /url\(\.\/files\/([a-z0-9-]+\.woff2)\)/.exec(field('src'))?.[1];
  if (file === undefined) throw new Error(`${pkg}: latin face src is not a ./files/*.woff2 url`);
  return { file, weight: field('font-weight'), unicodeRange: field('unicode-range') };
}

const fallbackName = (family) => `${family} fallback`;

/**
 * @font-face rules for `faces` (FONTS entries plus { file, weight, unicodeRange }): each web font
 * with font-display: swap, its metric-matched local fallbacks, and the --font-<role> stacks.
 */
export function fontFaceCss(faces) {
  const web = faces.map((f) => `@font-face{font-family:"${f.family}";font-style:normal;font-display:swap;` +
    `font-weight:${f.weight};src:url(/${FONT_DIR}/${f.file}) format("woff2");unicode-range:${f.unicodeRange};}`);
  const local = faces.flatMap((f) => f.fallbacks.map((b) => `@font-face{font-family:"${fallbackName(f.family)}";` +
    `font-style:normal;font-weight:${b.weight};src:${b.local.map((n) => `local("${n}")`).join(',')};` +
    `size-adjust:${b.size}%;ascent-override:${b.ascent}%;descent-override:${b.descent}%;line-gap-override:0%;}`));
  const stacks = faces.map((f) => `--font-${f.role}:"${f.family}","${fallbackName(f.family)}",${f.generic};`);
  return [...web, ...local, `:root{${stacks.join('')}}`].join('\n');
}

/** <link rel="preload"> for the faces a page shows first; `content` is the page's markup. */
export function preloadLinks(faces, content) {
  const wanted = (f) => f.preload === 'always' || (f.preload === 'code' && /<code[\s>]/.test(content));
  return faces.filter(wanted)
    .map((f) => `<link rel="preload" href="/${FONT_DIR}/${f.file}" as="font" type="font/woff2" crossorigin>`)
    .join('\n');
}

/** The licence file shipped beside the fonts for one package: "inter-OFL.txt". */
export function licenceFile(pkg) {
  return `${pkg.split('/').pop()}-OFL.txt`;
}
