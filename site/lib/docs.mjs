// The docs layout: a sidebar listing every document, the article panel with breadcrumb and meta
// chips, and an "On this page" list built from the article's headings. Pure.
import { escapeHtml } from './markdown.mjs';
import { tocHtml } from './toc.mjs';

/** "docs" → "Docs", "docs/design" → "Design": the sidebar group a docs directory forms. */
export function groupLabel(dir) {
  const last = dir.split('/').pop();
  return last.charAt(0).toUpperCase() + last.slice(1).replace(/[-_]/g, ' ');
}

/** GeoHarness's markdown twin of a route: /docs/x/ → /docs/x/index.md. */
export function twinUrl(route) {
  return `${route}index.md`;
}

/** The sidebar: /docs/ first, then each docs directory's pages in file order. */
export function sidebar(docsDirs, docs, current) {
  const item = (route, text) => `<li><a href="${escapeHtml(route)}"${route === current ? ' aria-current="page"' : ''}>${escapeHtml(text)}</a></li>`;
  const groups = docsDirs.map((dir, i) => {
    const items = docs.filter((d) => d.dir === dir).map((d) => item(d.route, d.heading));
    if (i === 0) items.unshift(item('/docs/', 'Overview'));
    return `<p class="grp">${escapeHtml(groupLabel(dir))}</p>\n<ul>${items.join('')}</ul>`;
  });
  return `<nav class="glass side" aria-label="Documentation">\n${groups.join('\n')}\n</nav>\n`;
}

/** Docs › group; the group links to its own page when one has the group's route. */
export function breadcrumb(doc, docs) {
  const crumbs = ['<li><a href="/docs/">Docs</a></li>'];
  if (doc.dir !== undefined && doc.dir !== 'docs') {
    const route = `/${doc.dir.toLowerCase()}/`;
    const label = escapeHtml(groupLabel(doc.dir));
    crumbs.push(docs.some((d) => d.route === route) && route !== doc.route ? `<li><a href="${route}">${label}</a></li>` : `<li>${label}</li>`);
  }
  return `<nav class="crumbs" aria-label="Breadcrumb"><ol>${crumbs.join('')}</ol></nav>`;
}

/** package@version, the date of the newest source commit, reading time and the markdown twin. */
export function metaChips(site, { route, updated, minutes }) {
  const parts = [
    `<span class="chip">${escapeHtml(site.pkg.name)}@${escapeHtml(site.pkg.version)}</span>`,
    `<span>Updated <time datetime="${updated}">${updated}</time></span>`,
  ];
  if (minutes !== undefined) parts.push(`<span>${minutes} min read</span>`);
  parts.push(`<a href="${escapeHtml(twinUrl(route))}">View as markdown</a>`);
  return `<p class="meta">${parts.join('<span aria-hidden="true">·</span>')}</p>`;
}

/**
 * A docs page in the docs layout. `doc` has route, heading, html (the article, its h1 first),
 * updated, minutes, dir and toc entries; `docs` is every document, for the sidebar.
 */
export function docsLayout(site, docs, doc) {
  const head = `${breadcrumb(doc, docs)}\n`;
  const meta = `\n${metaChips(site, doc)}\n`;
  const article = /<h1[\s>]/.test(doc.html)
    ? doc.html.replace(/(<h1[^>]*>)/, `${head}$1`).replace(/(<\/h1>\n?)/, `$1${meta}`)
    : `${head}${meta}${doc.html}`;
  const toc = tocHtml(doc.toc);
  return {
    layout: toc === '' ? 'docs no-toc' : 'docs',
    aside: sidebar(site.docsDirs, docs, doc.route),
    body: `<article class="glass art">\n${article}\n</article>`,
    after: toc === '' ? '' : `\n${toc}`,
  };
}
