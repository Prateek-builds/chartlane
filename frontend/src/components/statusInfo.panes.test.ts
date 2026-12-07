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

function makeSeveralMeasureResult(): QueryResult {
  const region = makeColumn({
    key: 'region',
    name: 'Region',
    field: 'Region',
    shelf: 'rows',
  });
  const sales = makeColumn({
    key: 'sales',
    name: 'SUM(Sales)',
    field: 'Sales',
    shelf: 'columns',
    type: 'real',
    role: 'measure',
    discrete: false,
    agg: 'SUM',
  });
  const profit = makeColumn({
    key: 'profit',
    name: 'SUM(Profit)',
    field: 'Profit',
    shelf: 'columns',
    type: 'real',
    role: 'measure',
    discrete: false,
    agg: 'SUM',
  });

  return makeResult(
    [region, sales, profit],
    [
      ['East', 100, 10],
      ['West', 200, 20],
      ['North', 300, 30],
      ['South', 400, 40],
    ],
  );
}

function renderStatus(result: QueryResult, dualAxis = false): string {
  return renderToStaticMarkup(
    createElement(StatusBar, {
      sheet: { ...sheet, dualAxis },
      result,
    }),
  );
}

describe('statusInfo measure panes', () => {
  it('multiplies marks and columns for several measures on the columns shelf', () => {
    const result = makeSeveralMeasureResult();

    expect(statusInfo(sheet, result)).toEqual({
      marks: 8,
      rows: 4,
      columns: 2,
      sum: null,
      ms: 0,
    });
    expect(renderStatus(result)).toContain('8 marks | 4 rows by 2 columns');
  });

  it('leaves the status unchanged when dual axis is enabled', () => {
    const result = makeSeveralMeasureResult();
    const dualAxisSheet = { ...sheet, dualAxis: true };

    expect(statusInfo(dualAxisSheet, result)).toMatchObject({
      marks: 4,
      rows: 4,
      columns: 1,
    });
    expect(renderStatus(result, true)).toContain(
      '4 marks | 4 rows by 1 column',
    );
  });
});
