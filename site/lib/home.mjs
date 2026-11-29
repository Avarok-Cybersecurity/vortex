// The home page's parts: hero with install card, stat cards, benchmark chart, README sections as
// glass panels. Pure. Text comes from README.md, refresh.toml [hero] and the derived numbers.
import { escapeHtml } from './markdown.mjs';
import { fillWith } from './config.mjs';
import { icon } from './page.mjs';

const KEYWORDS = /\b(import|from|export|const|let|new|await|async|function|return|require|use|fn|def)\b/g;

/** The diff blocks (```diff) of a markdown text, as trimmed lines. */
export function diffBlockLines(markdown) {
  const blocks = [...markdown.matchAll(/^```diff\n([\s\S]*?)^```/gm)].map((m) => m[1]);
  return new Set(blocks.flatMap((b) => b.split('\n').map((l) => l.trim())));
}

/** Every removed or added hero line must be a line of one of README.md's diff blocks. */
export function checkMigration(lines, readme) {
  const known = diffBlockLines(readme);
  const missing = lines.filter((l) => (l.startsWith('- ') || l.startsWith('+ ')) && !known.has(l.trim()));
  if (missing.length > 0) {
    throw new Error(`refresh.toml hero.migration: not in a README.md diff block: ${missing.map((l) => JSON.stringify(l)).join(', ')}`);
  }
}

/** One escaped code line, strings marked; keywords too on context lines. */
function codeLine(line) {
  const kind = line.startsWith('- ') ? 'del' : line.startsWith('+ ') ? 'add' : line.startsWith('//') ? 'cm' : line === '' ? 'gap' : '';
  let html = escapeHtml(line).replace(/('|&quot;)(.*?)\1/g, (m) => `<span class="str">${m}</span>`);
  if (kind === '') html = html.replace(KEYWORDS, '<span class="kw">$1</span>');
  return kind === 'gap' ? '<span class="gap"></span>' : `<span class="${kind || 'ctx'}">${html}</span>`;
}

/** The text placeholders of the hero: {replaces.name} (emphasised) and {stat1}…{stat3}. */
function heroText(site, text, where) {
  const vars = { 'replaces.name': site.replaces.name, ...Object.fromEntries(site.stats.map((s, i) => [`stat${i + 1}`, s.value])) };
  return fillWith(escapeHtml(text), vars, where, (key, value) =>
    (key === 'replaces.name' ? `<span class="em">${escapeHtml(value)}</span>` : escapeHtml(value)));
}

function installCard(site) {
  return `<div class="glass install">
<p class="kicker">Install</p>
<div class="codebox mono cmd"><code><span class="cm">$</span> ${escapeHtml(site.install)}</code>` +
    `<button class="segbtn copy" type="button" data-copy="${escapeHtml(site.install)}" aria-label="Copy install command" aria-describedby="copy-status">${icon('copy', 18)}</button></div>
<span id="copy-status" class="sr" role="status"></span>
<pre class="codebox mono diff" tabindex="0"><code>${site.hero.migration.map(codeLine).join('\n')}</code></pre>
</div>`;
}

export function heroHtml(site) {
  const [primary, secondary] = site.hero.actions;
  const where = site.registry === undefined ? '' : ` on ${escapeHtml(site.registry.label)}`;
  const actions = [`<a class="btn primary" href="${escapeHtml(primary.href)}">${escapeHtml(primary.label)}${icon('arrow', 18)}</a>`];
  if (secondary !== undefined) actions.push(`<a class="btn ghost glass" href="${escapeHtml(secondary.href)}">${escapeHtml(secondary.label)}</a>`);
  return `<section class="hero">
<div class="hero-text">
<p class="chips"><span class="chip"><span class="dot"></span>v${escapeHtml(site.pkg.version)}${where}</span><span class="chip">${escapeHtml(site.pkg.license)}</span></p>
<h1 class="h">${heroText(site, site.hero.headline, 'hero.headline')}</h1>
<p class="lede">${heroText(site, site.hero.lede, 'hero.lede')}</p>
<p class="actions">${actions.join('')}</p>
</div>
${installCard(site)}
</section>`;
}

export function statsHtml(stats) {
  const cards = stats.map((s) => `<div class="glass stat"><p class="big h">${escapeHtml(s.value)}</p>` +
    `<div><p class="lab">${escapeHtml(s.label)}</p><p class="sub">${escapeHtml(s.sub)}</p></div></div>`);
  return `<section class="stats" aria-label="Headline numbers">\n${cards.join('\n')}\n</section>`;
}

/**
 * Bar widths as stylesheet rules (the CSP admits no style attributes), one per row in order;
 * themeCss appends them, so they share the inline stylesheet's hash.
 */
export function chartCss(chart) {
  return chart.rows.map((r, i) => `.bars li:nth-child(${i + 1}) .fill{width:${r.width}%}`).join('\n');
}

export function chartHtml(chart, repoUrl) {
  const rows = chart.rows.map((r) => `<li class="barrow${r.ours ? ' ours' : ''}"><span class="name">${escapeHtml(r.label)}</span>` +
    `<span class="track"><span class="fill"></span></span><span class="val mono">${escapeHtml(r.value)}</span></li>`);
  return `<section class="chart" aria-labelledby="chart-h">
<p class="kicker">Benchmarks</p>
<h2 class="h" id="chart-h">${escapeHtml(chart.title)}</h2>
<p class="caption">${escapeHtml(chart.caption)}</p>
<div class="glass panel">
<ul class="bars">
${rows.join('\n')}
</ul>
<p class="chart-foot"><span>${escapeHtml(chart.unit)}</span><a href="${escapeHtml(`${repoUrl}/blob/HEAD/${chart.file}`)}">${escapeHtml(chart.file)}</a></p>
</div>
</section>`;
}

/**
 * README.md's body as glass panels: the prose before the first section, then one panel per
 * `##` section. The sections named in refresh.toml homeCards are pulled out and set side by
 * side at the end, as cards; a name that is not a README section is an error.
 */
export function readmePanels(html, headings, cardNames) {
  const [intro, ...chunks] = html.split(/(?=<h2 id=")/);
  const byId = new Map(headings.filter((h) => h.depth === 2).map((h) => [h.id, h.text]));
  const sections = chunks.map((chunk) => {
    const id = /^<h2 id="([^"]*)"/.exec(chunk)[1];
    return { id, text: byId.get(id), chunk };
  });
  const missing = cardNames.filter((n) => !sections.some((s) => s.text === n));
  if (missing.length > 0) throw new Error(`refresh.toml homeCards: no README.md section named ${missing.map((m) => JSON.stringify(m)).join(', ')}`);
  const panel = (s, cls) => `<section class="glass panel ${cls}" aria-labelledby="${s.id}">\n${s.chunk.trim()}\n</section>`;
  const out = intro.trim() === '' ? [] : [`<section class="glass panel prose" aria-label="Overview">\n${intro.trim()}\n</section>`];
  out.push(...sections.filter((s) => !cardNames.includes(s.text)).map((s) => panel(s, 'prose')));
  const cards = cardNames.map((n) => panel(sections.find((s) => s.text === n), 'prose card'));
  out.push(`<div class="cards">\n${cards.join('\n')}\n</div>`);
  return out.join('\n');
}
