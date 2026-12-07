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

describe('buildVegaSpec combined axis', () => {
  it('layers column measures in shelf order on one shared value axis', () => {
    const input = columnMeasureSheet();
    input.combinedAxis = true;

    const spec = buildVegaSpec(input, columnMeasureResult()) as any;

    expect(spec.layer).toHaveLength(2);
    expect(spec.hconcat).toBeUndefined();
    expect(spec.vconcat).toBeUndefined();
    expect(spec.resolve).toEqual({ scale: { x: 'shared' } });

    expect(spec.layer[0].encoding.x).toMatchObject({
      field: 'c0',
      type: 'quantitative',
      title: 'Value',
      axis: { title: 'Value' },
    });
    expect(spec.layer[1].encoding.x).toMatchObject({
      field: 'c1',
      type: 'quantitative',
      title: 'Value',
      axis: { title: 'Value' },
    });

    expect(
      spec.layer.map((unit: any) => unit.encoding.y.field),
    ).toEqual(['c2', 'c2']);
    expect(spec.layer.map((unit: any) => unit.mark.type)).toEqual([
      'bar',
      'bar',
    ]);
    expect(spec.layer.map((unit: any) => unit.encoding.color)).toEqual([
      { datum: 'SUM(Sales)', type: 'nominal', title: 'Measures' },
      { datum: 'SUM(Profit)', type: 'nominal', title: 'Measures' },
    ]);
  });

  it('layers row measures on a shared y axis and shares the discrete x axis', () => {
    const input = sheet();
    input.combinedAxis = true;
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

    expect(spec.layer).toHaveLength(2);
    expect(spec.hconcat).toBeUndefined();
    expect(spec.vconcat).toBeUndefined();
    expect(spec.resolve).toEqual({ scale: { y: 'shared' } });
    expect(
      spec.layer.map((unit: any) => unit.encoding.y.field),
    ).toEqual(['c1', 'c2']);
    expect(
      spec.layer.map((unit: any) => unit.encoding.x.field),
    ).toEqual(['c0', 'c0']);

    for (const unit of spec.layer) {
      expect(unit.encoding.y).toMatchObject({
        type: 'quantitative',
        title: 'Value',
        axis: { title: 'Value' },
      });
      expect(unit.encoding.x).toMatchObject({
        type: 'nominal',
        title: 'Region',
      });
    }
  });

  it('keeps an explicit colour pill instead of adding measure datum colours', () => {
    const input = columnMeasureSheet();
    input.combinedAxis = true;
    input.marks.color = pill('Segment');
    const query = result(
      [
        measure('c0', 'Sales', 'columns'),
        measure('c1', 'Profit', 'columns'),
        dimension('c2', 'Region', 'rows'),
        dimension('c3', 'Segment', 'color'),
      ],
      [
        [10, 2, 'East', 'Consumer'],
        [20, -1, 'West', 'Corporate'],
      ],
    );

    const spec = buildVegaSpec(input, query) as any;

    expect(spec.layer).toHaveLength(2);
    for (const unit of spec.layer) {
      expect(unit.encoding.color).toMatchObject({
        field: 'c3',
        type: 'nominal',
        title: 'Segment',
      });
      expect(unit.encoding.color.datum).toBeUndefined();
    }
  });

  it('keeps dual-axis scales independent when both axis flags are set', () => {
    const input = columnMeasureSheet();
    input.combinedAxis = true;
    input.dualAxis = true;

    const spec = buildVegaSpec(input, columnMeasureResult()) as any;

    expect(spec.layer).toHaveLength(2);
    expect(spec.hconcat).toBeUndefined();
    expect(spec.vconcat).toBeUndefined();
    expect(spec.resolve).toEqual({ scale: { x: 'independent' } });
    expect(spec.layer[0].encoding.x).toMatchObject({
      field: 'c0',
      title: 'SUM(Sales)',
      axis: { title: 'SUM(Sales)' },
    });
    expect(spec.layer[1].encoding.x).toMatchObject({
      field: 'c1',
      title: 'SUM(Profit)',
      axis: { title: 'SUM(Profit)' },
    });
    expect(spec.layer[0].encoding.color).toBeUndefined();
    expect(spec.layer[1].encoding.color).toBeUndefined();
  });
});

describe('buildVegaSpec shape palette', () => {
  it('uses palette members as the domain and symbol names as the range', () => {
    const input = sheet();
    input.columns = [pill('Category')];
    input.rows = [pill('Sales', 'SUM', false)];
    input.marks.type = 'shape';
    input.marks.shape = pill('Segment');
    input.marks.shapePalette = {
      Consumer: 'circle',
      Corporate: 'square',
      'Home Office': 'triangle-up',
    };
    const query = result(
      [
        dimension('c0', 'Category', 'columns'),
        measure('c1', 'Sales', 'rows'),
        dimension('c2', 'Segment', 'shape'),
      ],
      [
        ['Furniture', 10, 'Consumer'],
        ['Technology', 20, 'Corporate'],
        ['Office Supplies', 30, 'Home Office'],
      ],
    );

    const spec = buildVegaSpec(input, query) as any;

    expect(spec.encoding.shape).toMatchObject({
      field: 'c2',
      type: 'nominal',
      title: 'Segment',
    });
    expect(spec.encoding.shape.scale).toEqual({
      domain: ['Consumer', 'Corporate', 'Home Office'],
      range: ['circle', 'square', 'triangle-up'],
    });
  });
});
