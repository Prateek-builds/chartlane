// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { buildVegaSpec } from './vegaSpec';
import { emptySheet } from '../types';
import type {
  Agg,
  Pill,
  QueryColumn,
  QueryResult,
  QueryShelf,
  SheetSpec,
} from '../types';

function sheet(type: SheetSpec['marks']['type'] = 'automatic'): SheetSpec {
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

describe('buildVegaSpec', () => {
  it('builds a sorted, stacked bar chart with inline data and selection', () => {
    const input = sheet();
    input.title = 'Sales by category';
    input.columns = [pill('Category')];
    input.rows = [pill('Sales', 'SUM', false)];
    input.marks.color = pill('Region');
    input.sort = [
      {
        field: 'Category',
        by: 'alpha',
        pill: null,
        direction: 'desc',
        order: [],
      },
    ];
    const query = result(
      [
        dimension('c0', 'Category'),
        measure('c1', 'Sales'),
        dimension('c2', 'Region', 'color'),
      ],
      [
        ['A', 10, 'East'],
        ['A', 20, 'West'],
        ['B', 30, 'East'],
      ],
    );

    const spec = buildVegaSpec(input, query, {
      width: 500,
      height: 300,
      selection: true,
    }) as any;

    expect(spec.data.values[0]).toEqual({ c0: 'A', c1: 10, c2: 'East' });
    expect(spec.mark.type).toBe('bar');
    expect(spec.width).toBe(500);
    expect(spec.encoding.x).toMatchObject({
      field: 'c0',
      type: 'nominal',
      sort: 'descending',
      axis: { title: 'Category' },
    });
    expect(spec.encoding.y).toMatchObject({
      field: 'c1',
      type: 'quantitative',
      stack: 'zero',
      axis: { title: 'SUM(Sales)' },
    });
    expect(spec.config).toBeDefined();
    expect(spec.config.range.category[0]).toBe('#4e79a7');
    expect(spec.params[0]).toMatchObject({
      name: 'sel',
      select: { type: 'point' },
    });
  });

  it('uses a line and temporal axis for a continuous date with a measure', () => {
    const input = sheet();
    input.title = 'Trend';
    const datePill = pill('Order Date', 'NONE', false);
    datePill.date = { part: 'month', mode: 'trunc' };
    input.columns = [datePill];
    input.rows = [pill('Sales', 'SUM', false)];
    const dateColumn: QueryColumn = {
      key: 'c0',
      name: 'Order Date',
      field: 'Order Date',
      shelf: 'columns',
      type: 'datetime',
      role: 'dimension',
      discrete: false,
      agg: 'NONE',
    };

    const spec = buildVegaSpec(
      input,
      result(
        [dateColumn, measure('c1', 'Sales')],
        [
          ['2024-01-01T00:00:00.000Z', 10],
          ['2024-02-01T00:00:00.000Z', 15],
        ],
      ),
    ) as any;

    expect(spec.title).toBeUndefined();
    expect(spec.mark.type).toBe('line');
    expect(spec.encoding.x).toMatchObject({
      field: 'c0',
      type: 'temporal',
    });
    expect(spec.encoding.y).toMatchObject({
      field: 'c1',
      type: 'quantitative',
    });
  });

  it('uses a circle scatter plot for two continuous measures', () => {
    const input = sheet();
    input.columns = [pill('Sales', 'SUM', false)];
    input.rows = [pill('Profit', 'SUM', false)];

    const spec = buildVegaSpec(
      input,
      result(
        [
          measure('c0', 'Sales', 'columns'),
          measure('c1', 'Profit', 'rows'),
        ],
        [
          [10, 2],
          [20, -1],
        ],
      ),
    ) as any;

    expect(spec.mark.type).toBe('circle');
    expect(spec.encoding.x).toMatchObject({
      field: 'c0',
      type: 'quantitative',
    });
    expect(spec.encoding.y).toMatchObject({
      field: 'c1',
      type: 'quantitative',
    });
  });

  it('maps pie angle to theta and uses the categorical color palette', () => {
    const input = sheet('pie');
    input.marks.angle = pill('Sales', 'SUM', false);
    input.marks.color = pill('Category');

    const spec = buildVegaSpec(
      input,
      result(
        [
          dimension('c0', 'Category', 'color'),
          measure('c1', 'Sales', 'size'),
        ],
        [
          ['A', 30],
          ['B', 70],
        ],
      ),
    ) as any;

    expect(spec.mark.type).toBe('arc');
    expect(spec.encoding.theta).toMatchObject({
      field: 'c1',
      type: 'quantitative',
    });
    expect(spec.encoding.color).toMatchObject({
      field: 'c0',
      type: 'nominal',
    });
    expect(spec.encoding.color.scale.range).toHaveLength(10);
    expect(spec.encoding.x).toBeUndefined();
  });

  it('facets outer row and column dimensions into small multiples', () => {
    const input = sheet();
    input.columns = [pill('Category')];
    input.rows = [pill('Region'), pill('Sales', 'SUM', false)];

    const spec = buildVegaSpec(
      input,
      result(
        [
          dimension('c0', 'Category', 'columns'),
          dimension('c1', 'Region', 'rows'),
          measure('c2', 'Sales', 'rows'),
        ],
        [
          ['A', 'East', 10],
          ['A', 'West', 12],
          ['B', 'East', 20],
        ],
      ),
      { width: 220, height: 160 },
    ) as any;

    expect(spec.facet.row).toMatchObject({ field: 'c1', type: 'nominal' });
    expect(spec.facet.column).toMatchObject({
      field: 'c0',
      type: 'nominal',
    });
    // The figure fills the given canvas: panes share the width and height.
    expect(spec.spec.width).toBeGreaterThanOrEqual(40);
    expect(spec.spec.width).toBeLessThan(220);
    expect(spec.spec.height).toBeGreaterThanOrEqual(40);
    expect(spec.spec.height).toBeLessThanOrEqual(160);
    expect(spec.spec.mark.type).toBe('bar');
    expect(spec.spec.encoding.y).toMatchObject({
      field: 'c2',
      type: 'quantitative',
    });
    expect(spec.spec.encoding.x).toBeUndefined();
  });

  it('fits containers, compacts measure ticks, and titles colour legends', () => {
    const input = sheet();
    input.columns = [pill('Category')];
    input.rows = [pill('Sales', 'SUM', false)];
    input.marks.color = pill('Region');

    const spec = buildVegaSpec(
      input,
      result(
        [
          dimension('c0', 'Category'),
          measure('c1', 'Sales'),
          dimension('c2', 'Region', 'color'),
        ],
        [
          ['A', 1200, 'East'],
          ['B', 2400, 'West'],
        ],
      ),
    ) as any;

    expect(spec.width).toBe('container');
    expect(spec.height).toBe('container');
    expect(spec.autosize).toEqual({ type: 'fit', contains: 'padding' });
    expect(spec.encoding.y.axis.format).toBe(',.3~s');
    expect(spec.encoding.color.legend).toEqual({ title: 'Region' });
  });

  it('formats labels using table calculations and sheet number formats', () => {
    const input = sheet('bar');
    input.columns = [pill('Category')];
    input.rows = [pill('Sales', 'SUM', false)];
    input.marks.label = [pill('Sales', 'SUM', false)];
    const query = result(
      [dimension('c0', 'Category'), measure('c1', 'Sales')],
      [
        ['A', 1200],
        ['B', 2400],
      ],
    );
    const labelFormat = () => {
      const spec = buildVegaSpec(input, query) as any;
      return spec.layer[1].encoding.text.format;
    };

    expect(labelFormat()).toBe(',.0f');

    const running = pill('Sales', 'SUM', false);
    running.tableCalc = {
      type: 'running_total',
      computeUsing: 'table_down',
    };
    input.marks.label = [running];
    expect(labelFormat()).toBe('~s');

    const percent = pill('Sales', 'SUM', false);
    percent.tableCalc = {
      type: 'percent_of_total',
      computeUsing: 'table_down',
    };
    input.marks.label = [percent];
    expect(labelFormat()).toBe('.1%');

    input.marks.label = [pill('Sales', 'SUM', false)];
    input.format.Sales = { number: 'currency', decimals: null };
    expect(labelFormat()).toBe('$,.0f');
    input.format.Sales = { number: 'percent', decimals: null };
    expect(labelFormat()).toBe('.1%');
  });

  it('hides the colour legend when the legend option is false', () => {
    const input = sheet();
    input.columns = [pill('Category')];
    input.rows = [pill('Sales', 'SUM', false)];
    input.marks.color = pill('Region');
    const query = result(
      [
        dimension('c0', 'Category'),
        measure('c1', 'Sales'),
        dimension('c2', 'Region', 'color'),
      ],
      [
        ['A', 10, 'East'],
        ['B', 20, 'West'],
      ],
    );

    const spec = buildVegaSpec(input, query, { legend: false }) as any;

    expect(spec.encoding.color.legend).toBeNull();
  });

  it('keeps a titled colour legend object when the option is omitted', () => {
    const input = sheet();
    input.columns = [pill('Category')];
    input.rows = [pill('Sales', 'SUM', false)];
    input.marks.color = pill('Region');
    const query = result(
      [
        dimension('c0', 'Category'),
        measure('c1', 'Sales'),
        dimension('c2', 'Region', 'color'),
      ],
      [
        ['A', 10, 'East'],
        ['B', 20, 'West'],
      ],
    );

    const spec = buildVegaSpec(input, query) as any;

    expect(spec.encoding.color.legend).toEqual({ title: 'Region' });
  });
});
