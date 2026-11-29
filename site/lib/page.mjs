// The HTML shell every page shares: head, glass header with nav and theme control, footer. Pure.
import { escapeHtml } from './markdown.mjs';
import { preloadLinks } from './fonts.mjs';
import { themeScript } from './themescript.mjs';

const ICONS = {
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  system: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  dark: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
};

/** A stroked 24×24 icon, hidden from assistive technology (its control carries the label). */
export function icon(name, size) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ` +
    `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
}

/** The registry page and, on crates.io, the docs.rs API docs; none for registry "other". */
export function registryAnchors(site) {
  const { registry, pkg } = site;
  if (registry === undefined) return [];
  const anchors = [[`${pkg.name} on ${registry.label}`, registry.url]];
  if (registry.apiDocs !== undefined) anchors.push(['API docs on docs.rs', registry.apiDocs]);
  return anchors;
}

function brand(site) {
  return `<a class="brand" href="/"><img class="mark-light" src="/assets/mark.svg" alt="" width="36" height="36">` +
    `<img class="mark-dark" src="/assets/mark-ondark.svg" alt="" width="36" height="36">` +
    `<span class="h">${escapeHtml(site.name)}</span><span class="chip ver">${escapeHtml(site.pkg.version)}</span></a>`;
}

/** The three-way theme control: real buttons, pressed state kept by the head script. */
function themeControl() {
  const labels = { light: 'Light theme', system: 'Match system theme', dark: 'Dark theme' };
  const buttons = Object.entries(labels).map(([t, label]) =>
    `<button class="segbtn" type="button" data-set-theme="${t}" aria-pressed="${t === 'system'}" aria-label="${label}">${icon(t, 18)}</button>`);
  return `<div class="seg" role="group" aria-label="Colour theme">${buttons.join('')}</div>`;
}

function navList(site) {
  // refresh.toml [[nav]]: the same links on every page.
  return `<ul>${site.nav.map(({ label, href }) => `<li><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></li>`).join('')}</ul>`;
}

function header(site) {
  // Wide screens show the nav inline; phones get the same links and control in a disclosure menu.
  return `<a class="skip" href="#content">Skip to content</a>
<header class="site"><div class="bar glass">
${brand(site)}
<nav class="wide" aria-label="Primary">${navList(site)}${themeControl()}</nav>
<details class="menu"><summary aria-label="Menu">${icon('menu', 20)}</summary>
<nav class="glass" aria-label="Primary">${navList(site)}${themeControl()}</nav>
</details>
</div></header>`;
}

function footer(site) {
  const { identity } = site.config;
  const org = identity.organization;
  const a = ([text, href, rel]) => `<a href="${escapeHtml(href)}"${rel === undefined ? '' : ` rel="${rel}"`}>${escapeHtml(text)}</a>`;
  const links = [
    ['GitHub', site.repoUrl],
    ...registryAnchors(site).map(([, href], i) => [i === 0 ? site.registry.label : 'docs.rs', href]),
    ['llms.txt', '/llms.txt'],
    ['X', site.authorX, 'me noopener'],
    [`About ${org.name}`, `${org.url}/about/`],
    ['Privacy', `${org.url}/privacy/`],
    ['Contact', `mailto:${site.contact}`],
  ];
  return `<footer class="site"><div class="bar glass">
<p>${escapeHtml(site.name)} is a project of ${a([org.name, org.url])}, written by <a href="${escapeHtml(identity.url)}" rel="author">${escapeHtml(identity.name)}</a>. Licensed ${escapeHtml(site.pkg.license)}.</p>
<p class="foot-links">${links.map(a).join('')}</p>
</div></footer>`;
}

/**
 * A complete page. `page` has route, title, description and body (HTML of <main>); `layout`
 * ("home", "docs" or "plain") picks the grid, and `aside` / `after` sit beside <main> in it.
 * `jsonLd` is the page's own structured data (only the home page has one; GeoHarness fills the rest).
 */
export function renderPage(site, page) {
  const canonical = `${site.config.site.origin}${page.route}`;
  const ld = page.jsonLd === undefined ? '' : `\n<script type="application/ld+json">${page.jsonLd}</script>`;
  const robots = page.noindex === true ? '\n<meta name="robots" content="noindex">' : '';
  return `<!doctype html>
<html lang="${escapeHtml(site.config.site.language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${preloadLinks(site.faces, `${page.aside ?? ''}${page.body}${page.after ?? ''}`)}
<title>${escapeHtml(page.title)}</title>
<meta name="description" content="${escapeHtml(page.description)}">
<link rel="canonical" href="${escapeHtml(canonical)}">${robots}
<meta name="theme-color" content="${escapeHtml(site.themeColor.light)}" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="${escapeHtml(site.themeColor.dark)}" media="(prefers-color-scheme: dark)">
<link rel="icon" href="/assets/mark.svg" type="image/svg+xml">
<meta property="og:image" content="${escapeHtml(site.config.site.origin)}/assets/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${escapeHtml(site.ogAlt)}">
<meta name="twitter:card" content="summary_large_image">
<script>${themeScript()}</script>
<style>${site.style}</style>${ld}
</head>
<body>
<div class="page">
${header(site)}
<div class="shell ${page.layout}">
${page.aside ?? ''}<main id="content">
${page.body}
</main>${page.after ?? ''}
</div>
${footer(site)}
</div>
${page.script === undefined || page.script === '' ? '' : `<script type="module">${page.script}</script>\n`}</body>
</html>
`;
}
