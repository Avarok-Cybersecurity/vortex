import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entityId, homeJsonLd, scriptJson } from '../lib/jsonld.mjs';
import { readManifest } from '../lib/manifest.mjs';
import { geoharness as config, packageJson, refresh } from './fixtures.mjs';

const pkg = readManifest('package.json', packageJson);
const args = {
  config, pkg, software: refresh().software, repoUrl: 'https://github.com/Avarok-Cybersecurity/vortex',
  downloadUrl: 'https://www.npmjs.com/package/@avarok/vortex', description: 'd', dateModified: '2026-11-28',
};
const ld = homeJsonLd(args);
const byType = (t) => ld['@graph'].find((n) => n['@type'] === t);

test('ids follow the GeoHarness and thomaspbraun.com convention', () => {
  assert.equal(entityId('https://thomaspbraun.com', 'person'), 'https://thomaspbraun.com/#person');
  assert.equal(entityId('https://avarok.net/', 'organization'), 'https://avarok.net/#organization');
});

test('the first entity node is the author, with sameAs, working for Avarok', () => {
  const person = ld['@graph'][0];
  assert.equal(person['@type'], 'Person');
  assert.equal(person.name, 'Thomas Braun');
  assert.equal(person.url, 'https://thomaspbraun.com');
  assert.deepEqual(person.sameAs, ['https://github.com/tbraun96', 'https://x.com/tbraun96']);
  assert.equal(person.worksFor['@id'], 'https://avarok.net/#organization');
  assert.equal(byType('Organization').name, 'Avarok');
});

test('the author\'s X profile is in the Person sameAs, from geoharness.toml [identity]', () => {
  assert.ok(ld['@graph'][0].sameAs.includes('https://x.com/tbraun96'));
});

test('the software is described from the manifest and refresh.toml [software]', () => {
  const code = byType('SoftwareSourceCode');
  const app = byType('SoftwareApplication');
  assert.equal(code.name, '@avarok/vortex');
  assert.equal(code.version, '0.1.1');
  assert.equal(code.codeRepository, 'https://github.com/Avarok-Cybersecurity/vortex');
  assert.deepEqual(code.license, ['https://opensource.org/licenses/MIT', 'https://www.apache.org/licenses/LICENSE-2.0']);
  assert.deepEqual(code.programmingLanguage, ['TypeScript', 'Rust']);
  assert.equal(code.runtimePlatform, 'Node.js >=20');
  assert.equal(code.keywords, 'piscina, worker-threads');
  assert.equal(code.author['@id'], 'https://thomaspbraun.com/#person');
  assert.equal(app.softwareVersion, '0.1.1');
  assert.equal(app.applicationSubCategory, 'Node.js library');
  assert.equal(app.downloadUrl, 'https://www.npmjs.com/package/@avarok/vortex');
  assert.equal(byType('WebSite').url, 'https://vortex.avarok.net/');
});

test('an unknown licence id is an error rather than a missing URL', () => {
  assert.throws(() => homeJsonLd({ ...args, pkg: { ...pkg, license: 'BSD-3-Clause' } }), /no licence URL/);
});

test('an identity that is not a person with an organization is an error', () => {
  const org = { ...config, identity: { ...config.identity, kind: 'organization' } };
  assert.throws(() => homeJsonLd({ ...args, config: org }), /\[identity\]/);
});

test('JSON in a script element cannot end it', () => {
  assert.equal(scriptJson({ a: '</script>' }), '{"a":"<\\/script>"}');
});
