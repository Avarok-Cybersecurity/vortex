// Everything a page needs to know about the site, derived from geoharness.toml, refresh.toml and
// the manifest. Pure: build.mjs reads the files and hands their parsed contents here.
import { fillTemplate } from './config.mjs';
import { checkHomepage, registryLinks } from './manifest.mjs';
import { repoWebUrl } from './links.mjs';
import { themeCss } from './theme.mjs';

/**
 * `config` is geoharness.toml, `refresh` the validated refresh.toml, `pkg` the manifest facts
 * (readManifest) and `layout` theme.css.
 */
export function makeSite({ config, refresh, pkg, layout }) {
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
  return {
    config, pkg, repoUrl, registry,
    name: config.site.name,
    contact: refresh.contact,
    replaces: refresh.replaces,
    software: refresh.software,
    nav: links(refresh.nav, 'nav'),
    homeLinks: links(refresh.homeLinks, 'homeLinks'),
    docsDescription: fillTemplate(refresh.docsDescription, text, 'docsDescription'),
    // The browser chrome matches the page background of each scheme.
    themeColor: { light: refresh.theme.light.bg, dark: refresh.theme.dark.bg },
    style: themeCss({ host: new URL(config.site.origin).host, theme: refresh.theme, layout }),
    ogAlt: `${config.site.name}: ${pkg.description}`,
  };
}
