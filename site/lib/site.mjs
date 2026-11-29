// Everything a page needs to know about the site, derived from geoharness.toml, refresh.toml, the
// manifest and the benchmark data. Pure: build.mjs reads the files and hands their contents here.
import { fillTemplate } from './config.mjs';
import { checkHomepage, registryLinks } from './manifest.mjs';
import { repoWebUrl } from './links.mjs';
import { themeCss } from './theme.mjs';
import { makePalette } from './palette.mjs';
import { assertContrast } from './contrast.mjs';
import { deriveChart, deriveStat } from './bench.mjs';
import { chartCss } from './home.mjs';

// How each registry installs a package; registry "other" names its command in refresh.toml.
const INSTALL = { npm: (n) => `npm i ${n}`, crates: (n) => `cargo add ${n}`, pypi: (n) => `pip install ${n}` };

/** The install command: derived from the registry, or refresh.toml installCommand for "other" only. */
export function installCommand(pkg, configured) {
  const derive = INSTALL[pkg.registry];
  if (derive === undefined && configured === undefined) {
    throw new Error(`refresh.toml installCommand: required, registry "${pkg.registry}" has no standard install command`);
  }
  if (derive !== undefined && configured !== undefined) {
    throw new Error(`refresh.toml installCommand: remove it; ${pkg.registry} packages derive "${derive(pkg.name)}" from the manifest`);
  }
  return derive === undefined ? configured : derive(pkg.name);
}

/** The author's X profile, from geoharness.toml [identity] sameAs (the one list of the author's links). */
export function authorX(identity) {
  const x = (identity.sameAs ?? []).find((u) => /^https:\/\/x\.com\/[A-Za-z0-9_]+$/.test(u));
  if (x === undefined) throw new Error('geoharness.toml [identity] sameAs: must list the author\'s X profile (https://x.com/<handle>)');
  return x;
}

/**
 * `config` is geoharness.toml, `refresh` the validated refresh.toml, `pkg` the manifest facts
 * (readManifest), `layout` theme.css, `faces` the font faces (lib/fonts.mjs) and `data` the text
 * of every benchmark file refresh.toml names, by path. `addon` is the add-on's checked result
 * (lib/addon.mjs), NO_ADDON when refresh.toml names none.
 */
export function makeSite({ config, refresh, pkg, layout, faces, data, addon }) {
  checkHomepage(pkg, config.site.origin);
  const repoUrl = repoWebUrl(pkg.repository);
  const registry = registryLinks(pkg);
  const urls = { repo: repoUrl, registry: registry?.url, apiDocs: registry?.apiDocs };
  const links = (list, where) => list.map(({ label, href }, i) => ({ label, href: fillTemplate(href, urls, `${where}[${i}].href`) }));
  const text = {
    name: config.site.name,
    'replaces.name': refresh.replaces.name,
    'replaces.version': refresh.replaces.version,
    'replaces.license': refresh.replaces.license,
  };
  const palette = makePalette(refresh.accent);
  assertContrast(palette);
  const chart = deriveChart(refresh.bench, data, 'refresh.toml bench');
  return {
    config, pkg, repoUrl, registry,
    name: config.site.name,
    contact: refresh.contact,
    docsDirs: refresh.docsDirs,
    replaces: refresh.replaces,
    software: refresh.software,
    authorX: authorX(config.identity),
    nav: links(refresh.nav, 'nav'),
    docsDescription: fillTemplate(refresh.docsDescription, text, 'docsDescription'),
    install: installCommand(pkg, refresh.installCommand),
    hero: { ...refresh.hero, actions: links(refresh.hero.actions, 'hero.actions') },
    stats: refresh.stats.map((s, i) => deriveStat(s, data, `refresh.toml stats[${i}]`)),
    chart,
    homeCards: refresh.homeCards,
    // The browser chrome matches the page background of each scheme.
    themeColor: { light: palette.light.bg, dark: palette.dark.bg },
    faces,
    addon,
    style: `${themeCss({ host: new URL(config.site.origin).host, palette, faces, layout })}\n${chartCss(chart)}${addon.css === '' ? '' : `\n${addon.css}`}`,
    ogAlt: `${config.site.name}: ${pkg.description}`,
  };
}
