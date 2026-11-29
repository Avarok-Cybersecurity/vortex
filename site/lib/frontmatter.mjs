// Front matter on a docs page: a `---` block at the very top of the file, one `key: value` per
// line, as dev.to, Hashnode and static-site tools read it. Pure.
//
// The site uses `title` (the page's <title> and sidebar entry) and `description` (its meta
// description); the # heading and first paragraph stay the defaults. The other keys are what
// syndication tools read, accepted so an article can be cross-posted as it is; the site ignores
// them (the git history dates every page). Any other key is an error.

const KEYS = {
  title: 'string', description: 'string', author: 'string', series: 'string', cover_image: 'string',
  canonical_url: 'string', date: 'string', published: 'boolean', tags: 'list',
};

function value(raw, key, where) {
  const quoted = /^"(.*)"$|^'(.*)'$/.exec(raw);
  if (KEYS[key] === 'boolean') {
    if (raw !== 'true' && raw !== 'false') throw new Error(`${where}: ${key} must be true or false`);
    return raw === 'true';
  }
  if (KEYS[key] === 'list') {
    const list = /^\[(.*)\]$/.exec(raw);
    if (list === null) throw new Error(`${where}: ${key} must be a [list, of, values]`);
    return list[1].split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter((s) => s !== '');
  }
  const text = quoted === null ? raw : (quoted[1] ?? quoted[2]);
  if (text === '') throw new Error(`${where}: ${key} is empty`);
  return text;
}

/** `{ data, body }`: the parsed front matter of `md` (the file `file`) and the markdown after it. */
export function splitFrontMatter(md, file) {
  if (!/^---\r?\n/.test(md)) return { data: {}, body: md };
  const lines = md.split(/\r?\n/);
  const end = lines.indexOf('---', 1);
  if (end === -1) throw new Error(`${file}: front matter has no closing ---`);
  const data = {};
  for (let i = 1; i < end; i++) {
    const line = lines[i].trim();
    if (line === '' || line.startsWith('#')) continue;
    const where = `${file} front matter line ${i + 1}`;
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (m === null) throw new Error(`${where}: expected "key: value"`);
    const [, key, raw] = m;
    if (!Object.hasOwn(KEYS, key)) throw new Error(`${where}: unknown key "${key}" (known: ${Object.keys(KEYS).join(', ')})`);
    data[key] = value(raw.trim(), key, where);
  }
  return { data, body: lines.slice(end + 1).join('\n') };
}
