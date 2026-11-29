# Refreshed Software site generator

Every Refreshed Software project site (`<name>.avarok.net`) is built by this directory, copied
unchanged into the project's repository as `site/`. It turns `README.md`, the markdown under
`docs/` and the project's committed benchmark results into static pages in the **glass theme**;
GeoHarness then adds markdown twins, `llms.txt`, the sitemap and `robots.txt`, gates the result
(GEO score, Lighthouse 100 in all four categories) and deploys it.

Nothing in this directory names a project. Every project-specific value comes from the package
manifest, `geoharness.toml`, `refresh.toml` or a data file the repository commits, and a missing
one stops the build with a message naming it.

## The glass theme

Glass panels (translucent, `backdrop-filter` blur, an inset highlight) over soft purple orbs, in
Avarok's purples #6E59A5 and #9B87F5 on #0c0a18 (dark) or #f5f3fc (light). Space Grotesk headings,
Inter body text, JetBrains Mono code, all self-hosted. Every page has a glass header (mark, name,
version chip, nav, a light / system / dark control) and a glass footer.

- **Home:** a hero (chips, headline, lede, one or two buttons) beside an install card (copy button
  and the migration diff), three stat cards, a benchmark bar chart, then README.md's sections as
  glass panels, the two named in `homeCards` side by side at the end.
- **Docs:** a sidebar of every document grouped by directory, the article panel with breadcrumb
  and meta chips (`package@version`, Updated date, reading time, "View as markdown", which links
  GeoHarness's twin), and "On this page" from the article's `##` headings.
- **Phone (≤ 720 px):** everything stacks; the nav and theme control move into a menu button.

**The project's accent** is the one colour it brings: `refresh.toml [accent]` `light` and `dark`
(vortex: `#08745a` / `#3fd6a8`). The rest of the palette is `lib/palette.mjs`, shared by every
site. The build measures contrast numerically (`lib/contrast.mjs`): body text at least 7:1,
everything else at least 4.5:1, the accent at least 4.5:1 on the page, panels and code boxes, in
both themes, against the page under each orb at full strength and a glass panel over that. A
failing pair stops the build with its ratio.

**Theme switching.** With no stored choice the palette follows `prefers-color-scheme`. A tiny
inline head script (`lib/themescript.mjs`) applies a stored choice (`localStorage`, every access
in try/catch) before first paint, and wires the three `<button aria-pressed>` controls; the CSP
admits it by sha256 hash, as it admits the stylesheet, never `'unsafe-inline'`. Without script
the page still follows the OS, and the control and copy button are hidden.

**Fonts** are the latin-subset variable woff2 files of `@fontsource-variable/inter`,
`space-grotesk` and `jetbrains-mono`, pinned as devDependencies. The build reads each package's
`wght.css`, copies the file and the package's OFL `LICENSE` into `dist/fonts/` (as
`<name>-OFL.txt`), writes `font-display: swap` faces, and preloads Inter and Space Grotesk on every
page and JetBrains Mono on pages with code. No request leaves the site. Each family also gets a
metric-matched local fallback (`"Inter fallback"`: Arial / Liberation Sans / Arimo resized with
`size-adjust` and ascent/descent overrides; Courier New / Liberation Mono for code), placed right
after it in the `--font-body` / `--font-head` / `--font-code` stacks that `theme.css` uses. When a
font arrives after first paint, the swap then moves no text (the Lighthouse layout-shift metric);
without them a late Inter swap re-wrapped every paragraph. The values are measured from the pinned
5.3.0 files (`FONT_VERSION`); a test fails if the installed version changes, and they must be
re-measured with it. On phones the docs meta chips stack one per line, so no wrap point depends
on exact glyph widths.

**Reduced transparency / motion:** panels turn solid and the orbs go; no animation runs.

## Layout

