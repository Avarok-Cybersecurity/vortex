// The three self-hosted typefaces: latin-subset variable woff2 files from the official
// @fontsource-variable packages (site/package.json devDependencies). Pure: build.mjs reads each
// package's wght.css and copies the files this module names; nothing is fetched from Google.

/** `family` is the CSS name the layout uses; `preload` marks the two the first paint needs. */
export const FONTS = [
  { pkg: '@fontsource-variable/inter', family: 'Inter', preload: true },
  { pkg: '@fontsource-variable/space-grotesk', family: 'Space Grotesk', preload: true },
  { pkg: '@fontsource-variable/jetbrains-mono', family: 'JetBrains Mono', preload: false },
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

/** @font-face rules for `faces` ({ family, file, weight, unicodeRange }), font-display: swap. */
export function fontFaceCss(faces) {
  return faces.map((f) => `@font-face{font-family:"${f.family}";font-style:normal;font-display:swap;` +
    `font-weight:${f.weight};src:url(/${FONT_DIR}/${f.file}) format("woff2");unicode-range:${f.unicodeRange};}`).join('\n');
}

/** <link rel="preload"> for the faces marked preload. */
export function preloadLinks(faces) {
  return faces.filter((f) => f.preload)
    .map((f) => `<link rel="preload" href="/${FONT_DIR}/${f.file}" as="font" type="font/woff2" crossorigin>`)
    .join('\n');
}

/** The licence file shipped beside the fonts for one package: "inter-OFL.txt". */
export function licenceFile(pkg) {
  return `${pkg.split('/').pop()}-OFL.txt`;
}
