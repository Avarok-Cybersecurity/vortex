// The HTML shell every page shares: head, header, footer. Pure.
import { escapeHtml } from './markdown.mjs';

/** The registry page and, on crates.io, the docs.rs API docs; none for registry "other". */
export function registryAnchors(site) {
  const { registry, pkg } = site;
  if (registry === undefined) return [];
  const anchors = [[`${pkg.name} on ${registry.label}`, registry.url]];
  if (registry.apiDocs !== undefined) anchors.push(['API docs on docs.rs', registry.apiDocs]);
  return anchors;
}

function brand(site) {
  return `<a class="brand" href="/"><picture><source media="(prefers-color-scheme: dark)" srcset="/assets/mark-ondark.svg">` +
    `<img src="/assets/mark.svg" alt="" width="36" height="36"></picture><span>${escapeHtml(site.name)}</span></a>`;
}

function header(site) {
  // refresh.toml [[nav]]: the same links on every page.
  const items = site.nav.map(({ label, href }) => `<li><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></li>`).join('\n');
  return `<a class="skip" href="#content">Skip to content</a>
<header class="site"><div class="wrap">
${brand(site)}
<nav aria-label="Primary"><ul>
${items}
</ul></nav>
</div></header>`;
}

function footer(site) {
  const { identity } = site.config;
  const org = identity.organization;
  const a = ([text, href]) => `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;
  const links = [
    a(['Source on GitHub', site.repoUrl]),
    ...registryAnchors(site).map(a),
    a(['llms.txt', '/llms.txt']),
    a([`About ${org.name}`, `${org.url}/about/`]),
    a(['Contact', `mailto:${site.contact}`]),
    a(['Privacy', `${org.url}/privacy/`]),
  ];
  return `<footer class="site"><div class="wrap">
<p>${escapeHtml(site.name)} is a project of <a href="${escapeHtml(org.url)}">${escapeHtml(org.name)}</a>, written by <a href="${escapeHtml(identity.url)}" rel="author">${escapeHtml(identity.name)}</a>. Licensed ${escapeHtml(site.pkg.license)}.</p>
<p>${links.join(' · ')}</p>
</div></footer>`;
}

/**
 * A complete page. `page` has route, title, description and body (HTML of the main content);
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
<style>${site.style}</style>${ld}
</head>
<body>
${header(site)}
<main id="content"><div class="wrap">
${page.body}
</div></main>
${footer(site)}
</body>
</html>
`;
}
