// What each page says, assembled from the rendered sources. Pure.
import { clip, escapeHtml, renderMarkdown, splitReadme } from './markdown.mjs';
import { homeJsonLd, scriptJson } from './jsonld.mjs';
import { registryAnchors } from './page.mjs';

const DESCRIPTION_MAX = 160;

function meta(site, updated) {
  return `<p class="meta">${escapeHtml(site.pkg.name)} ${escapeHtml(site.pkg.version)} · Updated <time datetime="${updated}">${updated}</time></p>`;
}

function linkRow(site) {
  const links = [
    ...registryAnchors(site),
    ['Source on GitHub', site.repoUrl],
    ...site.homeLinks.map(({ label, href }) => [label, href]),
    ['llms.txt', '/llms.txt'],
  ];
  return `<ul class="links">${links.map(([t, h]) => `<li><a href="${escapeHtml(h)}">${escapeHtml(t)}</a></li>`).join('')}</ul>`;
}

/** The home page: README.md, its header block replaced by a hero built from the same lines. */
export function homePage(site, { markdown, updated, render }) {
  const readme = splitReadme(markdown);
  const { html } = render(readme.body, 'README.md');
  const title = `${readme.name}: ${readme.tagline.split(':')[0].replace(/^A /, 'a ')}`;
  const description = clip(site.pkg.description, DESCRIPTION_MAX);
  const jsonLd = scriptJson(homeJsonLd({
    config: site.config, pkg: site.pkg, software: site.software, repoUrl: site.repoUrl,
    downloadUrl: site.registry?.url ?? site.repoUrl, description, dateModified: updated,
  }));
  const body = `<h1>${escapeHtml(readme.name)}</h1>
<p class="lede">${escapeHtml(readme.tagline)}</p>
<p>${escapeHtml(readme.intro)}</p>
${meta(site, updated)}
${linkRow(site)}
${html}`;
  return { route: '/', title, description, body, jsonLd };
}

/** A page per markdown file under docs/, titled by its first heading. */
export function docPage(site, { source, route, markdown, updated, render }) {
  const { html, title, lede } = render(markdown, source);
  if (title === undefined || lede === undefined) throw new Error(`${source}: needs a # heading and a paragraph`);
  const body = `${html.replace(/(<\/h1>\n)/, `$1${meta(site, updated)}\n`)}`;
  return { route, title: `${title} · ${site.name}`, heading: title, description: clip(lede, DESCRIPTION_MAX), body, lede };
}

/** /docs/: every document, in file order, with its opening sentence. */
export function docsIndex(site, docs, updated) {
  const items = docs
    .map((d) => `<li><a href="${d.route}">${escapeHtml(d.heading)}</a>: ${escapeHtml(clip(d.lede, 200))}</li>`)
    .join('\n');
  const description = site.docsDescription;
  const body = `<h1>${escapeHtml(site.name)} documentation</h1>
<p class="lede">Every page here is generated from the markdown in the repository's docs/ directory, so it says what the source says.</p>
${meta(site, updated)}
<ul class="steps">
${items}
</ul>`;
  return { route: '/docs/', title: `Documentation · ${site.name}`, description: clip(description, DESCRIPTION_MAX), body };
}

export function notFoundPage(site) {
  return {
    route: '/404.html',
    title: `Page not found · ${site.name}`,
    description: `This ${site.name} page does not exist. Go to the home page or the documentation.`,
    noindex: true,
    body: `<h1>Page not found</h1>
<p>There is no page at this address. Try the <a href="/">home page</a> or the <a href="/docs/">documentation</a>.</p>`,
  };
}

/** One renderer per site: resolves links against the page routes and knows the assets' sizes. */
export function makeRender({ resolve, imageSize }) {
  return (markdown, from) => renderMarkdown(markdown, { from, resolve, imageSize });
}
