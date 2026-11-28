// Where a link written for GitHub (README.md and docs/ are read there first) points on the site.
// Pure: no file or network access.
import { posix } from 'node:path';

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** The site route of a markdown source: README.md is the home page, docs/X.md is /docs/x/. */
export function routeForSource(source) {
  if (source === 'README.md') return '/';
  if (!source.startsWith('docs/') || !source.endsWith('.md')) {
    throw new Error(`no route rule for ${source}: only README.md and docs/**/*.md are pages`);
  }
  return `/${source.slice(0, -'.md'.length).toLowerCase()}/`;
}

/** "git+https://github.com/o/r.git" → "https://github.com/o/r". */
export function repoWebUrl(repository) {
  const url = typeof repository === 'string' ? repository : repository?.url;
  const m = typeof url === 'string' ? /^(?:git\+)?(https:\/\/github\.com\/[^/]+\/[^/]+?)(?:\.git)?$/.exec(url) : null;
  if (m === null) throw new Error(`package.json repository is not a GitHub https URL: ${JSON.stringify(repository)}`);
  return m[1];
}

/**
 * A resolver for hrefs and image sources found in `from` (a repository path):
 * a page source becomes its route, a file under assets/ is served by the site, any other
 * repository file links to GitHub (blob/HEAD follows the default branch), absolute URLs and
 * fragments are kept.
 */
export function makeResolver({ routes, repoUrl, assetDir }) {
  return function resolve(href, from) {
    if (href === '' || href.startsWith('#') || href.startsWith('//') || SCHEME.test(href) || href.startsWith('/')) {
      return href;
    }
    const cut = href.search(/[?#]/);
    const path = cut === -1 ? href : href.slice(0, cut);
    const suffix = cut === -1 ? '' : href.slice(cut);
    const target = posix.normalize(posix.join(posix.dirname(from), path));
    if (target === '..' || target.startsWith('../')) {
      throw new Error(`${from}: link ${href} leaves the repository`);
    }
    const route = routes.get(target);
    if (route !== undefined) return route + suffix;
    if (target === assetDir || target.startsWith(`${assetDir}/`)) return `/${target}${suffix}`;
    return `${repoUrl}/blob/HEAD/${target}${suffix}`;
  };
}
