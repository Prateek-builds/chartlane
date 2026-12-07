// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { FIELDS, DATASOURCES, ROWS, FUNCTIONS } from './data.mjs';

test('fields and datasource match the API contracts', () => {
  assert.deepEqual(FIELDS.map(field => field.name), [
    'Order Date', 'Region', 'Category', 'Sub-Category', 'Segment',
    'Customer Name', 'Sales', 'Profit', 'Quantity', 'Discount',
  ]);
  assert.deepEqual(FIELDS.map(field => field.type), [
    'date', 'string', 'string', 'string', 'string', 'string',
    'real', 'real', 'integer', 'real',
  ]);
  assert.deepEqual(FIELDS.map(field => field.role), [
    ...Array(6).fill('dimension'), ...Array(4).fill('measure'),
  ]);
  for (const field of FIELDS) {
    assert.deepEqual(Object.keys(field), ['name', 'type', 'role', 'geo']);
    assert.equal(field.geo, null);
  }
  assert.deepEqual(DATASOURCES, [
    { id: 'ds_retail', name: 'Retail', kind: 'extract', rows: 2000 },
  ]);
});

test('rows have the required count, keys, value types, and date range', () => {
  const keys = FIELDS.map(field => field.name);
  assert.equal(ROWS.length, 2000);
  for (const row of ROWS) {
    assert.deepEqual(Object.keys(row), keys);
    assert.match(row['Order Date'], /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(row['Order Date'] >= '2022-01-01');
    assert.ok(row['Order Date'] <= '2025-12-31');
    assert.ok(Number.isFinite(row.Sales) && row.Sales > 0);
    assert.ok(Number.isFinite(row.Profit));
    assert.ok(Number.isInteger(row.Quantity) && row.Quantity > 0);
    assert.ok(Number.isFinite(row.Discount));
    assert.ok(row.Discount >= 0 && row.Discount <= 1);
  }
});

test('categorical dimensions have the requested cardinalities and mapping', () => {
  assert.deepEqual([...new Set(ROWS.map(row => row.Region))].sort(), [
    'Central', 'East', 'South', 'West',
  ]);
  assert.deepEqual([...new Set(ROWS.map(row => row.Segment))].sort(), [
    'Consumer', 'Corporate', 'Home Office',
  ]);
  assert.equal(new Set(ROWS.map(row => row['Customer Name'])).size, 40);

  const expected = {
    Furniture: ['Bookcases', 'Chairs', 'Furnishings', 'Tables'],
    'Office Supplies': ['Appliances', 'Art', 'Binders', 'Paper'],
    Technology: ['Accessories', 'Copiers', 'Machines', 'Phones'],
  };
  assert.deepEqual([...new Set(ROWS.map(row => row.Category))].sort(), Object.keys(expected).sort());
  for (const [category, subcategories] of Object.entries(expected)) {
    const actual = ROWS
      .filter(row => row.Category === category)
      .map(row => row['Sub-Category']);
    assert.deepEqual([...new Set(actual)].sort(), [...subcategories].sort());
  }
});

test('row generation is deterministic across independent module instances', async () => {
  const reloaded = await import('./data.mjs?determinism=1');
  assert.notEqual(reloaded.ROWS, ROWS);
  assert.deepEqual(reloaded.ROWS, ROWS);
});

test('function catalog has 40 unique, documented functions in all categories', () => {
  assert.equal(FUNCTIONS.length, 40);
  assert.equal(new Set(FUNCTIONS.map(fn => fn.name)).size, 40);
  assert.deepEqual([...new Set(FUNCTIONS.map(fn => fn.category))].sort(), [
    'Aggregate', 'Date', 'Logical', 'Number', 'String', 'Table Calculation',
  ]);
  for (const fn of FUNCTIONS) {
    assert.deepEqual(Object.keys(fn), ['name', 'category', 'syntax', 'description']);
    assert.ok(fn.syntax.includes(fn.name));
    assert.ok(fn.description.length > 10);
  }
});
