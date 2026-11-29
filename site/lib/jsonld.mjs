// The home page's structured data. Pure. Every value comes from geoharness.toml (who is behind the
// site) or package.json (what the software is); nothing is restated here.
//
// GeoHarness injects its own entity graph only into pages that have none, so the home page, which
// carries this graph, repeats the nodes GeoHarness would write (the Person first, then WebSite and
// WebPage, with its @id conventions) and adds SoftwareSourceCode and SoftwareApplication.

/** Same convention as GeoHarness and thomaspbraun.com: the URL with its "/" and "#person". */
export function entityId(url, kind) {
  const base = url.split('#')[0];
  const withSlash = /^https?:\/\/[^/]+$/.test(base) ? `${base}/` : base;
  return `${withSlash}#${kind}`;
}

function licenseUrls(spdx) {
  const known = { MIT: 'https://opensource.org/licenses/MIT', 'Apache-2.0': 'https://www.apache.org/licenses/LICENSE-2.0' };
  return spdx.split(/\s+OR\s+/).map((id) => {
    const url = known[id];
    if (url === undefined) throw new Error(`no licence URL for SPDX id ${id}`);
    return url;
  });
}

export function homeJsonLd({ config, pkg, repoUrl, npmUrl, description, dateModified }) {
  const { site, identity } = config;
  if (identity.kind !== 'person' || identity.organization === undefined) {
    throw new Error('geoharness.toml: the vortex site names a person with an organization');
  }
  const home = `${site.origin}/`;
  const person = entityId(identity.url, 'person');
  const org = entityId(identity.organization.url, 'organization');
  const app = `${home}#software`;
  const author = { '@id': person };
  const runtime = `Node.js ${pkg.engines.node}`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Person',
        '@id': person,
        name: identity.name,
        url: identity.url,
        sameAs: identity.sameAs,
        worksFor: { '@id': org },
      },
      { '@type': 'Organization', '@id': org, name: identity.organization.name, url: identity.organization.url },
      {
        '@type': 'WebSite',
        '@id': `${home}#website`,
        name: site.name,
        url: home,
        inLanguage: site.language,
        publisher: author,
      },
      {
        '@type': 'WebPage',
        '@id': home,
        url: home,
        name: site.name,
        description,
        inLanguage: site.language,
        isPartOf: { '@id': `${home}#website` },
        about: { '@id': app },
        author,
        dateModified,
      },
      {
        '@type': 'SoftwareSourceCode',
        '@id': `${home}#source`,
        name: pkg.name,
        description: pkg.description,
        codeRepository: repoUrl,
        programmingLanguage: ['TypeScript', 'JavaScript', 'Rust', 'WebAssembly'],
        runtimePlatform: runtime,
        license: licenseUrls(pkg.license),
        version: pkg.version,
        keywords: pkg.keywords.join(', '),
        author,
        maintainer: author,
        sourceOrganization: { '@id': org },
        targetProduct: { '@id': app },
      },
      {
        '@type': 'SoftwareApplication',
        '@id': app,
        name: pkg.name,
        alternateName: site.name,
        description: pkg.description,
        url: home,
        applicationCategory: 'DeveloperApplication',
        applicationSubCategory: 'Node.js library',
        operatingSystem: runtime,
        softwareVersion: pkg.version,
        downloadUrl: npmUrl,
        license: licenseUrls(pkg.license),
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        author,
        publisher: { '@id': org },
      },
    ],
  };
}

/** JSON for a <script> element: "</" cannot close it early. */
export function scriptJson(value) {
  return JSON.stringify(value).replace(/<\//g, '<\\/');
}
