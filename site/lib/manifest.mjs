// The package facts (registry, name, version, licence, description, repository, homepage,
// keywords, runtime), read from the project's own manifest. Pure: build.mjs reads the files.
import { posix } from 'node:path';
import { parse as parseToml } from 'smol-toml';

/** The manifests a project root may hold, in the order they are reported. */
export const MANIFESTS = ['package.json', 'Cargo.toml', 'pyproject.toml'];

const REGISTRIES = {
  npm: { label: 'npm', url: (n) => `https://www.npmjs.com/package/${n}` },
  crates: { label: 'crates.io', url: (n) => `https://crates.io/crates/${n}`, apiDocs: (n) => `https://docs.rs/${n}` },
  pypi: { label: 'PyPI', url: (n) => `https://pypi.org/project/${n}/` },
};

/**
 * Which manifest describes the package: `configured` (refresh.toml `manifest`) when set,
 * otherwise the only one of MANIFESTS in `present`. None, or several with nothing configured, fail.
 */
export function chooseManifest(present, configured) {
  if (configured !== undefined) {
    if (!present.includes(configured)) throw new Error(`refresh.toml manifest: ${configured} does not exist`);
    return configured;
  }
  const roots = MANIFESTS.filter((m) => present.includes(m));
  if (roots.length === 0) throw new Error(`no package manifest: the repository root has none of ${MANIFESTS.join(', ')}`);
  if (roots.length > 1) {
    throw new Error(`several package manifests (${roots.join(', ')}): set manifest in refresh.toml to the one the site describes`);
  }
  return roots[0];
}

/** Every fact must be present; a missing one is named by its key in the manifest (`keys`). */
function need(facts, path, keys) {
  const missing = Object.entries(facts).filter(([, v]) => v === undefined || v === '' || (Array.isArray(v) && v.length === 0));
  if (missing.length > 0) throw new Error(`${path}: missing ${missing.map(([k]) => keys[k] ?? k).join(', ')}`);
  return facts;
}

function fromPackageJson(text, path) {
  const pkg = JSON.parse(text);
  const node = pkg.engines?.node;
  return need({
    registry: pkg.private === true ? 'other' : 'npm',
    name: pkg.name, version: pkg.version, license: pkg.license, description: pkg.description,
    repository: pkg.repository, homepage: pkg.homepage, keywords: pkg.keywords,
    runtime: node === undefined ? undefined : `Node.js ${node}`,
  }, path, { runtime: 'engines.node' });
}

/** A crate's [package], with `key.workspace = true` taken from the root's [workspace.package]. */
function fromCargoToml(text, path, rootText) {
  const toml = parseToml(text);
  if (toml.package === undefined) {
    throw new Error(`${path} is a virtual workspace: set manifest in refresh.toml to the published crate's Cargo.toml`);
  }
  const shared = (toml.workspace ?? (rootText === undefined ? {} : parseToml(rootText).workspace ?? {})).package ?? {};
  const field = (key) => {
    const v = toml.package[key];
    if (v?.workspace !== true) return v;
    if (shared[key] === undefined) throw new Error(`${path}: ${key}.workspace = true, but [workspace.package] has no ${key}`);
    return shared[key];
  };
  const rust = field('rust-version');
  const publish = field('publish');
  return need({
    registry: publish === false || (Array.isArray(publish) && publish.length === 0) ? 'other' : 'crates',
    name: toml.package.name, version: field('version'), license: field('license'), description: field('description'),
    repository: field('repository'), homepage: field('homepage'), keywords: field('keywords'),
    runtime: rust === undefined ? undefined : `Rust ${rust}`,
  }, path, { runtime: 'rust-version' });
}

function fromPyproject(text, path) {
  const project = parseToml(text).project;
  if (project === undefined) throw new Error(`${path}: no [project] table`);
  if (project.dynamic?.includes('version')) throw new Error(`${path}: version is dynamic; the site needs it stated`);
  const urls = Object.fromEntries(Object.entries(project.urls ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const python = project['requires-python'];
  return need({
    registry: 'pypi',
    name: project.name, version: project.version,
    license: typeof project.license === 'string' ? project.license : project.license?.text,
    description: project.description,
    repository: urls.repository ?? urls.source, homepage: urls.homepage, keywords: project.keywords,
    runtime: python === undefined ? undefined : `Python ${python}`,
  }, path, { runtime: 'requires-python', repository: 'urls.Repository', homepage: 'urls.Homepage' });
}

/**
 * The package facts from the manifest at `path` (its text). `rootCargoText` is the repository
 * root's Cargo.toml, for a member crate that inherits from [workspace.package].
 */
export function readManifest(path, text, rootCargoText) {
  const base = posix.basename(path);
  const facts = base === 'package.json' ? fromPackageJson(text, path)
    : base === 'Cargo.toml' ? fromCargoToml(text, path, rootCargoText)
      : base === 'pyproject.toml' ? fromPyproject(text, path) : undefined;
  if (facts === undefined) throw new Error(`${path}: not one of ${MANIFESTS.join(', ')}`);
  return { manifest: path, ...facts };
}

/** Where the package is published and documented; undefined for registry "other". */
export function registryLinks(pkg) {
  const r = REGISTRIES[pkg.registry];
  if (r === undefined) return undefined;
  return { label: r.label, url: r.url(pkg.name), apiDocs: r.apiDocs?.(pkg.name) };
}

/** The manifest's homepage must be the site GeoHarness deploys (with or without its "/"). */
export function checkHomepage(pkg, origin) {
  if (pkg.homepage !== `${origin}/` && pkg.homepage !== origin) {
    throw new Error(`${pkg.manifest} homepage ${pkg.homepage} is not geoharness.toml's site.origin ${origin}`);
  }
}
