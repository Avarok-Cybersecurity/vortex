# Refreshed Software site generator

Every Refreshed Software project site (`<name>.avarok.net`) is built by this directory, copied
unchanged into the project's repository as `site/`. It turns `README.md` and the markdown under
`docs/` into static pages; GeoHarness then adds markdown twins, `llms.txt`, the sitemap and
`robots.txt`, gates the result (GEO score, Lighthouse) and deploys it. It was extracted from
vortex's generator and reproduces https://vortex.avarok.net byte for byte.

Nothing in this directory names a project. Every project-specific value comes from the package
manifest, `geoharness.toml` or `refresh.toml`, and a missing one stops the build with a message
naming it.

## Layout

| Path | What it does |
|------|--------------|
| `build.mjs` | All file, git and directory I/O; run as `node site/build.mjs` from the repository root. |
| `lib/manifest.mjs` | Detects and reads `package.json`, `Cargo.toml` or `pyproject.toml`; derives the registry links. |
| `lib/config.mjs` | Validates `refresh.toml` (required keys, unknown keys, value shapes) and fills placeholders. |
| `lib/site.mjs` | Assembles what every page needs from the three sources. |
| `lib/theme.mjs`, `theme.css` | The inline stylesheet: the `[theme]` palette, then the shared layout. |
| `lib/page.mjs`, `lib/pages.mjs` | The HTML shell (head, nav, footer) and the home, docs-index, doc and 404 pages. |
| `lib/markdown.mjs`, `lib/links.mjs` | GitHub-flavoured markdown to HTML; links written for GitHub mapped to site routes. |
| `lib/jsonld.mjs`, `lib/headers.mjs` | The home page's JSON-LD graph and the Cloudflare `_headers` file (CSP by style hash). |
| `test/` | `node --test` suites for every module in `lib/`. |

`lib/` is pure (no I/O). Every file stays at 250 lines or fewer.

## What the repository must contain

- `README.md` opening with a header block closed by a `---` line: `# name`, a bold tagline, then
  an intro paragraph (badges, images and link lines in the block are ignored).
- One or more docs directories (`refresh.toml` `docsDirs`); each `.md` file needs a `# Title` and
  a first paragraph. `docs/X.md` is served at `/docs/x/`.
- `assets/mark.svg`, `assets/mark-ondark.svg` (36×36 header mark, light and dark) and
  `assets/og-image.png` (1200×630 social card). Every SVG in `assets/` needs `width` and `height`.
- A manifest at the root: `package.json` (npm; `"private": true` is registry "other"),
  `Cargo.toml` (crates.io; `publish = false` is "other"; a member crate may inherit
  `key.workspace = true` from the root `[workspace.package]`) or `pyproject.toml` (PyPI,
  `[project]` with a static `version`). It must state name, version, licence (SPDX, `MIT` and/or
  `Apache-2.0`), description, a GitHub https repository, homepage, keywords and the runtime
  (`engines.node`, `rust-version` or `requires-python`). Its homepage must equal
  `geoharness.toml` `site.origin`. With several manifests at the root, set `refresh.toml` `manifest`.
- `geoharness.toml` (GeoHarness's own config; this generator reads `[site]`, `[identity]`, which
  must be a person with an organization, and `[content.sources]`, which must give every page a
  route so it can be dated from git) and `refresh.toml`, both at the root.
- Full git history: each page shows the newest commit date of its sources.

Registry links follow from the manifest: `https://www.npmjs.com/package/<name>`,
`https://crates.io/crates/<name>` plus `https://docs.rs/<name>` for crates, or
`https://pypi.org/project/<name>/`. They appear in the home page's link row, in the footer and as
the JSON-LD `downloadUrl`; for registry "other" the repository is the download URL.

## refresh.toml

GeoHarness rejects unknown keys and tables in `geoharness.toml` (`config.unknown_key`; its config
is `deny_unknown_fields` all the way down), so this generator's settings sit beside it in
`refresh.toml`. Every key is required except `manifest`; unknown keys are errors.

