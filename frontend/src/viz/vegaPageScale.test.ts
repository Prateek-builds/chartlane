// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { expect, it } from 'vitest';
import { buildVegaSpec } from './vegaSpec';
import { emptySheet } from '../types';
import type { Pill, QueryResult } from '../types';

const dim = (field: string): Pill => ({ field, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null }) as Pill;
const measure = (field: string): Pill => ({ field, agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null }) as Pill;
const col = (key: string, field: string, shelf: string, role: string) => ({ key, name: role === 'measure' ? `SUM(${field})` : field, field, shelf, type: role === 'measure' ? 'real' : 'string', role, discrete: role !== 'measure', agg: role === 'measure' ? 'SUM' : 'NONE' });

function result(): QueryResult {
  return {
    columns: [col('c0', 'Category', 'columns', 'dimension'), col('c1', 'Segment', 'columns', 'dimension'), col('c2', 'Sales', 'rows', 'measure'), col('c3', 'Profit', 'rows', 'measure')],
    rows: [['A', 'x', 10, 1], ['A', 'y', 20, 2], ['B', 'x', 5, 3]],
    measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
  } as unknown as QueryResult;
}

it('two measures on Rows beside facets keep each measure range over all pages (hidden min/max points per pane)', () => {
  const sheet = emptySheet('ds');
  sheet.columns = [dim('Category'), dim('Segment')];
  sheet.rows = [measure('Sales'), measure('Profit')];
  sheet.pageExtents = { c2: [0, 500], c3: [-5, 90] };
  const spec = buildVegaSpec(sheet, result(), { width: 600, height: 400 }) as any;
  const ext = spec.data.values.filter((v: any) => v.__ext);
  expect(ext).toHaveLength(2);
  expect(ext.map((v: any) => [v.c2, v.c3])).toEqual([[0, -5], [500, 90]]);
  const layers = spec.spec.layer;
  expect(layers).toHaveLength(2);
  expect(layers[0].transform).toEqual([{ filter: '!datum.__ext' }]);
  expect(layers[1].mark.opacity).toBe(0);
  // the extent layer is never a real mark: not interactive, no tooltip
  expect(layers[1].mark.interactive).toBe(false);
  expect(layers[1].mark.tooltip).toBeNull();
  expect(layers[1].encoding.tooltip).toBeNull();
  // without extents nothing changes
  const plain = buildVegaSpec({ ...sheet, pageExtents: undefined }, result(), { width: 600, height: 400 }) as any;
  expect(plain.spec.layer).toBeUndefined();
  expect(plain.data.values.some((v: any) => v.__ext)).toBe(false);
});
