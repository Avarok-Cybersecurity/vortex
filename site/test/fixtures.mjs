// Inputs shaped like a real project's, shared by the tests. vortex's values, so a test reads as
// the site that ships; nothing here is imported by build.mjs or lib/.
import { THEME_TOKENS } from '../lib/config.mjs';

export const geoharness = {
  site: { origin: 'https://vortex.avarok.net', name: 'vortex', language: 'en' },
  identity: {
    kind: 'person', name: 'Thomas Braun', url: 'https://thomaspbraun.com', sameAs: ['https://github.com/tbraun96'],
    organization: { name: 'Avarok', url: 'https://avarok.net' },
  },
};

const palette = (seed) => Object.fromEntries(THEME_TOKENS.map((t, i) => [t, `#${seed}${String(i).padStart(4, '0')}`]));

/** A complete, valid refresh.toml (parsed). Tests clone it and break one key. */
export function refresh() {
  return {
    manifest: 'package.json',
    contact: 'contact@avarok.net',
    docsDirs: ['docs', 'docs/design'],
    docsDescription: 'The {name} documentation: compatibility with {replaces.name} {replaces.version}.',
    replaces: { name: 'piscina', version: '5.3.2', license: 'MIT' },
    software: { programmingLanguage: ['TypeScript', 'Rust'], applicationSubCategory: 'Node.js library' },
    theme: { light: palette('ff'), dark: palette('0b') },
    nav: [{ label: 'Docs', href: '/docs/' }, { label: 'GitHub', href: '{repo}' }, { label: 'npm', href: '{registry}' }],
    homeLinks: [{ label: 'Design notes', href: '/docs/design/' }],
  };
}

export const packageJson = JSON.stringify({
  name: '@avarok/vortex', version: '0.1.1', license: 'MIT OR Apache-2.0',
  description: 'Drop-in replacement for piscina 5.3.2', homepage: 'https://vortex.avarok.net',
  repository: { type: 'git', url: 'git+https://github.com/Avarok-Cybersecurity/vortex.git' },
  keywords: ['piscina', 'worker-threads'], engines: { node: '>=20' },
});
