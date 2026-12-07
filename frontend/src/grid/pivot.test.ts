// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { MEASURE_NAMES, MEASURE_VALUES, emptySheet } from '../types';
import type {
  Agg,
  FieldRole,
  Pill,
  QueryColumn,
  QueryResult,
  QueryShelf,
  QueryTotals,
  QueryValue,
  SheetSpec,
} from '../types';
import { buildCrosstab, exportCsv, flattenRows } from './pivot';

function pill(field: string, agg: Agg = 'NONE', discrete = agg === 'NONE'): Pill {
  return { field, agg, discrete, date: null, tableCalc: null, alias: null };
}

function column(
  key: string,
  name: string,
  field: string,
  shelf: QueryShelf,
  role: FieldRole,
  agg: Agg = role === 'measure' ? 'SUM' : 'NONE',
): QueryColumn {
  return {
    key,
    name,
    field,
    shelf,
    type: role === 'measure' ? 'real' : 'string',
    role,
    discrete: role === 'dimension',
    agg,
  };
}

function query(
  columns: QueryColumn[],
  rows: QueryValue[][],
  measureNames: string[] = [],
  totals: QueryTotals = { grand: [], sub: [] },
): QueryResult {
  return { columns, rows, measureNames, totals, sql: '', ms: 0, warnings: [] };
}

function salesSheet(): SheetSpec {
  const sheet = emptySheet('ds');
  sheet.columns = [pill('Sales', 'SUM', false)];
  return sheet;
}

const sales = column('sales', 'SUM(Sales)', 'Sales', 'columns', 'measure');

describe('crosstab layout', () => {
  it('lays out one dimension and one measure, flattens and exports', () => {
    const sheet = salesSheet();
    sheet.rows = [pill('Category')];
    const result = query(
      [column('cat', 'Category', 'Category', 'rows', 'dimension'), sales],
      [['B', 2], ['A', 1]],
    );

    const ct = buildCrosstab(sheet, result);
    expect(ct.rowHeaders.map((node) => node.label)).toEqual(['A', 'B']);
    expect(ct.rowLabels).toEqual(['Category']);
    expect(ct.cells.map((row) => row[0]?.values[0]?.value)).toEqual([1, 2]);
    expect(flattenRows(ct)).toHaveLength(2);
    expect(exportCsv(ct)).toBe('Category,Value\nA,1\nB,2');
  });

  it('nests two row dimensions and emits rowSpan collapse flags', () => {
    const sheet = salesSheet();
    sheet.rows = [pill('Region'), pill('Category')];
    const result = query(
      [
        column('region', 'Region', 'Region', 'rows', 'dimension'),
        column('cat', 'Category', 'Category', 'rows', 'dimension'),
        sales,
      ],
      [['East', 'B', 2], ['West', 'A', 4], ['East', 'A', 1]],
    );

    const ct = buildCrosstab(sheet, result);
    expect(ct.rowHeaders[0]?.label).toBe('East');
    expect(ct.rowHeaders[0]?.span).toBe(2);
    expect(ct.rowHeaders[0]?.children.map((node) => node.label)).toEqual(['A', 'B']);
    expect(ct.flatRows).toHaveLength(3);
    expect(ct.flatRows[0]?.headers[0]?.rowSpan).toBe(2);
    expect(ct.flatRows[1]?.headers[0]?.collapsed).toBe(true);
    expect(ct.flatRows[1]?.headers[0]?.rowSpan).toBe(0);
  });

  it('places a dimension on columns and sorts its headers', () => {
    const sheet = emptySheet('ds');
    sheet.rows = [pill('Sales', 'SUM', false)];
    sheet.columns = [pill('Region')];
    const result = query(
      [
        column('region', 'Region', 'Region', 'columns', 'dimension'),
        column('sales', 'SUM(Sales)', 'Sales', 'rows', 'measure'),
      ],
      [['West', 3], ['East', 2]],
    );

    const ct = buildCrosstab(sheet, result);
    expect(ct.colHeaders.map((node) => node.label)).toEqual(['East', 'West']);
    expect(ct.colLabels).toEqual(['Region']);
    expect(ct.rowDepth).toBe(0);
    expect(ct.cells[0]?.map((cell) => cell?.values[0]?.value)).toEqual([2, 3]);
  });

  it('uses long-form Measure Names and Measure Values as innermost headers', () => {
    const sheet = emptySheet('ds');
    sheet.rows = [pill('Category')];
    sheet.columns = [pill(MEASURE_NAMES)];
    sheet.measureValues = [pill('Sales', 'SUM', false), pill('Profit', 'SUM', false)];
    const result = query(
      [
        column('cat', 'Category', 'Category', 'rows', 'dimension'),
        column('names', 'Measure Names', MEASURE_NAMES, 'columns', 'dimension'),
        column('values', 'Measure Values', MEASURE_VALUES, 'measure_values', 'measure', 'NONE'),
      ],
      [
        ['East', 'SUM(Sales)', 10],
        ['East', 'SUM(Profit)', 2],
        ['West', 'SUM(Sales)', 20],
        ['West', 'SUM(Profit)', 4],
      ],
      ['SUM(Sales)', 'SUM(Profit)'],
    );

    const ct = buildCrosstab(sheet, result);
    expect(ct.colHeaders.map((node) => node.label)).toEqual(['SUM(Sales)', 'SUM(Profit)']);
    expect(ct.cells[0]?.map((cell) => cell?.values[0]?.value)).toEqual([10, 2]);
    expect(ct.cells[1]?.map((cell) => cell?.values[0]?.value)).toEqual([20, 4]);
    expect(ct.cells[0]?.[0]?.values).toHaveLength(1);
    expect(ct.cells[0]?.[1]?.values[0]?.name).toBe('SUM(Profit)');
  });

  it('adds subtotals after outer groups and trailing grand totals', () => {
    const sheet = salesSheet();
    sheet.rows = [pill('Region'), pill('Category')];
    sheet.totals = { grandRow: true, grandColumn: true, subtotals: true };
    const result = query(
      [
        column('region', 'Region', 'Region', 'rows', 'dimension'),
        column('cat', 'Category', 'Category', 'rows', 'dimension'),
        sales,
      ],
      [['East', 'A', 1], ['East', 'B', 2], ['West', 'A', 4]],
    );

    const ct = buildCrosstab(sheet, result);
    expect(ct.rowHeaders.map((node) => node.label)).toEqual([
      'East',
      'East Total',
      'West',
      'West Total',
      'Grand Total',
    ]);
    expect(ct.colHeaders.at(-1)?.label).toBe('Grand Total');
    expect(ct.cells.map((row) => row[0]?.values[0]?.value)).toEqual([1, 2, 3, 4, 4, 7]);
    expect(ct.cells[0]?.[1]?.values[0]?.value).toBe(1);
    expect(ct.cells[5]?.[1]?.values[0]?.value).toBe(7);
    expect(ct.flatRows[2]?.isTotal).toBe(true);
  });

  it('attaches the colour shelf value to the cell mark', () => {
    const sheet = salesSheet();
    sheet.rows = [pill('Category')];
    sheet.marks.color = pill('Region');
    const result = query(
      [
        column('cat', 'Category', 'Category', 'rows', 'dimension'),
        sales,
        column('color', 'Region', 'Region', 'color', 'dimension'),
      ],
      [['A', 1, 'red']],
    );

    const ct = buildCrosstab(sheet, result);
    expect(ct.cells[0]?.[0]?.mark?.color).toBe('red');
    expect(ct.cells[0]?.[0]?.values[0]?.value).toBe(1);
  });
});

