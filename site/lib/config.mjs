// refresh.toml: every value the template does not derive from the manifest or geoharness.toml.
// Pure. GeoHarness rejects unknown top-level tables in geoharness.toml (config.unknown_key), so
// these live beside it. Every key is required unless marked optional; unknown keys are errors,
// and every failure is reported with its dotted path.

/** The colour tokens theme.css uses, in the order they are written. */
export const THEME_TOKENS = ['bg', 'fg', 'muted', 'line', 'panel', 'link', 'accent', 'g1', 'g2', 'code'];

const string = (v) => (typeof v === 'string' && v.trim() !== '' ? undefined : 'must be a non-empty string');
const strings = (v) => (Array.isArray(v) && v.length > 0 && v.every((s) => string(s) === undefined)
  ? undefined : 'must be a non-empty array of strings');
const colour = (v) => (typeof v === 'string' && /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(v) ? undefined : 'must be a #rgb or #rrggbb colour');
const email = (v) => (typeof v === 'string' && /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(v) ? undefined : 'must be an email address');
const docsDirs = (v) => strings(v) ?? (v.every((d) => d === 'docs' || /^docs\/[a-z0-9._/-]+$/i.test(d) && !d.includes('..'))
  ? undefined : 'every entry must be docs or a directory under docs/');
const table = (fields) => ({ table: fields });
const links = (allowEmpty) => ({ list: { label: string, href: string }, allowEmpty });

const SCHEMA = {
  manifest: { optional: true, check: string },
  contact: email,
  docsDirs,
  docsDescription: string,
  replaces: table({ name: string, version: string, license: string }),
  software: table({ programmingLanguage: strings, applicationSubCategory: string }),
  theme: table({
    light: table(Object.fromEntries(THEME_TOKENS.map((t) => [t, colour]))),
    dark: table(Object.fromEntries(THEME_TOKENS.map((t) => [t, colour]))),
  }),
  nav: links(false),
  homeLinks: links(true),
};

const isTable = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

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
  } else if (!Array.isArray(value) || (value.length === 0 && spec.allowEmpty !== true)) {
    errors.push(`${path}: must be ${spec.allowEmpty === true ? 'an' : 'a non-empty'} array of { label, href } tables`);
  } else {
    value.forEach((item, i) => (isTable(item)
      ? checkTable(spec.list, item, `${path}[${i}]`, errors)
      : errors.push(`${path}[${i}]: must be a table`)));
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
 * Fills `{key}` placeholders in a config string from `vars`. An unknown key, or one with no
 * value for this project (`{apiDocs}` off crates.io), is an error naming `where`.
 */
export function fillTemplate(text, vars, where) {
  return text.replace(/\{([A-Za-z.]+)\}/g, (_, key) => {
    const value = vars[key];
    if (value === undefined) {
      const known = Object.keys(vars).filter((k) => vars[k] !== undefined).map((k) => `{${k}}`).join(', ');
      throw new Error(`refresh.toml ${where}: {${key}} has no value here (known: ${known})`);
    }
    return value;
  });
}
