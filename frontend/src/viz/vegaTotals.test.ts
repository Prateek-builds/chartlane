// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { expect, it } from 'vitest';
import { buildVegaSpec } from './vegaSpec';
import { emptySheet } from '../types';
import type { Pill, QueryResult } from '../types';

function chart(totalsOn: boolean) {
  const sheet = emptySheet('ds');
  sheet.marks.type = 'bar';
  sheet.columns = [{ field: 'Category', agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null } as Pill];
  sheet.rows = [{ field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null } as Pill];
  sheet.totals = { ...sheet.totals, grandRow: totalsOn, grandColumn: totalsOn };
  const result = {
    columns: [
      { key: 'c0', name: 'Category', field: 'Category', shelf: 'columns', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
      { key: 'c1', name: 'SUM(Sales)', field: 'Sales', shelf: 'rows', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
    ],
    rows: [['Furniture', 10], ['Technology', 30], ['Office', 5]],
    measureNames: [], totals: { grand: [[null, 45]], sub: [] }, sql: '', ms: 0, warnings: [],
  } as unknown as QueryResult;
  return buildVegaSpec(sheet, result, { width: 400, height: 300 }) as any;
}

it('Totals on: a Grand Total mark is added and stays last on the axis', () => {
  const spec = chart(true);
  expect(spec.data.values.at(-1)).toMatchObject({ c0: 'Grand Total', c1: 45 });
  expect(spec.encoding.x.scale.domain).toEqual(['Furniture', 'Office', 'Technology', 'Grand Total']);
});

it('Totals off: no extra mark', () => {
  const spec = chart(false);
  expect(spec.data.values).toHaveLength(3);
});
