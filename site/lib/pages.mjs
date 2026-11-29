// What each page says, assembled from the rendered sources. Pure.
import { clip, escapeHtml, renderMarkdown, splitReadme } from './markdown.mjs';
import { homeJsonLd, scriptJson } from './jsonld.mjs';
import { chartHtml, checkMigration, heroHtml, readmePanels, statsHtml } from './home.mjs';
import { docsLayout } from './docs.mjs';
import { readingMinutes, tocFrom } from './toc.mjs';
import { splitFrontMatter } from './frontmatter.mjs';

const DESCRIPTION_MAX = 160;

/** The home page: hero, stats and chart, then README.md's body as glass panels. */
export function homePage(site, { markdown, updated, render }) {
  const readme = splitReadme(markdown);
  checkMigration(site.hero.migration, markdown);
  const { html, headings } = render(readme.body, 'README.md');
  const title = `${readme.name}: ${readme.tagline.split(':')[0].replace(/^A /, 'a ')}`;
  const description = clip(site.pkg.description, DESCRIPTION_MAX);
  const jsonLd = scriptJson(homeJsonLd({
    config: site.config, pkg: site.pkg, software: site.software, repoUrl: site.repoUrl,
    downloadUrl: site.registry?.url ?? site.repoUrl, description, dateModified: updated,
  }));
  const extra = (html) => (html === '' ? '' : `${html}\n`);
  const body = `${heroHtml(site)}
${statsHtml(site.stats)}
${extra(site.addon.home.afterStats)}${chartHtml(site.chart, site.repoUrl)}
<p class="meta updated">${escapeHtml(site.pkg.name)} ${escapeHtml(site.pkg.version)} · README updated <time datetime="${updated}">${updated}</time></p>
${readmePanels(html, headings, site.homeCards)}${site.addon.home.endOfMain === '' ? '' : `\n${site.addon.home.endOfMain}`}`;
  return { route: '/', layout: 'home', title, description, body, jsonLd, script: site.addon.script };
}

/**
 * A page per markdown file under docs/, titled by its first heading (front matter `title` and
 * `description` override the <title> and meta description); laid out by docsPages.
 */
export function docPage(site, { source, route, markdown, updated, render }) {
  const { data, body } = splitFrontMatter(markdown, source);
  const { html, title, lede, headings } = render(body, source);
  if (title === undefined || lede === undefined) throw new Error(`${source}: needs a # heading and a paragraph`);
  return {
    route, title: `${data.title ?? title} · ${site.name}`, heading: title, description: clip(data.description ?? lede, DESCRIPTION_MAX), lede,
    html, updated, minutes: readingMinutes(body), toc: tocFrom(headings), dir: source.slice(0, source.lastIndexOf('/')),
  };
}

/** /docs/: every document, in file order, with its opening sentence. */
export function docsIndex(site, docs, updated) {
  const items = docs
    .map((d) => `<li><a href="${d.route}">${escapeHtml(d.heading)}</a>: ${escapeHtml(clip(d.lede, 200))}</li>`)
    .join('\n');
  const html = `<h1 class="h">${escapeHtml(site.name)} documentation</h1>
<p class="lede">Every page here is generated from the markdown in the repository's docs/ directory, so it says what the source says.</p>
<ul class="steps">
${items}
</ul>`;
  return {
    route: '/docs/', title: `Documentation · ${site.name}`, heading: 'Overview', description: clip(site.docsDescription, DESCRIPTION_MAX),
    html, updated, minutes: undefined, toc: [], dir: undefined,
  };
}

/** Every docs page (the index first) in the docs layout: sidebar, article, "On this page". */
export function docsPages(site, index, docs) {
  return [index, ...docs].map((d) => ({ ...d, ...docsLayout(site, docs, d) }));
}

export function notFoundPage(site) {
  return {
    route: '/404.html',
    layout: 'plain',
    title: `Page not found · ${site.name}`,
    description: `This ${site.name} page does not exist. Go to the home page or the documentation.`,
    noindex: true,
    body: `<article class="glass art">
<h1 class="h">Page not found</h1>
<p>There is no page at this address. Try the <a href="/">home page</a> or the <a href="/docs/">documentation</a>.</p>
</article>`,
  };
}

/** One renderer per site: resolves links against the page routes and knows the assets' sizes. */
export function makeRender({ resolve, imageSize }) {
  return (markdown, from) => renderMarkdown(markdown, { from, resolve, imageSize });
}
