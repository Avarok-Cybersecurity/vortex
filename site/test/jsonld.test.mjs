import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { entityId, homeJsonLd, scriptJson } from '../lib/jsonld.mjs';

// The real inputs, so the test sees what the site ships.
const root = join(import.meta.dirname, '..', '..');
const config = parse(readFileSync(join(root, 'geoharness.toml'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const ld = homeJsonLd({
  config, pkg, repoUrl: 'https://github.com/Avarok-Cybersecurity/vortex', npmUrl: 'https://www.npmjs.com/package/@avarok/vortex',
  description: 'd', dateModified: '2026-11-28',
});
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
  assert.deepEqual(person.sameAs, ['https://github.com/tbraun96']);
  assert.equal(person.worksFor['@id'], 'https://avarok.net/#organization');
  assert.equal(byType('Organization').name, 'Avarok');
});

test('the software is described from package.json', () => {
  const code = byType('SoftwareSourceCode');
  const app = byType('SoftwareApplication');
  assert.equal(code.name, '@avarok/vortex');
  assert.equal(code.version, pkg.version);
  assert.equal(code.codeRepository, 'https://github.com/Avarok-Cybersecurity/vortex');
  assert.deepEqual(code.license, ['https://opensource.org/licenses/MIT', 'https://www.apache.org/licenses/LICENSE-2.0']);
  assert.equal(code.author['@id'], 'https://thomaspbraun.com/#person');
  assert.equal(app.softwareVersion, pkg.version);
  assert.equal(app.downloadUrl, 'https://www.npmjs.com/package/@avarok/vortex');
  assert.equal(byType('WebSite').url, 'https://vortex.avarok.net/');
});

test('an unknown licence id is an error rather than a missing URL', () => {
  assert.throws(() => homeJsonLd({ config, pkg: { ...pkg, license: 'BSD-3-Clause' }, repoUrl: '', npmUrl: '', description: '', dateModified: '' }), /no licence URL/);
});

test('JSON in a script element cannot end it', () => {
  assert.equal(scriptJson({ a: '</script>' }), '{"a":"<\\/script>"}');
});
