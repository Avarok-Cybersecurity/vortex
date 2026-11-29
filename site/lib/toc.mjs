// A docs page's "On this page" list and reading time, from what the markdown renderer reports. Pure.
import { escapeHtml } from './markdown.mjs';

const WORDS_PER_MINUTE = 220;

/** The page's second-level headings, in order: [{ text, id }]. */
export function tocFrom(headings) {
  return headings.filter((h) => h.depth === 2).map(({ text, id }) => ({ text, id }));
}

/** The aside, or '' when the page has fewer than two sections (a list of one helps no one). */
export function tocHtml(entries) {
  if (entries.length < 2) return '';
  const items = entries.map((e) => `<li><a href="#${escapeHtml(e.id)}">${escapeHtml(e.text)}</a></li>`).join('\n');
  return `<aside class="toc" aria-labelledby="toc-h">
<p class="grp" id="toc-h">On this page</p>
<ul>
${items}
</ul>
</aside>`;
}

/** Whole minutes to read `markdown` at 220 words a minute, at least 1. */
export function readingMinutes(markdown) {
  const words = markdown.replace(/```[\s\S]*?```/g, ' ').split(/\s+/).filter((w) => /\w/.test(w)).length;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}
