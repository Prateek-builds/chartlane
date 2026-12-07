// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { ROWS } from './data.mjs';
import { runQuery } from './query.mjs';

const dim = (field, extra = {}) => ({ field, agg: 'NONE', discrete: true, ...extra });
const measure = (field, agg = 'SUM') => ({ field, agg, discrete: false });
const makeSheet = (rows, columns, extra = {}) => ({
  rows,
  columns,
  marks: {},
  filters: [],
  measureValues: [],
  totals: {},
  ...extra,
});

test('bar query aggregates SUM(Sales) into three Category rows', () => {
  const result = runQuery(makeSheet(
    [dim('Category')],
    [measure('Sales')],
    { totals: { grandRow: true } },
  ));

  assert.equal(result.rows.length, 3);
  assert.deepEqual(
    result.columns.map(column => [column.key, column.name]),
    [['c0', 'Category'], ['c1', 'SUM(Sales)']],
  );

  const expected = new Map();
  for (const row of ROWS) {
    expected.set(row.Category, (expected.get(row.Category) || 0) + row.Sales);
  }
  for (const [category, sales] of result.rows) {
    assert.equal(sales, expected.get(category));
  }
  assert.equal(
    result.totals.grand[0][1],
    ROWS.reduce((sum, row) => sum + row.Sales, 0),
  );
});

test('two dimensions form composite groups', () => {
  const result = runQuery(makeSheet(
    [dim('Category'), dim('Region')],
    [measure('Sales')],
  ));
  const expected = new Set(ROWS.map(row => JSON.stringify([row.Category, row.Region])));

  assert.equal(result.rows.length, expected.size);
  assert.deepEqual(
    result.columns.map(column => column.name),
    ['Category', 'Region', 'SUM(Sales)'],
  );
  assert.ok(result.rows.every(row => row.length === 3));
});

test('Measure Names and Measure Values produce long-form rows', () => {
  const result = runQuery(makeSheet(
    [dim('Category'), dim(':Measure Names')],
    [dim(':Measure Values', { discrete: false })],
    { measureValues: [measure('Sales'), measure('Profit')] },
  ));
  const categories = [...new Set(ROWS.map(row => row.Category))];

  assert.equal(result.rows.length, categories.length * 2);
  assert.deepEqual(result.measureNames, ['SUM(Sales)', 'SUM(Profit)']);
  assert.deepEqual(
    result.columns.map(column => column.name),
    ['Category', 'Measure Names', 'Measure Values'],
  );
  assert.equal(result.columns[2].shelf, 'measure_values');

  for (const category of categories) {
    assert.deepEqual(
      result.rows.filter(row => row[0] === category).map(row => row[1]),
      result.measureNames,
    );
  }
});

test('categorical filters support inclusion and exclusion', () => {
  const kept = ROWS[0].Category;
  const categorical = exclude => ({
    field: dim('Category'),
    kind: 'categorical',
    values: [kept],
    exclude,
  });
  const included = runQuery(makeSheet(
    [dim('Category')], [measure('Sales')], { filters: [categorical(false)] },
  ));
  const excluded = runQuery(makeSheet(
    [dim('Category')], [measure('Sales')], { filters: [categorical(true)] },
  ));

  assert.ok(included.rows.length > 0);
  assert.ok(included.rows.every(row => row[0] === kept));
  assert.ok(excluded.rows.every(row => row[0] !== kept));
  assert.equal(included.rows.length + excluded.rows.length, 3);
});

test('top filter keeps the two categories with greatest SUM(Sales)', () => {
  const sums = new Map();
  const order = [];
  for (const row of ROWS) {
    if (!sums.has(row.Category)) order.push(row.Category);
    sums.set(row.Category, (sums.get(row.Category) || 0) + row.Sales);
  }
  const expected = order
    .sort((a, b) => sums.get(b) - sums.get(a))
    .slice(0, 2);

  const result = runQuery(makeSheet(
    [dim('Category')],
    [measure('Sales')],
    {
      filters: [{
        field: dim('Category'),
        kind: 'top',
        top: { n: 2, by: measure('Sales'), direction: 'top' },
      }],
    },
  ));

  assert.equal(result.rows.length, 2);
  assert.deepEqual(
    result.rows.map(row => row[0]).sort(),
    [...expected].sort(),
  );
  for (const row of result.rows) assert.equal(row[1], sums.get(row[0]));
});
