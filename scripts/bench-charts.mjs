#!/usr/bin/env node
// Draws the README benchmark charts (light and dark SVGs) from bench/results/*.jsonl and
// prints the matching markdown table, so the charts and the table come from one source.
//
// Usage:
//   node scripts/bench-charts.mjs <config.json> <out-dir>
//
// The config (bench/charts.json) names the result files, relative to the repository root,
// and the implementations to draw, in order: { "inputs": [...], "series": [{ "impl", "label" }] }.
// Every value is the median of the valid repetitions of one cell. Nothing is extrapolated.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const [configPath, outDir] = process.argv.slice(2);
if (!configPath || !outDir) throw new Error('usage: bench-charts.mjs <config.json> <out-dir>');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(configPath, 'utf8'));
if (!Array.isArray(config.inputs) || config.inputs.length === 0) throw new Error('config.inputs is required');
if (!Array.isArray(config.series) || config.series.length === 0) throw new Error('config.series is required');
const series = config.series.map(({ impl, label }) => {
  if (typeof impl !== 'string' || typeof label !== 'string') throw new Error('each series needs impl and label');
  return { impl, label };
});
const inputs = config.inputs.map((file) => join(root, file));

const THEMES = {
  light: { surface: '#fcfcfb', text: '#0b0b0b', muted: '#52514e', grid: '#e4e3df',
    colors: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4'] },
  dark: { surface: '#1a1a19', text: '#f0efec', muted: '#c3c2b7', grid: '#34332f',
    colors: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181'] },
};
if (series.length > THEMES.light.colors.length) throw new Error('at most 5 series per chart');

const records = inputs.flatMap((file) => readFileSync(file, 'utf8')
  .split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line)))
  .filter((r) => r.valid === true);
const machines = new Set(records.map((r) => `${r.cpu} (${r.cores} cores), Node ${r.node}`));
if (machines.size !== 1) throw new Error(`results mix machines: ${[...machines].join('; ')}`);
const machine = [...machines][0];
const threadCounts = [...new Set(records.map((r) => r.threads))].sort((a, b) => a - b);

function median(values) {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function cell(impl, workload, threads, field) {
  const values = records
    .filter((r) => r.impl === impl && r.workload === workload && r.threads === threads)
    .map((r) => r[field]);
  return median(values);
}

const fmtRate = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : `${(v / 1e3).toFixed(v < 1e5 ? 1 : 0)}k`);
const fmtUs = (v) => `${v.toFixed(1)} µs`;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function panelsFor(workloads, field, fmt) {
  return workloads.map(({ title, workload, metric }) => ({
    title,
    fmt,
    groups: threadCounts.map((t) => ({
      label: `${t} threads`,
      values: series.map((s) => cell(s.impl, workload, t, metric ?? field)),
    })),
  }));
}

const BAR = 14;
const GAP = 2;
const GROUP_GAP = 18;
const LABEL_W = 74;
const PANEL_GAP = 28;
const PAD = 24;

