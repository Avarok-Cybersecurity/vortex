// Builds a Refreshed Software project site into site/dist from README.md, the markdown under
// refresh.toml's docsDirs, the package manifest (package.json, Cargo.toml or pyproject.toml),
// geoharness.toml and refresh.toml, so the site cannot say anything the repository does not.
// GeoHarness runs it (adapter "command": node site/build.mjs) and then adds markdown twins,
// llms.txt, the sitemap and robots.txt. This file does the I/O; everything it decides is in lib/.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { validateRefresh } from './lib/config.mjs';
import { MANIFESTS, chooseManifest, readManifest } from './lib/manifest.mjs';
import { makeResolver, routeForSource } from './lib/links.mjs';
import { makeSite } from './lib/site.mjs';
import { docPage, docsIndex, docsPages, homePage, makeRender, notFoundPage } from './lib/pages.mjs';
import { renderPage } from './lib/page.mjs';
import { headersFile } from './lib/headers.mjs';
import { FONTS, FONT_DIR, latinFace, licenceFile } from './lib/fonts.mjs';
import { benchFiles } from './lib/bench.mjs';
import { servedAssets } from './lib/assets.mjs';
import { NO_ADDON, validateAddon } from './lib/addon.mjs';
import { pathToFileURL } from 'node:url';
import { themeScript } from './lib/themescript.mjs';

const root = join(import.meta.dirname, '..');
const dist = join(import.meta.dirname, 'dist');
const ASSETS = 'assets';
// Every page links these: the header mark (light and dark) and the social card.
const REQUIRED_ASSETS = ['mark.svg', 'mark-ondark.svg', 'og-image.png'];

const read = (path) => {
  if (!existsSync(join(root, path))) throw new Error(`${path}: missing at the repository root (see site/README.md)`);
  return readFileSync(join(root, path), 'utf8');
};

function markdownSources(docsDirs) {
  const inDir = (dir) => readdirSync(join(root, dir)).filter((f) => f.endsWith('.md')).sort().map((f) => `${dir}/${f}`);
  return ['README.md', ...docsDirs.flatMap(inDir)];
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

function loadPackage(configured) {
  const present = [...MANIFESTS, ...(configured === undefined ? [] : [configured])].filter((m) => existsSync(join(root, m)));
  const manifest = chooseManifest(present, configured);
  const rootCargo = manifest !== 'Cargo.toml' && existsSync(join(root, 'Cargo.toml')) ? read('Cargo.toml') : undefined;
  return readManifest(manifest, read(manifest), rootCargo);
}

/** Each font package's latin face (from its own wght.css), with the package directory to copy from. */
function loadFaces() {
  return FONTS.map((f) => {
    const dir = join(import.meta.dirname, 'node_modules', f.pkg);
    const css = join(dir, 'wght.css');
    if (!existsSync(css)) throw new Error(`${f.pkg}: not installed; run npm ci --prefix site (it is a devDependency)`);
    return { ...f, dir, ...latinFace(f.pkg, readFileSync(css, 'utf8')) };
  });
}

function copyFonts(faces) {
  mkdirSync(join(dist, FONT_DIR), { recursive: true });
  for (const f of faces) {
    cpSync(join(f.dir, 'files', f.file), join(dist, FONT_DIR, f.file));
    cpSync(join(f.dir, 'LICENSE'), join(dist, FONT_DIR, licenceFile(f.pkg)));
  }
}

const config = parseToml(read('geoharness.toml'));
const refresh = validateRefresh(parseToml(read('refresh.toml')));
for (const f of REQUIRED_ASSETS) read(`${ASSETS}/${f}`);
const layout = readFileSync(join(import.meta.dirname, 'theme.css'), 'utf8');
const faces = loadFaces();
const data = Object.fromEntries(benchFiles(refresh).map((f) => [f, read(f)]));
const pkg = loadPackage(refresh.manifest);
// The project's add-on (refresh.toml addon): its own module, run with the repository root.
const addon = refresh.addon === undefined ? NO_ADDON : validateAddon(
  await (await import(pathToFileURL(join(root, refresh.addon)).href)).default({ root, config, refresh, pkg }), refresh.addon);
const site = makeSite({ config, refresh, pkg, layout, faces, data, addon });

const sources = markdownSources(refresh.docsDirs);
const routes = new Map(sources.map((s) => [s, routeForSource(s)]));
const sizes = svgSizes();
const render = makeRender({ resolve: makeResolver({ routes, repoUrl: site.repoUrl, assetDir: ASSETS }), imageSize: (src) => sizes.get(src) });
const page = (source) => {
  const route = routes.get(source);
  return { source, route, markdown: read(source), updated: updatedFor(sourcesFor(config, route, source)), render };
};

const [readme, ...docSources] = sources;
const docs = docSources.map((s) => docPage(site, page(s)));
const index = docsIndex(site, docs, updatedFor(sourcesFor(config, '/docs/')));
const pages = [homePage(site, page(readme)), ...docsPages(site, index, docs)];

rmSync(dist, { recursive: true, force: true });
for (const p of [...pages, notFoundPage(site)]) write(p.route, renderPage(site, p));
const assetFiles = readdirSync(join(root, ASSETS), { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile()).map((e) => relative(join(root, ASSETS), join(e.parentPath, e.name)).split(sep).join('/'));
for (const f of servedAssets(assetFiles)) {
  mkdirSync(dirname(join(dist, ASSETS, f)), { recursive: true });
  cpSync(join(root, ASSETS, f), join(dist, ASSETS, f));
}
copyFonts(faces);
for (const [to, from] of Object.entries(addon.files)) {
  if (!existsSync(join(root, from))) throw new Error(`${refresh.addon}: files["${to}"]: ${from} does not exist`);
  mkdirSync(dirname(join(dist, to)), { recursive: true });
  cpSync(join(root, from), join(dist, to));
}
const sha256 = (text) => createHash('sha256').update(text).digest('base64');
writeFileSync(join(dist, '_headers'), headersFile({
  styleHash: sha256(site.style), scriptHashes: [themeScript(), ...(addon.script === '' ? [] : [addon.script])].map(sha256),
  csp: addon.csp, cached: [`/${ASSETS}/*`, `/${FONT_DIR}/*`],
}));
console.log(`site: ${pages.length} pages from ${sources.length} markdown files into ${dist}`);
