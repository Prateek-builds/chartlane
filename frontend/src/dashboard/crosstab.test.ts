// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import type { Filter, QueryResult } from '../types';
import { planDownload, quickFiltersJson, resultToSpreadsheetXml } from './crosstab';

const result = {
  columns: [{ name: 'Region' }, { name: 'SUM(Sales)' }],
  rows: [['East & West', 10], [null, 2.5]],
} as unknown as QueryResult;

const cat = (field: string, values: string[], exclude = false): Filter =>
  ({ field: { field, agg: 'NONE', discrete: true }, kind: 'categorical', context: false, values, exclude, show: false }) as Filter;

describe('crosstab download helpers', () => {
  it('writes an Excel-readable XML with numbers, strings, empty cells and escaping', () => {
    const xml = resultToSpreadsheetXml(result, 'Sales: by/Region?');
    expect(xml).toContain('ss:Name="Sales  by Region "');
    expect(xml).toContain('<Data ss:Type="String">East &amp; West</Data>');
    expect(xml).toContain('<Data ss:Type="Number">2.5</Data>');
    expect(xml).toContain('<Cell/>');
  });

  it('serialises the current categorical filters for the server renderer, skipping "all values"', () => {
    const json = quickFiltersJson([cat('Region', ['West']), cat('Region', ['West']), cat('Segment', [], true)]);
    expect(JSON.parse(json)).toEqual([{ field: 'Region', values: ['West'], exclude: false }]);
    expect(quickFiltersJson([])).toBe('');
  });

  it('plans each download format', () => {
    expect(planDownload({ format: 'pdf' }, ['A'], true)).toEqual({ kind: 'server', format: 'pdf' });
    expect(planDownload({ format: 'image' }, ['A'], true)).toEqual({ kind: 'server', format: 'png' });
    expect(planDownload({ format: 'image' }, ['A'], false)).toEqual({ kind: 'print' });
    expect(planDownload({ format: 'data' }, ['A'], true)).toEqual({ kind: 'sheet', format: 'data', sheet: 'A' });
    expect(planDownload({ format: 'crosstab', target: { sheet: 'B' } }, ['A', 'B'], false)).toEqual({ kind: 'sheet', format: 'crosstab', sheet: 'B' });
    expect(planDownload({}, ['A', 'B'], false)).toEqual({ kind: 'choose', format: 'data', sheets: ['A', 'B'] });
    expect(planDownload({}, [], false)).toEqual({ kind: 'none' });
  });
});