function drawChart({ title, subtitle, panels }, theme) {
  const width = 960;
  const panelW = (width - 2 * PAD - PANEL_GAP * (panels.length - 1)) / panels.length;
  const groupH = series.length * (BAR + GAP) - GAP;
  const plotTop = 126;
  const plotH = threadCounts.length * groupH + (threadCounts.length - 1) * GROUP_GAP;
  const height = plotTop + plotH + 56;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" `
    + `width="${width}" height="${height}" role="img" aria-label="${esc(title)}" `
    + `font-family="ui-sans-serif, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif">`);
  out.push(`<title>${esc(title)}</title>`);
  out.push(`<rect width="${width}" height="${height}" rx="12" fill="${theme.surface}"/>`);
  out.push(`<text x="${PAD}" y="36" font-size="18" font-weight="600" fill="${theme.text}">${esc(title)}</text>`);
  out.push(`<text x="${PAD}" y="58" font-size="13" fill="${theme.muted}">${esc(subtitle)}</text>`);
  let lx = PAD;
  series.forEach((s, i) => {
    out.push(`<rect x="${lx}" y="74" width="12" height="12" rx="3" fill="${theme.colors[i]}"/>`);
    out.push(`<text x="${lx + 18}" y="85" font-size="13" fill="${theme.text}">${esc(s.label)}</text>`);
    lx += 30 + s.label.length * 7.4;
  });
  panels.forEach((panel, p) => {
    const x0 = PAD + p * (panelW + PANEL_GAP);
    const barX = x0 + LABEL_W;
    const barW = panelW - LABEL_W - 56;
    const max = Math.max(...panel.groups.flatMap((g) => g.values.filter((v) => v !== null)));
    out.push(`<text x="${x0}" y="${plotTop - 8}" font-size="14" font-weight="600" fill="${theme.text}">${esc(panel.title)}</text>`);
    out.push(`<line x1="${barX}" y1="${plotTop}" x2="${barX}" y2="${plotTop + plotH}" stroke="${theme.grid}" stroke-width="1"/>`);
    panel.groups.forEach((group, g) => {
      const gy = plotTop + g * (groupH + GROUP_GAP);
      out.push(`<text x="${x0}" y="${gy + groupH / 2 + 4}" font-size="12" fill="${theme.muted}">${esc(group.label)}</text>`);
      group.values.forEach((v, i) => {
        const y = gy + i * (BAR + GAP);
        if (v === null) return;
        const w = Math.max(2, (v / max) * barW);
        const label = `${series[i].label}, ${group.label}: ${panel.fmt(v)}`;
        out.push(`<path d="M${barX},${y}h${w - 4}a4,4 0 0 1 4,4v${BAR - 8}a4,4 0 0 1 -4,4h${-(w - 4)}z" `
          + `fill="${theme.colors[i]}"><title>${esc(label)}</title></path>`);
        out.push(`<text x="${barX + w + 6}" y="${y + BAR - 3}" font-size="11" fill="${theme.text}">${esc(panel.fmt(v))}</text>`);
      });
    });
  });
  out.push(`<text x="${PAD}" y="${height - 20}" font-size="12" fill="${theme.muted}">`
    + `${esc(machine)}. Median of the valid repetitions per cell. Regenerate: scripts/bench-charts.mjs</text>`);
  out.push('</svg>');
  return `${out.join('\n')}\n`;
}

const charts = {
  'bench-throughput': {
    title: 'Throughput, tasks per second (higher is better)',
    subtitle: 'Fixed task counts, 1,024 in flight; echo returns its argument, obj an object, spin50 busy-waits 50 µs',
    panels: panelsFor([
      { title: 'echo', workload: 'echo' },
      { title: 'obj', workload: 'obj' },
      { title: 'spin50', workload: 'spin50' },
    ], 'tasksPerSec', fmtRate),
  },
  'bench-latency': {
    title: 'Sequential round-trip latency, microseconds (lower is better)',
    subtitle: '20,000 sequential round trips of the echo task, one at a time',
    panels: panelsFor([
      { title: 'p50', workload: 'latency', metric: 'p50us' },
      { title: 'p99', workload: 'latency', metric: 'p99us' },
    ], null, fmtUs),
  },
};

mkdirSync(outDir, { recursive: true });
for (const [name, chart] of Object.entries(charts)) {
  writeFileSync(join(outDir, `${name}.svg`), drawChart(chart, THEMES.light));
  writeFileSync(join(outDir, `${name}-dark.svg`), drawChart(chart, THEMES.dark));
}

const rows = [];
const header = ['workload', 'threads', ...series.map((s) => s.label)];
rows.push(`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`);
for (const workload of ['echo', 'obj', 'spin50']) {
  for (const t of threadCounts) {
    const vals = series.map((s) => cell(s.impl, workload, t, 'tasksPerSec'));
    rows.push(`| ${workload} tasks/s | ${t} | ${vals.map((v) => (v === null ? '—' : fmtRate(v))).join(' | ')} |`);
  }
}
for (const t of threadCounts) {
  const vals = series.map((s) => `${cell(s.impl, 'latency', t, 'p50us').toFixed(1)} / ${cell(s.impl, 'latency', t, 'p99us').toFixed(1)}`);
  rows.push(`| latency p50 / p99 µs | ${t} | ${vals.join(' | ')} |`);
}
process.stdout.write(`${machine}\n\n${rows.join('\n')}\n`);