| Key | Meaning |
|-----|---------|
| `manifest` | Optional path of the manifest to describe, when the root has several (or a workspace member). |
| `contact` | The footer's Contact address. |
| `docsDirs` | Directories whose `*.md` files are pages: `docs` or under `docs/`. |
| `docsDescription` | Meta description of `/docs/`. Placeholders `{name}`, `{replaces.name}`, `{replaces.version}`, `{replaces.license}`. |
| `[replaces]` | `name`, `version`, `license` of the package this project replaces. |
| `[software]` | `programmingLanguage` (array) and `applicationSubCategory` for the JSON-LD. |
| `[theme.light]`, `[theme.dark]` | All ten tokens: `bg fg muted line panel link accent g1 g2 code`. Each `bg` is also the scheme's `theme-color`. |
| `[[nav]]` | `label`, `href` for the header nav. `href` placeholders `{repo}`, `{registry}`, `{apiDocs}` (crates only). |
| `[[homeLinks]]` | Extra links in the home page's link row; may be `homeLinks = []`. Same placeholders. |

One example (a crate); `../refresh.toml.example` is vortex's complete file:

```toml
contact = "contact@avarok.net"
docsDirs = ["docs"]
docsDescription = "The {name} documentation: how it replaces {replaces.name} {replaces.version}."

[replaces]
name = "libfoo"
version = "1.0.0"
license = "GPL-3.0-only"

[software]
programmingLanguage = ["Rust"]
applicationSubCategory = "Rust library"

[theme.light]
bg = "#ffffff"
fg = "#0f172a"
muted = "#475569"
line = "#e2e8f0"
panel = "#f8fafc"
link = "#3730a3"
accent = "#0e7490"
g1 = "#4338ca"
g2 = "#0e7490"
code = "#f1f5f9"

[theme.dark]
bg = "#0b1120"
fg = "#e2e8f0"
muted = "#a3b1c6"
line = "#1e293b"
panel = "#111a2e"
link = "#a5b4fc"
accent = "#67e8f9"
g1 = "#a5b4fc"
g2 = "#67e8f9"
code = "#172036"

[[nav]]
label = "Docs"
href = "/docs/"
[[nav]]
label = "crates.io"
href = "{registry}"
[[nav]]
label = "API"
href = "{apiDocs}"

[[homeLinks]]
label = "Design notes"
href = "/docs/design/"
```

## How GeoHarness runs it

`.github/workflows/site.yml` (from `../site.yml.example`) installs the generator and runs its
tests, then hands the build to GeoHarness with the command adapter:

```yaml
- run: npm ci --prefix site --no-audit --no-fund --ignore-scripts
- run: npm test --prefix site
- uses: Avarok-Cybersecurity/geoharness@86bf84fa5902d2837409bfbc1f659d4bfdbc5303
  with:
    site-path: .
    adapter: command
    build-command: node site/build.mjs
    output-dir: site/dist
```

Checkout needs `fetch-depth: 0`: pages are dated from git, and a shallow clone fails the build.

## Copying it into a new repository

1. Copy this directory to `<repo>/site/` (without `node_modules/` or `dist/`), and add
   `site/dist/` and `site/node_modules/` to `.gitignore`.
2. Copy `../geoharness.toml.example` to `<repo>/geoharness.toml` and `../refresh.toml.example` to
   `<repo>/refresh.toml`; replace the `{{…}}` placeholders and vortex's values, and list one
   `[content.sources]` route per markdown page.
3. Copy `../site.yml.example` to `<repo>/.github/workflows/site.yml`, replacing `{{NAME}}` and
   `{{HOST}}`.
4. Set the manifest's homepage to the site origin, and add the three assets.
5. `npm ci --prefix site && npm test --prefix site && node site/build.mjs`, then open
   `site/dist/index.html`.

Change the generator here, in the skill's template, and copy it out again; a project that edits
its own `site/` stops matching every other site.
