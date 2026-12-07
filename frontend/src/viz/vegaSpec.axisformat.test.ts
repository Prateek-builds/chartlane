// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { buildVegaSpec } from './vegaSpec';
import { emptySheet } from '../types';
import type { QueryResult } from '../types';

function result(): QueryResult {
  return {
    columns: [
      { key: 'c0', name: 'YEAR(Order Date)', field: 'Order Date', shelf: 'columns', type: 'integer', role: 'dimension', discrete: true, agg: 'NONE' },
      { key: 'c1', name: 'Sales YoY %', field: 'Sales', shelf: 'rows', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
    ],
    rows: [[2023, 0.16], [2024, 0.298]],
    measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 1, warnings: [],
  } as unknown as QueryResult;
}

describe('measure axis uses the user percent format', () => {
  it('formats the axis as a percent when the sheet formats the field as percent', () => {
    const sheet = emptySheet('ds');
    sheet.columns = [{ field: 'Order Date', agg: 'NONE', discrete: true, date: { part: 'year', mode: 'part' } } as never];
    sheet.rows = [{ field: 'Sales', agg: 'SUM', discrete: false, tableCalc: { type: 'percent_difference', computeUsing: 'table_across' } } as never];
    sheet.format = { Sales: { number: 'percent', decimals: 1 } };
    const spec = JSON.stringify(buildVegaSpec(sheet, result()));
    expect(spec).toContain('"format":".1%"');
    expect(spec).not.toContain(',.3~s');
  });
});

describe('colour on the discrete axis does not stack', () => {
  it('draws one bar per member (no stack) and labels them outside the bar', () => {
    const sheet = emptySheet('ds');
    sheet.rows = [{ field: 'Tier', agg: 'NONE', discrete: true } as never];
    sheet.columns = [{ field: 'Customers', agg: 'COUNTD', discrete: false } as never];
    sheet.marks.type = 'bar';
    sheet.marks.color = { field: 'Tier', agg: 'NONE', discrete: true } as never;
    sheet.marks.label = [{ field: 'Customers', agg: 'COUNTD', discrete: false } as never];
    const r = {
      columns: [
        { key: 'c0', name: 'Tier', field: 'Tier', shelf: 'rows', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
        { key: 'c1', name: 'COUNTD(Customers)', field: 'Customers', shelf: 'columns', type: 'integer', role: 'measure', discrete: false, agg: 'COUNTD' },
        { key: 'c2', name: 'Tier', field: 'Tier', shelf: 'color', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
        { key: 'c3', name: 'COUNTD(Customers)', field: 'Customers', shelf: 'label', type: 'integer', role: 'measure', discrete: false, agg: 'COUNTD' },
      ],
      rows: [['Gold', 240, 'Gold', 240]],
      measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 1, warnings: [],
    } as unknown as QueryResult;
    const text = JSON.stringify(buildVegaSpec(sheet, r));
    expect(text).not.toContain('"stack":"zero"');
    expect(text).not.toContain('"color":{"value":"#ffffff"}');
  });
});

describe('label uses its own number format', () => {
  it('formats a label with the sheet number format and its decimals', () => {
    const sheet = emptySheet('ds');
    sheet.rows = [{ field: 'Ship Mode', agg: 'NONE', discrete: true } as never];
    sheet.columns = [{ field: 'Avg Days', agg: 'NONE', discrete: false } as never];
    sheet.marks.type = 'bar';
    sheet.marks.label = [{ field: 'Avg Days', agg: 'NONE', discrete: false } as never];
    sheet.format = { 'Avg Days': { number: 'number', decimals: 1 } };
    const r = {
      columns: [
        { key: 'c0', name: 'Ship Mode', field: 'Ship Mode', shelf: 'rows', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
        { key: 'c1', name: 'Avg Days', field: 'Avg Days', shelf: 'columns', type: 'real', role: 'measure', discrete: false, agg: 'NONE' },
        { key: 'c2', name: 'Avg Days', field: 'Avg Days', shelf: 'label', type: 'real', role: 'measure', discrete: false, agg: 'NONE' },
      ],
      rows: [['Same Day', 2.18217, 2.18217]],
      measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 1, warnings: [],
    } as unknown as QueryResult;
    const text = JSON.stringify(buildVegaSpec(sheet, r));
    expect(text).toContain('"format":",.1f"');
  });
});

describe('discrete date part axis labels', () => {
  it('prints Q1 style quarter labels and month names through labelExpr', () => {
    for (const [part, needle] of [['quarter', "'Q' + datum.value"], ['month', 'January']] as const) {
      const sheet = emptySheet('ds');
      sheet.rows = [{ field: 'Order Date', agg: 'NONE', discrete: true, date: { part, mode: 'part' } } as never];
      sheet.columns = [{ field: 'Sales', agg: 'SUM', discrete: false } as never];
      sheet.marks.type = 'bar';
      const r = {
        columns: [
          { key: 'c0', name: `${part.toUpperCase()}(Order Date)`, field: 'Order Date', shelf: 'rows', type: 'integer', role: 'dimension', discrete: true, agg: 'NONE' },
          { key: 'c1', name: 'SUM(Sales)', field: 'Sales', shelf: 'columns', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
        ],
        rows: [[1, 10], [2, 20]],
        measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 1, warnings: [],
      } as unknown as QueryResult;
      expect(JSON.stringify(buildVegaSpec(sheet, r))).toContain(needle);
    }
  });
});

describe('measure before dimension on a shelf', () => {
  it('draws the discrete pill as the outer header (no collapsed chart)', () => {
    const sheet = emptySheet('ds');
    sheet.rows = [
      { field: 'Sales', agg: 'SUM', discrete: false } as never,
      { field: 'City', agg: 'NONE', discrete: true } as never,
    ];
    sheet.columns = [{ field: 'Category', agg: 'NONE', discrete: true } as never];
    sheet.marks.type = 'bar';
    const r = {
      columns: [
        { key: 'c0', name: 'SUM(Sales)', field: 'Sales', shelf: 'rows', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
        { key: 'c1', name: 'City', field: 'City', shelf: 'rows', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
        { key: 'c2', name: 'Category', field: 'Category', shelf: 'columns', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
      ],
      rows: [[1, 'Paris', 'A'], [2, 'Rome', 'A']],
      measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 1, warnings: [],
    } as unknown as QueryResult;
    const text = JSON.stringify(buildVegaSpec(sheet, r));
    expect(text).toContain('"field":"c1"');
    expect(text).toContain('"field":"c0"');
    expect(text).toContain('"title":"City"');
  });
});

describe('exact date labels and show missing values', () => {
  const dateResult = (): QueryResult => ({
    columns: [
      { key: 'c0', name: 'MONTH(Order Date)', field: 'Order Date', shelf: 'columns', type: 'date', role: 'dimension', discrete: true, agg: 'NONE' },
      { key: 'c1', name: 'SUM(Sales)', field: 'Sales', shelf: 'rows', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
    ],
    rows: [['2022-01-01', 10], ['2022-02-01', null], ['2022-03-01', 5]],
    measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
  } as unknown as QueryResult);
  const sheet = () => {
    const s = emptySheet('ds');
    s.columns = [{ field: 'Order Date', agg: 'NONE', discrete: true, date: { part: 'month', mode: 'trunc' } } as never];
    s.rows = [{ field: 'Sales', agg: 'SUM', discrete: false } as never];
    return s;
  };
  it('prints exact months as January 2022', () => {
    const text = JSON.stringify(buildVegaSpec(sheet(), dateResult()));
    expect(text).toContain("utcFormat(toDate(datum.value), '%B %Y')");
  });
  it('keeps the empty month in the x domain with Show Missing Values', () => {
    const s = sheet();
    s.showMissing = ['MONTH(Order Date)'];
    const spec: any = buildVegaSpec(s, dateResult());
    const text = JSON.stringify(spec);
    expect(text).toContain('"domain":["2022-01-01","2022-02-01","2022-03-01"]');
  });
});

describe('automatic axis format', () => {
  const col = { key: 'c1', name: 'Profit Ratio', field: 'Profit Ratio', shelf: 'columns', type: 'real', role: 'measure', discrete: false, agg: 'AGG' } as never;
  const res = (v: number[]) => ({ columns: [col], rows: v.map((x) => [x]) } as unknown as QueryResult);
  it('uses plain decimals for small values and SI only from 1,000 up', async () => {
    const { autoAxisFormat } = await import('./vegaSpec');
    expect(autoAxisFormat(col, res([0.03, 0.09]))).toBe('.2f');
    expect(autoAxisFormat(col, res([0.1]))).toBe('.2f');
    expect(autoAxisFormat(col, res([0.5]))).toBe('.1f');
    expect(autoAxisFormat(col, res([0.004]))).toBe('.3f');
    expect(autoAxisFormat(col, res([2.5]))).toBe(',.2~f');
    expect(autoAxisFormat(col, res([2.5e6]))).toBe(',.3~s');
    expect(autoAxisFormat(col, res([999]))).toBe(',.0f');
  });
});

describe('automatic mark with a date on a shelf', () => {
  const mk = (cols: any[], rows: any[]) => {
    const s = emptySheet('ds');
    s.columns = cols;
    s.rows = rows;
    return s;
  };
  const yearPill = { field: 'Order Date', agg: 'NONE', discrete: true, date: { part: 'year', mode: 'part' } } as never;
  const catPill = { field: 'Category', agg: 'NONE', discrete: true } as never;
  const sales = { field: 'Sales', agg: 'SUM', discrete: false } as never;
  const resultFor = (dimName: string, dimType: string, shelf: string) => ({
    columns: [
      { key: 'c0', name: dimName, field: dimName, shelf, type: dimType, role: 'dimension', discrete: true, agg: 'NONE' },
      { key: 'c1', name: 'SUM(Sales)', field: 'Sales', shelf: shelf === 'columns' ? 'rows' : 'columns', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
    ],
    rows: [[2022, 1], [2023, 2]], measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
  } as unknown as QueryResult);
  const mark = (spec: any): string => {
    const m = spec.mark ?? spec.layer?.[0]?.mark;
    return typeof m === 'string' ? m : m?.type;
  };
  it('draws a line for YEAR(Order Date) on Columns with SUM(Sales) on Rows', () => {
    expect(mark(buildVegaSpec(mk([yearPill], [sales]), resultFor('YEAR(Order Date)', 'integer', 'columns')))).toBe('line');
  });
  it('draws a line for a date on Rows with the measure on Columns', () => {
    expect(mark(buildVegaSpec(mk([sales], [yearPill]), resultFor('YEAR(Order Date)', 'integer', 'rows')))).toBe('line');
  });
  it('keeps bars for a plain dimension', () => {
    expect(mark(buildVegaSpec(mk([catPill], [sales]), resultFor('Category', 'string', 'columns')))).toBe('bar');
  });
});

describe('two measures on Rows next to Columns facets', () => {
  it('folds the measures into stacked panes (one facet row per measure)', () => {
    const s = emptySheet('ds');
    s.columns = [
      { field: 'Category', agg: 'NONE', discrete: true } as never,
      { field: 'Order Date', agg: 'NONE', discrete: true, date: { part: 'year', mode: 'part' } } as never,
    ];
    s.rows = [
      { field: 'Sales', agg: 'SUM', discrete: false } as never,
      { field: 'Profit', agg: 'SUM', discrete: false } as never,
    ];
    const col = (key: string, name: string, field: string, shelf: string, role: string, type: string, agg = 'NONE') =>
      ({ key, name, field, shelf, type, role, discrete: role === 'dimension', agg });
    const r = {
      columns: [
        col('c0', 'Category', 'Category', 'columns', 'dimension', 'string'),
        col('c1', 'YEAR(Order Date)', 'Order Date', 'columns', 'dimension', 'integer'),
        col('c2', 'SUM(Sales)', 'Sales', 'rows', 'measure', 'real', 'SUM'),
        col('c3', 'SUM(Profit)', 'Profit', 'rows', 'measure', 'real', 'SUM'),
      ],
      rows: [['A', 2022, 1, 2], ['B', 2022, 3, 4]], measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
    } as unknown as QueryResult;
    const spec: any = buildVegaSpec(s, r);
    expect(spec.transform[0]).toEqual({ fold: ['c2', 'c3'], as: ['__measure', '__value'] });
    expect(spec.facet.row.field).toBe('__measure');
    expect(spec.facet.column).toBeDefined();
    expect(spec.resolve.scale.y).toBe('independent');
  });
});

describe('automatic mark: only a date innermost makes a line', () => {
  const year = { field: 'Order Date', agg: 'NONE', discrete: true, date: { part: 'year', mode: 'part' } } as never;
  const cat = { field: 'Category', agg: 'NONE', discrete: true } as never;
  const sales = { field: 'Sales', agg: 'SUM', discrete: false } as never;
  const result = (): QueryResult => ({
    columns: [
      { key: 'c0', name: 'YEAR(Order Date)', field: 'Order Date', shelf: 'columns', type: 'integer', role: 'dimension', discrete: true, agg: 'NONE' },
      { key: 'c1', name: 'Category', field: 'Category', shelf: 'columns', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
      { key: 'c2', name: 'SUM(Sales)', field: 'Sales', shelf: 'rows', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
    ],
    rows: [[2022, 'A', 1], [2022, 'B', 2]], measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
  } as unknown as QueryResult);
  const markOf = (spec: any): string => {
    const find = (n: any): string | null => {
      if (!n || typeof n !== 'object') return null;
      if (n.mark) return typeof n.mark === 'string' ? n.mark : n.mark.type;
      for (const k of ['spec', 'layer', 'hconcat', 'vconcat']) {
        const c = n[k];
        const r = Array.isArray(c) ? find(c[0]) : find(c);
        if (r) return r;
      }
      return null;
    };
    return find(spec) ?? '';
  };
  it('YEAR then Category on Columns is a bar chart', () => {
    const s = emptySheet('ds');
    s.columns = [year, cat];
    s.rows = [sales];
    expect(markOf(buildVegaSpec(s, result()))).toBe('bar');
  });
  it('Category then YEAR on Columns is a line chart', () => {
    const s = emptySheet('ds');
    s.columns = [cat, year];
    s.rows = [sales];
    expect(markOf(buildVegaSpec(s, result()))).toBe('line');
  });
});

describe('sort by a measure becomes an explicit domain', () => {
  it('orders Category by SUM(Sales) in the scale domain (layer-proof)', () => {
    const s = emptySheet('ds');
    s.rows = [{ field: 'Category', agg: 'NONE', discrete: true } as never];
    s.columns = [{ field: 'Sales', agg: 'SUM', discrete: false } as never];
    s.sort = [{ field: 'Category', by: 'field', pill: s.columns[0] as never, direction: 'asc', order: [] }];
    const r = {
      columns: [
        { key: 'c0', name: 'Category', field: 'Category', shelf: 'rows', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
        { key: 'c1', name: 'SUM(Sales)', field: 'Sales', shelf: 'columns', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
      ],
      rows: [['Furniture', 16], ['Technology', 41], ['Office Supplies', 3]],
      measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
    } as unknown as QueryResult;
    const text = JSON.stringify(buildVegaSpec(s, r));
    expect(text).toContain('"domain":["Office Supplies","Furniture","Technology"]');
  });
});