| Path | What it does |
|------|--------------|
| `build.mjs` | All file, git, font and directory I/O; run as `node site/build.mjs` from the repository root. |
| `lib/manifest.mjs` | Detects and reads `package.json`, `Cargo.toml` or `pyproject.toml`; derives the registry links. |
| `lib/config.mjs` | Validates `refresh.toml` (required keys, unknown keys, value shapes) and fills placeholders. |
| `lib/site.mjs` | Assembles what every page needs; derives the install command; finds the author's X profile. |
| `lib/palette.mjs`, `lib/contrast.mjs` | The glass palette with the project's accent, and the numeric contrast gate. |
| `lib/theme.mjs`, `theme.css` | The inline stylesheet: palette, font faces, then the shared layout. |
| `lib/fonts.mjs` | Which font packages ship, their latin face, `@font-face` rules and preloads. |
| `lib/themescript.mjs` | The one inline script: theme before paint, the theme control, the copy button. |
| `lib/bench.mjs` | Stats and chart rows derived from committed JSON Lines benchmark results. |
| `lib/page.mjs` | The HTML shell: head, glass header with nav and theme control, footer. |
| `lib/home.mjs`, `lib/docs.mjs`, `lib/toc.mjs` | Home parts; docs sidebar, breadcrumb, meta chips; "On this page" and reading time. |
| `lib/pages.mjs`, `lib/frontmatter.mjs` | The home, docs-index, doc and 404 pages; docs front matter. |
| `lib/addon.mjs`, `lib/assets.mjs` | The add-on hook's contract; which files under `assets/` are served. |
| `lib/markdown.mjs`, `lib/links.mjs` | GitHub-flavoured markdown to HTML; links written for GitHub mapped to site routes. |
| `lib/jsonld.mjs`, `lib/headers.mjs` | The home page's JSON-LD graph and the `_headers` file (CSP by script and style hash). |
| `test/` | `node --test` suites for every module in `lib/`. |

`lib/` is pure (no I/O). Every file stays at 250 lines or fewer.

## What the repository must contain

- `README.md` opening with a header block closed by a `---` line: `# name`, a bold tagline, then
  an intro paragraph. Its `##` sections become the home page's panels; at least one ```` ```diff ````
  block holds the migration the install card shows.
- One or more docs directories (`refresh.toml` `docsDirs`); each `.md` file needs a `# Title` and
  a first paragraph. `docs/X.md` is served at `/docs/x/`. A docs file may open with front matter
  (`---` block of `key: value` lines): `title` and `description` replace the page's <title> and
  meta description; `date`, `published`, `tags`, `canonical_url`, `cover_image`, `series` and
  `author` are accepted for syndication tools and ignored; any other key is an error
  (`lib/frontmatter.mjs`).
- `assets/mark.svg`, `assets/mark-ondark.svg` (36×36 header mark, light and dark) and
  `assets/og-image.png` (1200×630 social card). Every SVG in `assets/` needs `width` and `height`.
  Only web media in `assets/` is served (`lib/assets.mjs`: svg, png, jpg, webp, avif, gif, ico,
  mp4, webm); sources kept beside them, such as `og-image.html`, stay in the repository.
- Benchmark results as JSON Lines (one object per measurement, e.g. vortex's
  `bench/results/cores-t4.jsonl`), named in `refresh.toml [bench]` and `[[stats]]`.
- A manifest at the root: `package.json` (npm; `"private": true` is registry "other"),
  `Cargo.toml` (crates.io; `publish = false` is "other") or `pyproject.toml` (PyPI). It must state
  name, version, licence (SPDX, `MIT` and/or `Apache-2.0`), description, a GitHub https repository,
  homepage, keywords and the runtime. Its homepage must equal `geoharness.toml` `site.origin`.
- `geoharness.toml`: this generator reads `[site]`, `[identity]` (a person with an organization;
  its `sameAs` must include the author's `https://x.com/<handle>`, which becomes the footer's
  `rel="me"` X link and stays in the JSON-LD Person) and `[content.sources]`; and `refresh.toml`.
- Full git history: each page shows the newest commit date of its sources.

## refresh.toml

GeoHarness rejects unknown keys in `geoharness.toml`, so this generator's settings sit beside it.
Every key is required except `manifest`, `installCommand` and `addon`; unknown keys are errors, and every
failure names its dotted path. `../refresh.toml.example` is vortex's complete, commented file.

