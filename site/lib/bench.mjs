// The home page's numbers, derived from benchmark results the repository commits (one JSON
// object per line), so the page cannot drift from the data. Pure: build.mjs reads the files
// refresh.toml names and passes their text here keyed by path.
//
// A selection is { file, key, where, metric }: the records of `file` whose fields equal every
// entry of `where`, grouped by their `key` field. A value is the median of `metric` over one group.

/** Parses JSON Lines; an unparsable line is an error naming file and line. */
export function parseJsonl(text, file) {
  return text.split('\n').flatMap((line, i) => {
    if (line.trim() === '') return [];
    try {
      return [JSON.parse(line)];
    } catch (e) {
      throw new Error(`${file}:${i + 1}: not JSON (${e.message})`);
    }
  });
}

export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** 686192 → "686k", 74894 → "74.9k", 1.2e6 → "1.20M", 4.38 → "4.4" (the README tables' format). */
export function formatValue(v) {
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(v < 1e5 ? 1 : 0)}k`;
  return v.toFixed(1);
}

const matches = (record, where) => Object.entries(where).every(([k, v]) => record[k] === v);

/** The records of one selection whose `key` is `id`; an empty group is an error naming it. */
function group(records, sel, id, where) {
  const rows = records.filter((r) => r[sel.key] === id && matches(r, sel.where));
  if (rows.length === 0) throw new Error(`${where}: no record in ${sel.file} with ${sel.key} = "${id}" matching ${JSON.stringify(sel.where)}`);
  const bad = rows.find((r) => typeof r[sel.metric] !== 'number');
  if (bad !== undefined) throw new Error(`${where}: a ${sel.file} record for "${id}" has no numeric ${sel.metric}`);
  return rows;
}

const recordsOf = (files, sel, where) => {
  const text = files[sel.file];
  if (text === undefined) throw new Error(`${where}: ${sel.file} was not read`);
  return parseJsonl(text, sel.file);
};

/**
 * A stat card. `spec.from` derives the value as the ratio of `ours` to `theirs` (inverted when
 * lower is better), shown as "5.2×", and fills `{ours}`/`{theirs}` in the sub-line; without
 * `from`, `value` is shown as written (for facts no data file holds).
 */
export function deriveStat(spec, files, where) {
  if (spec.from === undefined) return { value: spec.value, label: spec.label, sub: spec.sub };
  const sel = spec.from;
  const records = recordsOf(files, sel, where);
  const ours = median(group(records, sel, sel.ours, where).map((r) => r[sel.metric]));
  const theirs = median(group(records, sel, sel.theirs, where).map((r) => r[sel.metric]));
  const times = sel.better === 'higher' ? ours / theirs : theirs / ours;
  const sub = spec.sub.replace(/\{(ours|theirs)\}/g, (_, k) => formatValue(k === 'ours' ? ours : theirs));
  return { value: `${times.toFixed(1)}×`, label: spec.label, sub };
}

/**
 * The bar chart: one row per refresh.toml row, median value, bar width relative to the largest.
 * `{runs}` in the caption is the repetitions per row (the same for every row, or an error); any
 * other `{field}` is a record field that has one value across the chart's records.
 */
export function deriveChart(spec, files, where) {
  const records = recordsOf(files, spec, where);
  const groups = spec.rows.map((row) => group(records, spec, row.match, `${where}.rows`));
  const values = groups.map((g) => median(g.map((r) => r[spec.metric])));
  const max = Math.max(...values);
  const rows = spec.rows.map((row, i) => ({
    label: row.label, ours: row.ours, value: formatValue(values[i]), width: Math.round((values[i] / max) * 1000) / 10,
  }));
  const counts = new Set(groups.map((g) => g.length));
  const used = groups.flat();
  const caption = spec.caption.replace(/\{([A-Za-z0-9_]+)\}/g, (_, field) => {
    if (field === 'runs') {
      if (counts.size !== 1) throw new Error(`${where}.caption: {runs} differs between rows (${[...counts].join(', ')})`);
      return String([...counts][0]);
    }
    const seen = new Set(used.map((r) => r[field]));
    if (seen.size !== 1 || used[0][field] === undefined || typeof used[0][field] === 'object') {
      throw new Error(`${where}.caption: {${field}} is not one value across the chart's records`);
    }
    return String(used[0][field]);
  });
  return { title: spec.title, caption, unit: spec.unit, file: spec.file, rows };
}

/** Every data file refresh.toml names, for build.mjs to read. */
export function benchFiles(refresh) {
  return [...new Set([refresh.bench.file, ...refresh.stats.flatMap((s) => (s.from === undefined ? [] : [s.from.file]))])];
}
