// refresh.toml: every value the template does not derive from the manifest, geoharness.toml or a
// data file the repository commits. Pure. GeoHarness rejects unknown top-level tables in
// geoharness.toml (config.unknown_key), so these live beside it. Every key is required unless
// marked optional; unknown keys are errors, and every failure is reported with its dotted path.

const string = (v) => (typeof v === 'string' && v.trim() !== '' ? undefined : 'must be a non-empty string');
const strings = (v) => (Array.isArray(v) && v.length > 0 && v.every((s) => string(s) === undefined)
  ? undefined : 'must be a non-empty array of strings');
const boolean = (v) => (typeof v === 'boolean' ? undefined : 'must be true or false');
const oneOf = (...allowed) => (v) => (allowed.includes(v) ? undefined : `must be one of ${allowed.map((a) => `"${a}"`).join(', ')}`);
const colour = (v) => (typeof v === 'string' && /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(v) ? undefined : 'must be a #rgb or #rrggbb colour');
const email = (v) => (typeof v === 'string' && /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(v) ? undefined : 'must be an email address');
const docsDirs = (v) => strings(v) ?? (v.every((d) => d === 'docs' || /^docs\/[a-z0-9._/-]+$/i.test(d) && !d.includes('..'))
  ? undefined : 'every entry must be docs or a directory under docs/');
// A committed data file: a relative path inside the repository.
export const repoFile = (v) => string(v) ?? (/^[a-z0-9._-]+(?:\/[a-z0-9._-]+)*$/i.test(v) && !v.split('/').includes('..')
  ? undefined : 'must be a relative path inside the repository');
const scalars = (v) => (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length > 0 &&
  Object.values(v).every((x) => ['string', 'number', 'boolean'].includes(typeof x))
  ? undefined : 'must be a non-empty table of string, number or boolean values');
// The install card's migration box: "- " removed, "+ " added, "// " comment, "" a gap, else context.
const diffLines = (v) => (Array.isArray(v) && v.every((l) => typeof l === 'string')
  && v.some((l) => l.startsWith('- ')) && v.some((l) => l.startsWith('+ '))
  ? undefined : 'must be an array of lines with at least one "- " (removed) and one "+ " (added) line');
const table = (fields) => ({ table: fields });
const list = (fields, min, max, refine) => ({ list: fields, min, max, refine });
const optional = (check) => ({ optional: true, check });
const link = { label: string, href: string };

// One selection of benchmark records (lib/bench.mjs): file, grouping key, filter and metric.
const selection = { file: repoFile, key: string, where: scalars, metric: string };

const SCHEMA = {
  manifest: optional(string),
  contact: email,
  docsDirs,
  docsDescription: string,
  // Only for registry "other"; npm, crates.io and PyPI packages derive it from the manifest.
  installCommand: optional(string),
  replaces: table({ name: string, version: string, license: string }),
  software: table({ programmingLanguage: strings, applicationSubCategory: string }),
  accent: table({ light: colour, dark: colour }),
  hero: table({ headline: string, lede: string, actions: list(link, 1, 2), migration: diffLines }),
  stats: list({
    label: string, sub: string, value: optional(string),
    from: { optional: true, table: { ...selection, ours: string, theirs: string, better: oneOf('higher', 'lower') } },
  }, 3, 3, (s) => ((s.value === undefined) === (s.from === undefined) ? 'needs exactly one of value and from' : undefined)),
  bench: table({ ...selection, title: string, caption: string, unit: string, rows: list({ match: string, label: string, ours: boolean }, 2, 12) }),
  homeCards: strings,
  nav: list(link, 1, Infinity),
  // A module in the repository that adds to the pages (a live demo): lib/addon.mjs, site/README.md.
  addon: optional(repoFile),
};

const isTable = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

function checkList(spec, value, path, errors) {
  const size = spec.max === Infinity ? `at least ${spec.min}` : spec.min === spec.max ? `${spec.min}` : `${spec.min} to ${spec.max}`;
  if (!Array.isArray(value) || value.length < spec.min || value.length > spec.max) {
    return void errors.push(`${path}: must be an array of ${size} tables`);
  }
  value.forEach((item, i) => {
    if (!isTable(item)) return void errors.push(`${path}[${i}]: must be a table`);
    checkTable(spec.list, item, `${path}[${i}]`, errors);
    const err = spec.refine?.(item);
    if (err !== undefined) errors.push(`${path}[${i}]: ${err}`);
  });
}

function check(rule, value, path, errors) {
  const spec = typeof rule === 'function' ? { check: rule } : rule;
  if (value === undefined) {
    if (spec.optional !== true) errors.push(`${path}: required`);
    return;
  }
  if (spec.check !== undefined) {
    const err = spec.check(value);
    if (err !== undefined) errors.push(`${path}: ${err}`);
  } else if (spec.table !== undefined) {
    if (!isTable(value)) return void errors.push(`${path}: must be a table`);
    checkTable(spec.table, value, path, errors);
  } else {
    checkList(spec, value, path, errors);
  }
}

function checkTable(fields, value, prefix, errors) {
  const at = (k) => (prefix === '' ? k : `${prefix}.${k}`);
  for (const key of Object.keys(value)) if (!(key in fields)) errors.push(`${at(key)}: unknown key`);
  for (const [key, rule] of Object.entries(fields)) check(rule, value[key], at(key), errors);
}

/** The parsed refresh.toml, validated; throws one error listing every failure. */
export function validateRefresh(raw) {
  const errors = [];
  if (!isTable(raw)) errors.push('refresh.toml: must be a table');
  else checkTable(SCHEMA, raw, '', errors);
  if (errors.length > 0) throw new Error(`refresh.toml:\n  ${errors.join('\n  ')}`);
  return raw;
}

/**
 * Fills `{key}` placeholders in a config string, passing each value through `wrap(key, value)`
 * (the hero uses it to escape text and emphasise {replaces.name}). An unknown key, or one with no
 * value for this project (`{apiDocs}` off crates.io), is an error naming `where`.
 */
export function fillWith(text, vars, where, wrap) {
  return text.replace(/\{([A-Za-z0-9.]+)\}/g, (_, key) => {
    const value = vars[key];
    if (value === undefined) {
      const known = Object.keys(vars).filter((k) => vars[k] !== undefined).map((k) => `{${k}}`).join(', ');
      throw new Error(`refresh.toml ${where}: {${key}} has no value here (known: ${known})`);
    }
    return wrap(key, value);
  });
}

/** fillWith, values inserted as they are. */
export function fillTemplate(text, vars, where) {
  return fillWith(text, vars, where, (_, value) => value);
}