| Key | Meaning |
|-----|---------|
| `manifest` | Optional path of the manifest to describe, when the root has several. |
| `installCommand` | Only for registry "other" (an error otherwise): npm, crates.io and PyPI derive `npm i`, `cargo add`, `pip install`. |
| `contact` | The footer's Contact address. |
| `docsDirs` | Directories whose `*.md` files are pages: `docs` or under `docs/`. Each forms a sidebar group. |
| `docsDescription` | Meta description of `/docs/`. Placeholders `{name}`, `{replaces.name}`, `{replaces.version}`, `{replaces.license}`. |
| `homeCards` | README `##` headings, as written, shown side by side as cards. |
| `addon` | Optional repository path of an add-on module (below), e.g. a live demo. |
| `[replaces]` | `name`, `version`, `license` of the package this project replaces. |
| `[software]` | `programmingLanguage` (array) and `applicationSubCategory` for the JSON-LD. |
| `[accent]` | `light`, `dark`: the project's accent, contrast-checked. |
| `[hero]` | `headline`, `lede` (placeholders `{replaces.name}`, emphasised, and `{stat1}`…`{stat3}`); `actions`: 1–2 `{ label, href }`; `migration`: code lines, `- `/`+ ` lines must appear in a README diff block. |
| `[[stats]]` | Exactly three: `label`, `sub`, and one of `value` (a fact no data file holds) or `from` (derived). |
| `[bench]` | The chart: a selection plus `title`, `caption`, `unit`, `rows` (2–12 `{ match, label, ours }`). |
| `[[nav]]` | `label`, `href` for the header nav. `href` placeholders `{repo}`, `{registry}`, `{apiDocs}`. |

A **selection** (`[bench]`, a stat's `from`) is `file` (a repository path), `key` (the field that
names an implementation), `where` (fields every record must equal, e.g. `{ workload = "echo",
threads = 4, valid = true }`) and `metric`; a value is the median of `metric` over one `key`
group. A stat's `from` adds `ours`, `theirs` and `better` (`"higher"` or `"lower"`): the value is
the speed-up shown as "5.2×", and `{ours}`/`{theirs}` in `sub` are the two medians in the README
number format (686k, 4.4). The chart's `caption` may use `{runs}` (repetitions per row) and any
field with one value across the chart's records (`{cpu}`, `{node}`).

**Why derived, not typed:** a speed-up typed into refresh.toml goes stale the day the benchmark
is re-run; read from the committed results it cannot. Only a fact no data file holds (vortex's
"0 fail on piscina's suite") is written as `value`, and the headline uses `{stat1}` so it changes
with the data.

## Add-ons (a live demo)

A page add-on, such as the live comparison `references/live-demo.md` asks for, is a module in the
project's repository named by `refresh.toml` `addon = "demo/addon.mjs"`, never an edit to `site/`
and never a wrapper around `build.mjs`. Its default export gets `{ root, config, refresh, pkg }`
(the repository root, geoharness.toml, refresh.toml and the manifest), may do its own I/O, and
returns every one of these keys (`lib/addon.mjs` rejects a missing or unknown one):

```js
export default async function addon({ root, pkg }) {
  return {
    css: '.live { … }',                    // joins every page's one inline stylesheet (one hash)
    home: { afterStats: '<section …>', endOfMain: '<dialog …>' }, // home page, inside <main>
    script: "import('/demo/boot.mjs');",   // one inline module script on the home page, by hash
    files: { 'demo/boot.mjs': 'demo/boot.mjs', 'demo/x_bg.wasm': 'demo/.build/x_bg.wasm' },
    csp: { selfScripts: true, wasm: true, workers: true }, // 'self' scripts, 'wasm-unsafe-eval', worker-src 'self'
  };
}
```

Empty strings, `{}` and `false` say "none". `files` maps a served path to a repository path; it
may not serve HTML or leave the site. The CSP widens only as far as `csp` asks, never to
`'unsafe-inline'` or `'unsafe-eval'`. Lighthouse is measured with the demo unopened, so its markup
must load nothing until it is used.

## How GeoHarness runs it

`.github/workflows/site.yml` (from `../site.yml.example`) installs the generator (its
dependencies and the font devDependencies) and runs its tests, then hands the build to GeoHarness:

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
   `<repo>/refresh.toml`; replace vortex's values, pick the accent (brand.md), point `[bench]` and
   `[[stats]]` at the project's results, and list one `[content.sources]` route per markdown page.
3. Copy `../site.yml.example` to `<repo>/.github/workflows/site.yml`, replacing `{{NAME}}` and
   `{{HOST}}`.
4. Set the manifest's homepage to the site origin, and add the three assets.
5. `npm ci --prefix site && npm test --prefix site && node site/build.mjs`, then serve `site/dist`
   (wrangler dev, as GeoHarness does) and look at it in both themes and at 390 px.

Change the generator here, in the skill's template, and copy it out again; a project that edits
its own `site/` stops matching every other site.
