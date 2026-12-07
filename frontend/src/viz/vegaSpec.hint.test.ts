// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { buildVegaSpec } from './vegaSpec';
import { emptySheet } from '../types';
import type {
  Agg,
  FormatSpec,
  Pill,
  QueryColumn,
  QueryResult,
  QueryShelf,
  SheetSpec,
} from '../types';

function sheet(type: SheetSpec['marks']['type'] = 'bar'): SheetSpec {
  const value = emptySheet('ds');
  value.marks.type = type;
  return value;
}

function pill(field: string, agg: Agg = 'NONE', discrete = true): Pill {
  return {
    field,
    agg,
    discrete,
    date: null,
    tableCalc: null,
    alias: null,
  };
}

function dimension(
  key: string,
  field: string,
  shelf: QueryShelf = 'columns',
): QueryColumn {
  return {
    key,
    name: field,
    field,
    shelf,
    type: 'string',
    role: 'dimension',
    discrete: true,
    agg: 'NONE',
  };
}

function measure(
  key: string,
  field: string,
  shelf: QueryShelf = 'rows',
): QueryColumn {
  return {
    key,
    name: `SUM(${field})`,
    field,
    shelf,
    type: 'real',
    role: 'measure',
    discrete: false,
    agg: 'SUM',
  };
}

function result(
  columns: QueryColumn[],
  rows: QueryResult['rows'],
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

function fixture(
  format: FormatSpec,
  rows: QueryResult['rows'] = [
    ['A', 0.125],
    ['B', 0.5],
  ],
): { input: SheetSpec; query: QueryResult } {
  const input = sheet();
  input.columns = [pill('Category')];
  input.rows = [pill('Sales', 'SUM', false)];
  input.marks.label = [pill('Sales', 'SUM', false)];

  const sales: QueryColumn = {
    ...measure('c1', 'Sales'),
    format,
  };
  const query = result(
    [dimension('c0', 'Category'), sales],
    rows,
  );
  return { input, query };
}

describe('buildVegaSpec column format hints', () => {
  it('uses a percent hint for both label text and measure axis ticks', () => {
    const { input, query } = fixture({
      number: 'percent',
      decimals: 1,
    });

    const spec = buildVegaSpec(input, query) as any;

    expect(spec.layer[1].encoding.text).toMatchObject({
      field: 'c1',
      format: '.1%',
      formatType: 'number',
    });
    expect(spec.layer[0].encoding.y.axis.format).toBe('.1%');
  });

  it('lets a user sheet format win over the column hint', () => {
    const { input, query } = fixture({
      number: 'percent',
      decimals: 1,
    });
    input.format.Sales = { number: 'currency', decimals: null };

    const spec = buildVegaSpec(input, query) as any;

    expect(spec.layer[1].encoding.text.format).toBe('$,.0f');
    expect(spec.layer[0].encoding.y.axis.format).toBe('$,.0f');
  });

  it('honours decimals for number and currency hints', () => {
    const numberFixture = fixture({ number: 'number', decimals: 2 });
    const numberSpec = buildVegaSpec(
      numberFixture.input,
      numberFixture.query,
    ) as any;

    expect(numberSpec.layer[1].encoding.text.format).toBe(',.2f');
    expect(numberSpec.layer[0].encoding.y.axis.format).toBe(',.2f');

    const currencyFixture = fixture({ number: 'currency', decimals: 3 });
    const currencySpec = buildVegaSpec(
      currencyFixture.input,
      currencyFixture.query,
    ) as any;

    expect(currencySpec.layer[1].encoding.text.format).toBe('$,.3f');
    expect(currencySpec.layer[0].encoding.y.axis.format).toBe('$,.3f');
  });

  it('precomputes rich hinted labels with formatWithSpec', () => {
    const { input, query } = fixture(
      {
        number: 'number',
        decimals: 1,
        units: 'K',
        prefix: '$',
        suffix: ' USD',
      },
      [['A', 1200]],
    );

    const spec = buildVegaSpec(input, query) as any;

    expect(spec.data.values[0].c1__fmt).toBe('$1.2K USD');
    expect(spec.layer[1].encoding.text).toMatchObject({
      field: 'c1__fmt',
      type: 'nominal',
    });
    expect(spec.layer[1].encoding.text.format).toBeUndefined();
  });
});
