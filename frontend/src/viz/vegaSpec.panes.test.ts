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

function sheet(): SheetSpec {
  return emptySheet('ds');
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
  shelf: QueryShelf,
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
  shelf: QueryShelf,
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

function columnMeasureSheet(): SheetSpec {
  const input = sheet();
  input.columns = [
    pill('Sales', 'SUM', false),
    pill('Profit', 'SUM', false),
  ];
  input.rows = [pill('Region')];
  return input;
}

function columnMeasureResult(): QueryResult {
  return result(
    [
      measure('c0', 'Sales', 'columns'),
      measure('c1', 'Profit', 'columns'),
      dimension('c2', 'Region', 'rows'),
    ],
    [
      [10, 2, 'East'],
      [20, -1, 'West'],
    ],
  );
}

describe('buildVegaSpec measure panes', () => {
  it('draws one horizontal pane per column measure', () => {
    const spec = buildVegaSpec(
      columnMeasureSheet(),
      columnMeasureResult(),
      { selection: true },
    ) as any;

    expect(spec.hconcat).toHaveLength(2);
    expect(spec.vconcat).toBeUndefined();
    expect(spec.layer).toBeUndefined();

    expect(spec.hconcat[0].encoding.x).toMatchObject({
      field: 'c0',
      type: 'quantitative',
      title: 'SUM(Sales)',
      axis: { title: 'SUM(Sales)' },
    });
    expect(spec.hconcat[1].encoding.x).toMatchObject({
      field: 'c1',
      type: 'quantitative',
      title: 'SUM(Profit)',
      axis: { title: 'SUM(Profit)' },
    });

    expect(spec.hconcat[0].encoding.y).toMatchObject({
      field: 'c2',
      type: 'nominal',
      title: 'Region',
    });
    expect(spec.hconcat[1].encoding.y.axis).toEqual({
      labels: false,
      ticks: false,
      title: null,
    });

    for (const pane of spec.hconcat) {
      expect(pane.mark.type).toBe('bar');
      expect(pane.width).toBe(320);
      expect(pane.height).toEqual({ step: 28 });
    }

    expect(spec.hconcat[0].params[0]).toMatchObject({
      name: 'sel',
      select: { type: 'point' },
    });
    expect(spec.hconcat[1].params).toBeUndefined();
    expect(spec.resolve).toEqual({ scale: { x: 'independent' } });
    expect(spec.autosize).toEqual({ type: 'pad' });
    expect(spec.data.values).toHaveLength(2);
    expect(spec.config).toBeDefined();
  });

  it('keeps the dual-axis overlay instead of creating panes', () => {
    const input = columnMeasureSheet();
    input.dualAxis = true;

    const spec = buildVegaSpec(input, columnMeasureResult()) as any;

    expect(spec.layer).toHaveLength(2);
    expect(spec.hconcat).toBeUndefined();
    expect(spec.vconcat).toBeUndefined();
    expect(spec.layer[0].encoding.x).toMatchObject({
      field: 'c0',
      title: 'SUM(Sales)',
    });
    expect(spec.layer[1].encoding.x).toMatchObject({
      field: 'c1',
      title: 'SUM(Profit)',
    });
    expect(spec.resolve).toEqual({ scale: { x: 'independent' } });
  });

  it('draws one vertical pane per row measure', () => {
    const input = sheet();
    input.columns = [pill('Region')];
    input.rows = [
      pill('Sales', 'SUM', false),
      pill('Profit', 'SUM', false),
    ];
    const query = result(
      [
        dimension('c0', 'Region', 'columns'),
        measure('c1', 'Sales', 'rows'),
        measure('c2', 'Profit', 'rows'),
      ],
      [
        ['East', 10, 2],
        ['West', 20, -1],
      ],
    );

    const spec = buildVegaSpec(input, query) as any;

    expect(spec.vconcat).toHaveLength(2);
    expect(spec.hconcat).toBeUndefined();
    expect(spec.vconcat[0].encoding.y).toMatchObject({
      field: 'c1',
      type: 'quantitative',
      title: 'SUM(Sales)',
      axis: { title: 'SUM(Sales)' },
    });
    expect(spec.vconcat[1].encoding.y).toMatchObject({
      field: 'c2',
      type: 'quantitative',
      title: 'SUM(Profit)',
      axis: { title: 'SUM(Profit)' },
    });

    for (const pane of spec.vconcat) {
      expect(pane.encoding.x.field).toBe('c0');
      expect(pane.width).toEqual({ step: 60 });
      expect(pane.height).toBe(200);
    }

    expect(spec.resolve).toEqual({ scale: { y: 'independent' } });
    expect(spec.autosize).toEqual({ type: 'pad' });
  });

  it('adds a label layer to every measure pane', () => {
    const input = columnMeasureSheet();
    input.marks.label = [pill('Sales', 'SUM', false)];

    const spec = buildVegaSpec(input, columnMeasureResult()) as any;

    expect(spec.hconcat).toHaveLength(2);
    for (const pane of spec.hconcat) {
      expect(pane.layer).toHaveLength(2);
      expect(pane.layer[0].mark.type).toBe('bar');
      expect(pane.layer[1].mark.type).toBe('text');
      expect(pane.layer[1].encoding.text).toMatchObject({
        field: 'c0',
        format: ',.0f',
      });
    }
    expect(spec.hconcat[0].layer[0].encoding.x.field).toBe('c0');
    expect(spec.hconcat[1].layer[0].encoding.x.field).toBe('c1');
  });
});
