import { test } from 'node:test';
import assert from 'node:assert/strict';
import { benchFiles, deriveChart, deriveStat, formatValue, median, parseJsonl } from '../lib/bench.mjs';
import { benchData, refresh } from './fixtures.mjs';

const where = 'refresh.toml stats[0]';

test('median and the README number format', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.deepEqual([686192, 74894, 1234567, 4.38].map(formatValue), ['686k', '74.9k', '1.23M', '4.4']);
});

test('a throughput stat is ours over theirs, from the median of valid records', () => {
  const s = deriveStat(refresh().stats[0], benchData, where);
  assert.deepEqual(s, { value: '5.2×', label: 'throughput', sub: '686k vs 131k tasks/s' });
});

test('a latency stat (lower is better) is theirs over ours', () => {
  assert.equal(deriveStat(refresh().stats[1], benchData, where).value, '2.7×');
});

test('a stat without from is shown as written', () => {
  assert.deepEqual(deriveStat(refresh().stats[2], benchData, where), { value: '0 fail', label: 'on the suite', sub: '154 tests' });
});

test('a selection that matches nothing, or lacks the metric, is an error naming it', () => {
  const s = refresh().stats[0];
  s.from.theirs = 'tinypool';
  assert.throws(() => deriveStat(s, benchData, where), /stats\[0\]: no record in bench\/results\/cores-t4\.jsonl with impl = "tinypool"/);
  const m = refresh().stats[0];
  m.from.metric = 'p99us';
  assert.throws(() => deriveStat(m, benchData, where), /has no numeric p99us/);
  assert.throws(() => deriveStat(refresh().stats[0], {}, where), /cores-t4\.jsonl was not read/);
});

test('the chart has one bar per row, widths relative to the largest, caption filled from the data', () => {
  const c = deriveChart(refresh().bench, benchData, 'refresh.toml bench');
  assert.deepEqual(c.rows, [
    { label: 'vortex', ours: true, value: '686k', width: 100 },
    { label: 'piscina 5.3.2', ours: false, value: '131k', width: 19.1 },
  ]);
  assert.equal(c.caption, 'Median of 5 runs on an Apple M4 Pro, Node v22.23.3.');
});

test('a caption field that varies, or {runs} that differs between rows, is an error', () => {
  const b = refresh().bench;
  b.caption = '{rep}';
  assert.throws(() => deriveChart(b, benchData, 'refresh.toml bench'), /bench\.caption: \{rep\} is not one value/);
  const uneven = { ...benchData, [b.file]: `${benchData[b.file]}\n${JSON.stringify({ impl: 'piscina', workload: 'echo', threads: 4, valid: true, tasksPerSec: 1 })}` };
  assert.throws(() => deriveChart(refresh().bench, uneven, 'refresh.toml bench'), /\{runs\} differs between rows \(5, 6\)/);
});

test('a broken line is an error naming file and line', () => {
  assert.throws(() => parseJsonl('{"a":1}\n{oops', 'x.jsonl'), /x\.jsonl:2: not JSON/);
});

test('every data file is read once', () => {
  assert.deepEqual(benchFiles(refresh()), ['bench/results/cores-t4.jsonl']);
});
