// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { emptySheet } from '../types';
import type { QueryColumn, QueryResult, QueryValue } from '../types';
import { StatusBar } from './StatusBar';
import { statusInfo } from './statusInfo';

const sheet = emptySheet('test');

function makeColumn(overrides: Partial<QueryColumn> = {}): QueryColumn {
  return {
    key: 'dimension',
    name: 'Dimension',
    field: 'Dimension',
    shelf: 'detail',
    type: 'string',
    role: 'dimension',
    discrete: true,
    agg: 'NONE',
    ...overrides,
  };
}

function makeResult(
  columns: QueryColumn[],
  rows: QueryValue[][] = [],
  ms = 0,
): QueryResult {
  return {
    columns,
    rows,
    measureNames: [],
    totals: { grand: [], sub: [] },
    sql: '',
    ms,
    warnings: [],
  };
}

function renderStatus(result: QueryResult | null): string {
  return renderToStaticMarkup(createElement(StatusBar, { sheet, result }));
}

describe('statusInfo', () => {
  it('returns empty status information when there is no result', () => {
    expect(statusInfo(sheet, null)).toEqual({
      marks: 0,
      rows: 1,
      columns: 1,
      sum: null,
      ms: null,
    });
  });

  it('counts marks and distinct discrete dimension combinations by shelf', () => {
    const columns = [
      makeColumn({
        key: 'region',
        name: 'Region',
        field: 'Region',
        shelf: 'rows',
      }),
      makeColumn({
        key: 'category',
        name: 'Category',
        field: 'Category',
        shelf: 'rows',
      }),
      makeColumn({
        key: 'year',
        name: 'Year',
        field: 'Year',
        shelf: 'columns',
        type: 'integer',
      }),
      makeColumn({
        key: 'order-date',
        name: 'Order Date',
        field: 'Order Date',
        shelf: 'columns',
        type: 'date',
        discrete: false,
      }),
    ];
    const result = makeResult(
      columns,
      [
        ['East', 'A', 2023, '2023-01-01'],
        ['East', 'A', 2023, '2023-01-02'],
        ['East', 'B', 2023, '2023-01-01'],
        ['West', 'A', 2024, '2024-01-01'],
        ['West', 'A', 2024, '2024-01-01'],
      ],
      7,
    );

    expect(statusInfo(sheet, result)).toEqual({
      marks: 5,
      rows: 3,
      columns: 2,
      sum: null,
      ms: 7,
    });
  });

  it('keeps row and column counts at least one', () => {
    const emptyResult = makeResult(
      [makeColumn({ shelf: 'rows' })],
      [],
    );
    expect(statusInfo(sheet, emptyResult)).toMatchObject({
      rows: 1,
      columns: 1,
    });

    const noDiscreteShelfDimensions = makeResult(
      [
        makeColumn({
          key: 'date',
          shelf: 'rows',
          type: 'date',
          discrete: false,
        }),
        makeColumn({ key: 'color', shelf: 'color' }),
      ],
      [
        ['2024-01-01', 'red'],
        ['2024-01-02', 'blue'],
      ],
    );
    expect(statusInfo(sheet, noDiscreteShelfDimensions)).toMatchObject({
      rows: 1,
      columns: 1,
    });
  });

  it('sums a single SUM measure while ignoring null cells', () => {
    const sales = makeColumn({
      key: 'sales',
      name: 'SUM(Sales)',
      field: 'Sales',
      shelf: 'measure_values',
      type: 'real',
      role: 'measure',
      discrete: false,
      agg: 'SUM',
    });
    const info = statusInfo(
      sheet,
      makeResult([sales], [[100], [null], [200.5], [-50]], 42),
    );

    expect(info.sum).toEqual({ label: 'SUM(Sales)', value: 250.5 });
    expect(info.marks).toBe(4);
    expect(info.ms).toBe(42);
  });

  it('supports COUNT and rejects unsupported or ambiguous measure summaries', () => {
    const count = makeColumn({
      key: 'orders',
      name: 'COUNT(Orders)',
      field: 'Orders',
      shelf: 'measure_values',
      type: 'integer',
      role: 'measure',
      discrete: false,
      agg: 'COUNT',
    });
    expect(
      statusInfo(sheet, makeResult([count], [[1], [null], [1]])).sum,
    ).toEqual({ label: 'COUNT(Orders)', value: 2 });

    const average = makeColumn({
      ...count,
      name: 'AVG(Orders)',
      agg: 'AVG',
    });
    expect(statusInfo(sheet, makeResult([average], [[1], [2]])).sum).toBeNull();

    const profit = makeColumn({
      key: 'profit',
      name: 'SUM(Profit)',
      field: 'Profit',
      shelf: 'measure_values',
      type: 'real',
      role: 'measure',
      discrete: false,
      agg: 'SUM',
    });
    const sales = makeColumn({
      ...profit,
      key: 'sales',
      name: 'SUM(Sales)',
      field: 'Sales',
    });
    expect(
      statusInfo(sheet, makeResult([sales, profit], [[10, 2]])).sum,
    ).toBeNull();
  });
});

describe('StatusBar', () => {
  it('rounds the sum to a whole number with thousands separators', () => {
    const sales = makeColumn({
      key: 'sales',
      name: 'SUM(Sales)',
      field: 'Sales',
      shelf: 'measure_values',
      type: 'real',
      role: 'measure',
      discrete: false,
      agg: 'SUM',
    });
    const markup = renderStatus(
      makeResult([sales], [[60225918.6]], 12),
    );

    expect(markup).toContain(
      '1 mark | 1 row by 1 column | SUM(Sales): 60,225,919',
    );
    expect(markup).toContain('12 ms');
  });

  it('pluralises marks and rows while keeping a single column singular', () => {
    const region = makeColumn({
      key: 'region',
      name: 'Region',
      field: 'Region',
      shelf: 'rows',
    });
    const markup = renderStatus(
      makeResult(
        [region],
        [['East'], ['West'], ['North'], ['South']],
      ),
    );

    expect(markup).toContain('4 marks | 4 rows by 1 column');
  });

  it('keeps a single row singular and pluralises multiple columns', () => {
    const columns = [
      makeColumn({
        key: 'region',
        name: 'Region',
        field: 'Region',
        shelf: 'rows',
      }),
      makeColumn({
        key: 'year',
        name: 'Year',
        field: 'Year',
        shelf: 'columns',
        type: 'integer',
      }),
    ];
    const markup = renderStatus(
      makeResult(columns, [
        ['East', 2023],
        ['East', 2024],
      ]),
    );

    expect(markup).toContain('2 marks | 1 row by 2 columns');
  });
});

describe('status bar and table calculations', () => {
  it('does not sum a table calculation', () => {
    const sheet = { ...emptySheet('ds'), columns: [({ field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: { type: 'running_total', computeUsing: 'table_down' }, alias: null } as never)] };
    const result = {
      columns: [{ key: 'c0', name: 'SUM(Sales)', field: 'Sales', shelf: 'columns', type: 'real', role: 'measure', discrete: false, agg: 'SUM' }],
      rows: [[1], [3], [6]], measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 1, warnings: [],
    } as never;
    expect(statusInfo(sheet, result).sum).toBeNull();
  });
});