describe('several date parts of one field on a shelf', () => {
  it('keeps YEAR and QUARTER headers apart', async () => {
    const { buildCrosstab: buildPivot } = await import('./pivot');
    const col = (key: string, name: string) => ({ key, name, field: 'Order Date', shelf: 'columns', type: 'integer', role: 'dimension', discrete: true, agg: 'NONE' });
    const pill = (part: string) => ({ field: 'Order Date', agg: 'NONE', discrete: true, date: { part, mode: 'part' }, tableCalc: null, alias: null });
    const sales = { field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null };
    const sheet: any = { rows: [sales], columns: [pill('year'), pill('quarter')], marks: { type: 'text' }, measureValues: [], filters: [], sort: [], totals: {} };
    const result: any = { columns: [col('c0', 'YEAR(Order Date)'), col('c1', 'QUARTER(Order Date)'), { key: 'c2', name: 'SUM(Sales)', field: 'Sales', shelf: 'rows', type: 'real', role: 'measure', discrete: false, agg: 'SUM' }], rows: [[2022, 1, 10], [2022, 2, 20]], measureNames: [], totals: { grand: [], sub: [] } };
    const model: any = buildPivot(sheet, result);
    const text = JSON.stringify(model);
    expect(text).toContain('"label":"Q1"');
    expect(text).toContain('"label":"Q2"');
  });
});

describe('quarter and month pair correctly', () => {
  it('January, February and March sit under Q1 (engine months are 1-based)', async () => {
    const { buildCrosstab: build } = await import('./pivot');
    const col = (key: string, part: string) => ({ key, name: `${part.toUpperCase()}(Order Date)`, field: 'Order Date', shelf: 'columns', type: 'integer', role: 'dimension', discrete: true, agg: 'NONE' });
    const pill = (part: string) => ({ field: 'Order Date', agg: 'NONE', discrete: true, date: { part, mode: 'part' }, tableCalc: null, alias: null });
    const sales = { field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null };
    const sheet: any = { rows: [sales], columns: [pill('quarter'), pill('month')], marks: { type: 'text' }, measureValues: [], filters: [], sort: [], totals: {} };
    const rows = [[1, 1, 5], [1, 2, 6], [1, 3, 7], [2, 4, 8], [2, 5, 9]];
    const result: any = { columns: [col('c0', 'quarter'), col('c1', 'month'), { key: 'c2', name: 'SUM(Sales)', field: 'Sales', shelf: 'rows', type: 'real', role: 'measure', discrete: false, agg: 'SUM' }], rows, measureNames: [], totals: { grand: [], sub: [] } };
    const ct: any = build(sheet, result);
    const q1 = ct.colHeaders.find((h: any) => h.label === 'Q1');
    const q2 = ct.colHeaders.find((h: any) => h.label === 'Q2');
    expect(q1.children.map((c: any) => c.label)).toEqual(['January', 'February', 'March']);
    expect(q2.children.map((c: any) => c.label)).toEqual(['April', 'May']);
  });
});
