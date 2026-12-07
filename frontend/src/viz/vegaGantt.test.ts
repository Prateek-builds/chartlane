// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { expect, it } from 'vitest';
import { buildVegaSpec } from './vegaSpec';
import { emptySheet } from '../types';
import type { Pill, QueryResult } from '../types';

const dateColumn = (discrete: boolean) => ({ key: 'c0', name: discrete ? 'Order Date' : 'MONTH(Order Date)', field: 'Order Date', shelf: 'columns', type: 'date', role: 'dimension', discrete, agg: 'NONE' });
const sizeColumn = { key: 'c1', name: 'SUM(Sales)', field: 'Sales', shelf: 'size', type: 'real', role: 'measure', discrete: false, agg: 'SUM' };
const rowsColumn = { key: 'c2', name: 'Segment', field: 'Segment', shelf: 'rows', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' };

function gantt(discrete: boolean) {
  const sheet = emptySheet('ds');
  sheet.marks.type = 'gantt';
  sheet.columns = [{ field: 'Order Date', agg: 'NONE', discrete, date: discrete ? null : { mode: 'trunc', part: 'month' }, tableCalc: null, alias: null } as unknown as Pill];
  sheet.rows = [{ field: 'Segment', agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null } as Pill];
  sheet.marks.size = { field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null } as Pill;
  const result = {
    columns: [dateColumn(discrete), rowsColumn, sizeColumn],
    rows: [
      [discrete ? '2022' : '2022-01-01T00:00:00', 'Consumer', 10],
      [discrete ? '2023' : '2022-02-01T00:00:00', 'Consumer', 20],
    ],
    measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
  } as unknown as QueryResult;
  return buildVegaSpec(sheet, result, { width: 400, height: 200 }) as any;
}

it('a continuous start gets an end (start + Size days)', () => {
  const spec = gantt(false);
  expect(JSON.stringify(spec)).toContain('"x2"');
  expect(spec.data.values[0].c0__end).toBe('2022-01-11T00:00:00.000Z');
});

it('a discrete start does not get an end: no stray Size values on the axis', () => {
  const spec = gantt(true);
  expect(JSON.stringify(spec)).not.toContain('"x2"');
  expect(spec.data.values[0].c0__end).toBeUndefined();
});

it('a Size in the millions does not stretch the axis: bars are drawn in proportion, shorter than the gap between starts', () => {
  const sheet = emptySheet('ds');
  sheet.marks.type = 'gantt';
  sheet.columns = [{ field: 'Order Date', agg: 'NONE', discrete: false, date: { mode: 'trunc', part: 'month' }, tableCalc: null, alias: null } as unknown as Pill];
  sheet.marks.size = { field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null } as Pill;
  const result = {
    columns: [dateColumn(false), sizeColumn],
    rows: [['2022-01-01T00:00:00', 815171], ['2022-06-01T00:00:00', 900000], ['2022-12-01T00:00:00', 700000]],
    measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
  } as unknown as QueryResult;
  const spec = buildVegaSpec(sheet, result, { width: 400, height: 200 }) as any;
  const x = spec.encoding.x;
  expect(x.scale.domain[0]).toBe('2022-01-01T00:00:00.000Z');
  expect(Date.parse(x.scale.domain[1])).toBeLessThan(Date.parse('2023-06-01'));
  // no bar reaches the next start: they stay separate marks
  const [a, b] = spec.data.values;
  expect(Date.parse(a.c0__end)).toBeLessThan(Date.parse(b.c0));
  expect(spec.mark.clip).toBe(true);
  for (const value of spec.data.values) expect(Date.parse(value.c0__end)).toBeLessThanOrEqual(Date.parse(x.scale.domain[1]));
  // every bar keeps its own start
  expect(spec.data.values.map((v: any) => v.c0)).toEqual(['2022-01-01T00:00:00', '2022-06-01T00:00:00', '2022-12-01T00:00:00']);
});

it('a waterfall: the continuous start is on Rows (running total) and Size is the signed length', () => {
  const sheet = emptySheet('ds');
  sheet.marks.type = 'gantt';
  sheet.columns = [{ field: 'Category', agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null } as Pill];
  sheet.rows = [{ field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null } as Pill];
  sheet.marks.size = { field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null } as Pill;
  const cat = { key: 'c0', name: 'Category', field: 'Category', shelf: 'columns', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' };
  const running = { key: 'c1', name: 'SUM(Sales)', field: 'Sales', shelf: 'rows', type: 'real', role: 'measure', discrete: false, agg: 'SUM' };
  const size = { key: 'c2', name: 'Size', field: 'Sales', shelf: 'size', type: 'real', role: 'measure', discrete: false, agg: 'SUM' };
  const result = {
    columns: [cat, running, size],
    rows: [['A', 10, -10], ['B', 25, -15]],
    measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
  } as unknown as QueryResult;
  const spec = buildVegaSpec(sheet, result, { width: 400, height: 200 }) as any;
  expect(spec.encoding.y2).toMatchObject({ field: 'c1__end' });
  expect(spec.encoding.x2).toBeUndefined();
  expect(spec.data.values.map((v: any) => v.c1__end)).toEqual([0, 10]);
});

it('the Path card orders the points of a line by its field', () => {
  const sheet = emptySheet('ds');
  sheet.marks.type = 'line';
  sheet.columns = [{ field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null } as Pill];
  sheet.rows = [{ field: 'Profit', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null } as Pill];
  sheet.marks.path = { field: 'Order ID', agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null } as Pill;
  const result = {
    columns: [
      { key: 'c0', name: 'SUM(Sales)', field: 'Sales', shelf: 'columns', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
      { key: 'c1', name: 'SUM(Profit)', field: 'Profit', shelf: 'rows', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
      { key: 'c2', name: 'Order ID', field: 'Order ID', shelf: 'tooltip', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
    ],
    rows: [[1, 2, 'a'], [3, 1, 'b']],
    measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
  } as unknown as QueryResult;
  const spec = buildVegaSpec(sheet, result, { width: 300, height: 200 }) as any;
  expect(spec.encoding.order).toMatchObject({ field: 'c2' });
  // the engine names the path columns: that wins
  const named = buildVegaSpec(sheet, { ...result, path: { columns: [2], fields: ['Order ID'], order: 'ascending' } } as QueryResult, { width: 300, height: 200 }) as any;
  expect(named.encoding.order).toMatchObject({ field: 'c2' });
});
