// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { expect, it } from 'vitest';
import { dateTooltipFormat } from './dateTooltip';
import { applyTooltipText } from './vegaMarks';
import { buildVegaSpec } from './vegaSpec';
import { emptySheet } from '../types';
import type { Pill, QueryColumn, QueryResult } from '../types';

const datePill = (part: string): Pill =>
  ({ field: 'Order Date', agg: 'NONE', discrete: false, date: { mode: 'trunc', part }, tableCalc: null, alias: null }) as unknown as Pill;
const dateCol = (name: string): QueryColumn =>
  ({ key: 'c0', name, field: 'Order Date', shelf: 'columns', type: 'date', role: 'dimension', discrete: false, agg: 'NONE' }) as QueryColumn;

it('formats exact dates like Tableau, wherever the pill sits (Tooltip card included)', () => {
  const sheet = emptySheet('ds');
  sheet.marks.tooltip = [datePill('month')];
  const column = dateCol('MONTH(Order Date)');
  expect(dateTooltipFormat(column, sheet)).toBe('%B %Y');
  sheet.marks.tooltip = [datePill('year')];
  expect(dateTooltipFormat(dateCol('Order Date'), sheet)).toBe('%Y');
  sheet.marks.tooltip = [datePill('day')];
  expect(dateTooltipFormat(dateCol('DAY(Order Date)'), sheet)).toBe('%B %-d, %Y');
  expect(dateTooltipFormat({ ...column, type: 'string' } as QueryColumn, sheet)).toBeNull();
});

it('custom tooltip text formats its date tokens', () => {
  const sheet = emptySheet('ds');
  sheet.columns = [datePill('month')];
  sheet.marks.tooltipText = 'Month: <MONTH(Order Date)>';
  const out = applyTooltipText({ mark: 'bar', encoding: {} }, sheet, [dateCol('MONTH(Order Date)')]) as any;
  expect(out.transform[0].calculate).toContain('timeFormat(datum["c0"], "%B %Y")');
});

it('the Tooltip card shows an exact date formatted', () => {
  const sheet = emptySheet('ds');
  sheet.columns = [datePill('month')];
  sheet.marks.tooltip = [datePill('month')];
  const query = {
    columns: [{ ...dateCol('MONTH(Order Date)') }, { key: 'c1', name: 'SUM(Sales)', field: 'Sales', shelf: 'rows', type: 'real', role: 'measure', discrete: false, agg: 'SUM' }, { ...dateCol('MONTH(Order Date)'), key: 'c2', shelf: 'tooltip' }],
    rows: [[1640995200000, 10, 1640995200000]],
    measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
  } as unknown as QueryResult;
  const spec = buildVegaSpec(sheet, query, { width: 400, height: 300 }) as any;
  const json = JSON.stringify(spec);
  expect(json).toContain('"format":"%B %Y"');
});
