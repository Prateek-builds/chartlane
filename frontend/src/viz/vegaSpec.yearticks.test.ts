// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { buildVegaSpec } from './vegaSpec';
import { emptySheet } from '../types';
import type {
  Pill,
  QueryColumn,
  QueryResult,
  QueryValue,
  SheetSpec,
} from '../types';

type TestDatePart = 'year' | 'quarter' | 'month';

function datePill(part: TestDatePart): Pill {
  return {
    field: 'Order Date',
    agg: 'NONE',
    discrete: false,
    date: { part, mode: 'trunc' },
    tableCalc: null,
    alias: null,
  };
}

function salesPill(): Pill {
  return {
    field: 'Sales',
    agg: 'SUM',
    discrete: false,
    date: null,
    tableCalc: null,
    alias: null,
  };
}

function salesColumn(): QueryColumn {
  return {
    key: 'c1',
    name: 'SUM(Sales)',
    field: 'Sales',
    shelf: 'rows',
    type: 'real',
    role: 'measure',
    discrete: false,
    agg: 'SUM',
  };
}

function result(
  columns: QueryColumn[],
  rows: QueryValue[][],
): QueryResult {
  return {
    columns,
    rows,
    measureNames: [],
    totals: { grand: [], sub: [] },
    sql: '',
    ms: 0,
    warnings: [],
  };
}

function chartFor(
  part: TestDatePart,
  quantitativeYear = false,
): { sheet: SheetSpec; spec: any } {
  const sheet = emptySheet('ds');
  sheet.columns = [datePill(part)];
  sheet.rows = [salesPill()];
  sheet.marks.type = 'line';

  const dateColumn: QueryColumn = {
    key: 'c0',
    name: `${part.toUpperCase()}(Order Date)`,
    field: 'Order Date',
    shelf: 'columns',
    type: quantitativeYear ? 'integer' : 'datetime',
    role: quantitativeYear ? 'measure' : 'dimension',
    discrete: false,
    agg: 'NONE',
  };

  const temporalRows: Record<TestDatePart, QueryValue[][]> = {
    year: [
      ['2021-01-01T00:00:00.000Z', 10],
      ['2022-01-01T00:00:00.000Z', 20],
    ],
    quarter: [
      ['2021-01-01T00:00:00.000Z', 10],
      ['2021-04-01T00:00:00.000Z', 20],
    ],
    month: [
      ['2021-01-01T00:00:00.000Z', 10],
      ['2021-02-01T00:00:00.000Z', 20],
    ],
  };
  const rows = quantitativeYear
    ? [
        [2021, 10],
        [2022, 20],
      ]
    : temporalRows[part];

  const spec = buildVegaSpec(
    sheet,
    result([dateColumn, salesColumn()], rows),
  ) as any;
  return { sheet, spec };
}

describe('continuous date-part axis ticks', () => {
  it('uses only whole-year ticks on a temporal YEAR axis', () => {
    const { spec } = chartFor('year');

    expect(spec.encoding.x).toMatchObject({
      field: 'c0',
      type: 'temporal',
      title: 'YEAR(Order Date)',
    });
    expect(spec.encoding.x.axis).toEqual({
      title: 'YEAR(Order Date)',
      format: '%Y',
      tickCount: 'year',
    });
  });

  it('formats a quantitative integer YEAR axis without thousands separators', () => {
    const { spec } = chartFor('year', true);

    expect(spec.encoding.x).toMatchObject({
      field: 'c0',
      type: 'quantitative',
      title: 'YEAR(Order Date)',
    });
    expect(spec.encoding.x.axis).toEqual({
      title: 'YEAR(Order Date)',
      format: 'd',
      tickMinStep: 1,
    });
  });

  for (const part of ['quarter', 'month'] as const) {
    it(`uses ${part} ticks and quarter/month-start labels`, () => {
      const { spec } = chartFor(part);

      expect(spec.encoding.x.type).toBe('temporal');
      expect(spec.encoding.x.axis).toEqual({
        title: `${part.toUpperCase()}(Order Date)`,
        format: '%b %Y',
        tickCount: part,
      });
    });
  }

  it('does not apply continuous year ticks to a discrete YEAR pill', () => {
    const { sheet, spec } = chartFor('year');
    sheet.columns[0].discrete = true;

    const discreteSpec = buildVegaSpec(sheet, {
      columns: [
        {
          key: 'c0',
          name: 'YEAR(Order Date)',
          field: 'Order Date',
          shelf: 'columns',
          type: 'datetime',
          role: 'dimension',
          discrete: true,
          agg: 'NONE',
        },
        salesColumn(),
      ],
      rows: [
        ['2021-01-01T00:00:00.000Z', 10],
        ['2022-01-01T00:00:00.000Z', 20],
      ],
      measureNames: [],
      totals: { grand: [], sub: [] },
      sql: '',
      ms: 0,
      warnings: [],
    }) as any;

    expect(spec.encoding.x.axis.tickCount).toBe('year');
    expect(discreteSpec.encoding.x.type).toBe('ordinal');
    // No continuous tick settings; the exact year just prints as the year.
    expect(discreteSpec.encoding.x.axis).toEqual({
      title: 'YEAR(Order Date)',
      labelExpr: "utcFormat(toDate(datum.value), '%Y')",
    });
  });
});
