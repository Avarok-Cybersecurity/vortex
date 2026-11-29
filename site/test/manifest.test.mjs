import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkHomepage, chooseManifest, readManifest, registryLinks } from '../lib/manifest.mjs';
import { packageJson } from './fixtures.mjs';

const cargo = `[package]
name = "heic-rs"
version = "0.1.5"
rust-version = "1.85"
license = "MIT OR Apache-2.0"
description = "Pure-Rust HEIC decoder"
repository = "https://github.com/o/heic-rs"
homepage = "https://heic-rs.avarok.net"
keywords = ["heic", "image"]
`;
const pyproject = `[project]
name = "fastthing"
version = "1.2.0"
description = "A faster thing"
license = "MIT OR Apache-2.0"
keywords = ["fast"]
requires-python = ">=3.10"
[project.urls]
Homepage = "https://fastthing.avarok.net"
Repository = "https://github.com/o/fastthing"
`;

test('npm: package.json gives the facts and an npmjs.com link', () => {
  const pkg = readManifest('package.json', packageJson);
  assert.deepEqual([pkg.registry, pkg.name, pkg.version, pkg.runtime], ['npm', '@avarok/vortex', '0.1.1', 'Node.js >=20']);
  assert.deepEqual(registryLinks(pkg), { label: 'npm', url: 'https://www.npmjs.com/package/@avarok/vortex', apiDocs: undefined });
});

test('crates: Cargo.toml [package] gives crates.io and docs.rs links', () => {
  const pkg = readManifest('Cargo.toml', cargo);
  assert.deepEqual([pkg.registry, pkg.name, pkg.version, pkg.runtime], ['crates', 'heic-rs', '0.1.5', 'Rust 1.85']);
  assert.deepEqual(registryLinks(pkg), {
    label: 'crates.io', url: 'https://crates.io/crates/heic-rs', apiDocs: 'https://docs.rs/heic-rs',
  });
});

test('crates: a member crate inherits key.workspace = true from the root [workspace.package]', () => {
  const root = '[workspace]\nmembers = ["crates/x"]\n[workspace.package]\nversion = "2.0.0"\nlicense = "MIT"\n';
  const member = cargo.replace('version = "0.1.5"', 'version.workspace = true').replace('license = "MIT OR Apache-2.0"', 'license = { workspace = true }');
  const pkg = readManifest('crates/x/Cargo.toml', member, root);
  assert.deepEqual([pkg.version, pkg.license], ['2.0.0', 'MIT']);
  assert.throws(() => readManifest('Cargo.toml', root), /virtual workspace: set manifest/);
});

test('crates: publish = false is registry "other", with no registry links', () => {
  const pkg = readManifest('Cargo.toml', cargo.replace('[package]\n', '[package]\npublish = false\n'));
  assert.equal(pkg.registry, 'other');
  assert.equal(registryLinks(pkg), undefined);
});

test('pypi: pyproject.toml [project] gives a pypi.org link', () => {
  const pkg = readManifest('pyproject.toml', pyproject);
  assert.deepEqual([pkg.registry, pkg.name, pkg.homepage, pkg.runtime], ['pypi', 'fastthing', 'https://fastthing.avarok.net', 'Python >=3.10']);
  assert.equal(pkg.repository, 'https://github.com/o/fastthing');
  assert.equal(registryLinks(pkg).url, 'https://pypi.org/project/fastthing/');
  assert.throws(() => readManifest('pyproject.toml', pyproject.replace('version = "1.2.0"', 'dynamic = ["version"]')), /version is dynamic/);
});

test('other: a private package.json has no registry links', () => {
  const pkg = readManifest('package.json', JSON.stringify({ ...JSON.parse(packageJson), private: true }));
  assert.equal(pkg.registry, 'other');
  assert.equal(registryLinks(pkg), undefined);
});

test('no manifest at the root is an error naming the three it looked for', () => {
  assert.throws(() => chooseManifest([], undefined), /none of package\.json, Cargo\.toml, pyproject\.toml/);
});

test('several manifests need refresh.toml manifest; a configured one must exist', () => {
  assert.equal(chooseManifest(['Cargo.toml'], undefined), 'Cargo.toml');
  assert.throws(() => chooseManifest(['package.json', 'Cargo.toml'], undefined), /set manifest in refresh\.toml/);
  assert.equal(chooseManifest(['package.json', 'Cargo.toml'], 'package.json'), 'package.json');
  assert.throws(() => chooseManifest(['package.json'], 'Cargo.toml'), /Cargo\.toml does not exist/);
});

test('a manifest missing a fact names it', () => {
  assert.throws(() => readManifest('Cargo.toml', cargo.replace(/^homepage.*\n/m, '')), /Cargo\.toml: missing homepage/);
  assert.throws(() => readManifest('Cargo.toml', cargo.replace(/^rust-version.*\n/m, '')), /Cargo\.toml: missing rust-version/);
});

test('the homepage must be geoharness.toml site.origin', () => {
  const pkg = readManifest('Cargo.toml', cargo);
  assert.doesNotThrow(() => checkHomepage(pkg, 'https://heic-rs.avarok.net'));
  assert.throws(() => checkHomepage(pkg, 'https://other.avarok.net'), /homepage https:\/\/heic-rs\.avarok\.net is not geoharness\.toml's site\.origin/);
});
