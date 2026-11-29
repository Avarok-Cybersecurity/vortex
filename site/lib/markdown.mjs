// Markdown (as GitHub renders README.md and docs/) to the HTML of a site page. Pure.
import { Marked, TextRenderer } from 'marked';

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

export function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function unescapeHtml(s) {
  return s.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e]);
}

/** GitHub's heading anchors: lower case, punctuation dropped, spaces to hyphens, repeats numbered. */
export function makeSlugger() {
  const seen = new Map();
  return (text) => {
    const base = text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}-${n}`;
  };
}

/** Text of a run of words, at most `max` characters, cut at a word boundary. */
export function clip(text, max) {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

function rewriteHtml(html, from, resolve, imageSize) {
  const attrs = html.replace(/\b(src|srcset|href)="([^"]*)"/g, (_, name, value) => `${name}="${resolve(value, from)}"`);
  return attrs.replace(/<img\b[^>]*>/g, (tag) => {
    const src = /\bsrc="([^"]*)"/.exec(tag)?.[1];
    const size = src === undefined ? undefined : imageSize(src);
    if (size === undefined) return tag;
    const bare = tag.replace(/\s(?:width|height)="[^"]*"/g, '');
    return bare.replace(/<img\b/, `<img width="${size.width}" height="${size.height}"`);
  });
}

/**
 * Inline tokens as plain text. marked's TextRenderer renders a link's text through
 * `this.parser`, which a bare TextRenderer lacks; this one parses with itself, so a bold link
 * stays plain text instead of crashing the build.
 */
function plainInline(parser, tokens) {
  const renderer = new TextRenderer();
  renderer.parser = { parseInline: (inner) => parser.parseInline(inner, renderer) };
  return parser.parseInline(tokens, renderer);
}

/**
 * Tables and code blocks scroll sideways on a phone; keyboard users must be able to reach them.
 * Each table region is named by the heading it sits under (a second one under the same heading
 * gets "Heading, table 2"; one before any heading "Table N"), so no two regions share a name.
 */
function scrollable(html) {
  let heading;
  let inSection = 0;
  let outside = 0;
  const named = html.replace(/<h[1-6] id="([^"]*)">([\s\S]*?)<\/h[1-6]>|<table>/g, (match, id, inner) => {
    if (id !== undefined) {
      heading = { id, text: unescapeHtml(inner.replace(/<[^>]+>/g, '')).trim() };
      inSection = 0;
      return match;
    }
    let name;
    if (heading === undefined) name = `aria-label="Table ${++outside}"`;
    else name = ++inSection === 1 ? `aria-labelledby="${heading.id}"` : `aria-label="${escapeHtml(heading.text)}, table ${inSection}"`;
    return `<div class="table" role="region" ${name} tabindex="0"><table>`;
  });
  return named.replace(/<\/table>/g, '</table></div>').replace(/<pre>/g, '<pre tabindex="0">');
}

/**
 * Renders `md` (the file `from`, a repository path). Links and image sources go through
 * `resolve(href, from)`; `imageSize(siteUrl)` gives an image's intrinsic size or undefined.
 * A paragraph that opens with a bold question ("**Is it fast?** Yes…") becomes a heading one
 * level below the section it is in, so a FAQ reads as questions to agents and screen readers.
 */
export function renderMarkdown(md, { from, resolve, imageSize }) {
  const slug = makeSlugger();
  const headings = [];
  let depth = 1;
  const marked = new Marked({ gfm: true });
  const plain = (parser, tokens) => unescapeHtml(plainInline(parser, tokens));
  const heading = (parser, tokens, level) => {
    const text = plain(parser, tokens);
    const id = slug(text);
    headings.push({ depth: level, text, id });
    return `<h${level} id="${id}">${parser.parseInline(tokens)}</h${level}>\n`;
  };
  marked.use({
    renderer: {
      heading({ tokens, depth: level }) {
        depth = level;
        return heading(this.parser, tokens, level);
      },
      paragraph({ tokens }) {
        const [first, ...rest] = tokens;
        if (first?.type !== 'strong' || !plain(this.parser, first.tokens).trim().endsWith('?') || rest.length === 0) {
          return false;
        }
        const body = this.parser.parseInline(rest).trim();
        return `${heading(this.parser, first.tokens, Math.min(depth + 1, 6))}<p>${body}</p>\n`;
      },
      html({ text }) {
        return rewriteHtml(text, from, resolve, imageSize);
      },
    },
  });
  const tokens = marked.lexer(md);
  marked.walkTokens(tokens, (token) => {
    if (token.type === 'link' || token.type === 'image') token.href = resolve(token.href, from);
  });
  const h1 = tokens.find((t) => t.type === 'heading' && t.depth === 1);
  const html = scrollable(marked.parser(tokens));
  const title = h1 === undefined ? undefined : unescapeHtml(new Marked().parseInline(h1.text, { renderer: new TextRenderer() }));
  return { html, headings, title, lede: leadText(tokens) };
}

/**
 * The prose (paragraphs and lists) before the first section heading, as plain text; when a
 * section heading follows the title at once, the first paragraph of the document.
 */
function leadText(tokens) {
  const rest = tokens.slice(tokens.findIndex((t) => t.type === 'heading' && t.depth === 1) + 1);
  const lead = [];
  for (const t of rest) {
    if (t.type === 'heading') break;
    if (t.type === 'paragraph' || t.type === 'list') lead.push(t);
  }
  if (lead.length === 0) {
    const first = rest.find((t) => t.type === 'paragraph');
    if (first === undefined) return undefined;
    lead.push(first);
  }
  const html = new Marked().parser(lead);
  return unescapeHtml(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').replace(/\s([.,:;)])/g, '$1').replace(/\(\s/g, '(').trim();
}

/** README.md opens with a centred block (logo, name, tagline, badges, links) closed by `---`. */
export function splitReadme(md) {
  const at = md.search(/^---\s*$/m);
  if (at === -1) throw new Error('README.md: no --- line closes the header block');
  const header = md.slice(0, at);
  const name = /^# (.+)$/m.exec(header)?.[1].trim();
  const paragraphs = header
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p !== '' && !/^[<#[]/.test(p));
  const [tagline, intro] = paragraphs;
  if (name === undefined || tagline === undefined || intro === undefined) {
    throw new Error('README.md header block: expected "# name", a bold tagline and an intro paragraph');
  }
  return {
    name,
    tagline: tagline.replace(/^\*\*|\*\*$/g, '').replace(/\s+/g, ' '),
    intro: intro.replace(/\s+/g, ' '),
    body: md.slice(at).replace(/^---\s*$/m, ''),
  };
}
