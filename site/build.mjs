// Builds vortex.avarok.net into site/dist from README.md, docs/**/*.md, package.json and
// geoharness.toml, so the site cannot say anything the repository does not. GeoHarness runs it
// (adapter "command": node site/build.mjs) and then adds markdown twins, llms.txt, the sitemap and
// robots.txt. This file does the I/O; everything it decides is in lib/.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { makeResolver, repoWebUrl, routeForSource } from './lib/links.mjs';
import { docPage, docsIndex, homePage, makeRender, notFoundPage } from './lib/pages.mjs';
import { renderPage } from './lib/page.mjs';
import { headersFile } from './lib/headers.mjs';

const root = join(import.meta.dirname, '..');
const dist = join(import.meta.dirname, 'dist');
const ASSETS = 'assets';
// The address avarok.net and geo.avarok.net publish for Avarok; the footer's Contact link.
const CONTACT = 'contact@avarok.net';

const read = (path) => readFileSync(join(root, path), 'utf8');

function markdownSources() {
  const inDir = (dir) => readdirSync(join(root, dir)).filter((f) => f.endsWith('.md')).sort().map((f) => `${dir}/${f}`);
  return ['README.md', ...inDir('docs'), ...inDir('docs/design')];
}

/** The newest commit date (YYYY-MM-DD) of the files a route is built from, as geoharness.toml lists them. */
function updatedFor(globs) {
  const pathspecs = globs.map((g) => `:(glob)${g}`);
  const date = execFileSync('git', ['log', '-1', '--format=%cs', '--', ...pathspecs], { cwd: root, encoding: 'utf8' }).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`git has no commit for ${globs.join(', ')} (a shallow clone?)`);
  return date;
}

function sourcesFor(config, route, source) {
  const globs = config.content.sources?.[route];
  if (globs === undefined || (source !== undefined && !globs.includes(source))) {
    throw new Error(`geoharness.toml [content] sources: "${route}" must list ${source ?? 'its sources'}, so the sitemap dates it`);
  }
  return globs;
}

function svgSizes() {
  const sizes = new Map();
  for (const f of readdirSync(join(root, ASSETS)).filter((n) => n.endsWith('.svg'))) {
    const head = read(`${ASSETS}/${f}`).slice(0, 400);
    const width = /\bwidth="(\d+)"/.exec(head)?.[1];
    const height = /\bheight="(\d+)"/.exec(head)?.[1];
    if (width === undefined || height === undefined) throw new Error(`${ASSETS}/${f}: no width and height on <svg>`);
    sizes.set(`/${ASSETS}/${f}`, { width: Number(width), height: Number(height) });
  }
  return sizes;
}

function write(route, html) {
  const file = route.endsWith('/') ? join(dist, route, 'index.html') : join(dist, route);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}

const pkg = JSON.parse(read('package.json'));
const config = parseToml(read('geoharness.toml'));
const style = readFileSync(join(import.meta.dirname, 'theme.css'), 'utf8').trim();
const repoUrl = repoWebUrl(pkg.repository);
const site = {
  config, pkg, style, repoUrl, contact: CONTACT,
  name: config.site.name,
  npmUrl: `https://www.npmjs.com/package/${pkg.name}`,
  ogAlt: `${config.site.name}: ${pkg.description}`,
};
if (pkg.homepage !== `${config.site.origin}/` && pkg.homepage !== config.site.origin) {
  throw new Error(`package.json homepage ${pkg.homepage} is not geoharness.toml's site.origin ${config.site.origin}`);
}

const sources = markdownSources();
const routes = new Map(sources.map((s) => [s, routeForSource(s)]));
const sizes = svgSizes();
const render = makeRender({ resolve: makeResolver({ routes, repoUrl, assetDir: ASSETS }), imageSize: (src) => sizes.get(src) });
const page = (source) => {
  const route = routes.get(source);
  return { source, route, markdown: read(source), updated: updatedFor(sourcesFor(config, route, source)), render };
};

const [readme, ...docSources] = sources;
const docs = docSources.map((s) => docPage(site, page(s)));
const pages = [homePage(site, page(readme)), docsIndex(site, docs, updatedFor(sourcesFor(config, '/docs/'))), ...docs];

rmSync(dist, { recursive: true, force: true });
for (const p of [...pages, notFoundPage(site)]) write(p.route, renderPage(site, p));
cpSync(join(root, ASSETS), join(dist, ASSETS), { recursive: true });
const styleHash = createHash('sha256').update(style).digest('base64');
writeFileSync(join(dist, '_headers'), headersFile({ styleHash, assets: `/${ASSETS}/*` }));
console.log(`site: ${pages.length} pages from ${sources.length} markdown files into ${dist}`);
