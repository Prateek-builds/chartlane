// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import {
  emptySheet,
  emptyWorkbook,
  MEASURE_NAMES,
  MEASURE_VALUES,
  pillFor,
  pillLabel,
} from './types';
import type { Field, Pill } from './types';

// The project-wide TypeScript check also includes vite.config.ts. Merge
// Vitest's options into Vite's UserConfig when defineConfig comes from "vite".
declare module 'vite' {
  interface UserConfig {
    test?: import('vitest/node').InlineConfig | undefined;
  }
}

function makePill(overrides: Partial<Pill> = {}): Pill {
  return {
    field: 'Sales',
    agg: 'SUM',
    discrete: false,
    date: null,
    tableCalc: null,
    alias: null,
    ...overrides,
  };
}

describe('emptySheet', () => {
  it('creates an empty automatic sheet with totals disabled', () => {
    const sheet = emptySheet('ds_retail');

    expect(sheet.datasource).toBe('ds_retail');
    expect(sheet.columns).toEqual([]);
    expect(sheet.rows).toEqual([]);
    expect(sheet.measureValues).toEqual([]);
    expect(sheet.filters).toEqual([]);
    expect(sheet.sort).toEqual([]);
    expect(sheet.marks).toEqual({
      type: 'automatic',
      color: null,
      size: null,
      shape: null,
      angle: null,
      label: [],
      detail: [],
      tooltip: [],
      colorPalette: null,
    });
    expect(sheet.totals).toEqual({
      grandRow: false,
      grandColumn: false,
      subtotals: false,
    });
    expect(sheet.dualAxis).toBe(false);
    expect(sheet.format).toEqual({});
    expect(sheet.title).toBe('Sheet 1');
  });
});

describe('emptyWorkbook', () => {
  it('creates an empty workbook using the sheet-spec version', () => {
    expect(emptyWorkbook('Sales overview')).toEqual({
      chartlane: '0.1',
      name: 'Sales overview',
      datasources: [],
      calcs: [],
      parameters: [],
      sheets: {},
      dashboards: {},
      order: [],
    });
  });
});

describe('pillFor', () => {
  const dimension: Field = {
    name: 'Category',
    type: 'string',
    role: 'dimension',
    geo: null,
  };
  const measure: Field = {
    name: 'Sales',
    type: 'real',
    role: 'measure',
    geo: null,
  };
  const date: Field = {
    name: 'Order Date',
    type: 'date',
    role: 'dimension',
    geo: null,
  };

  it('creates a discrete, non-aggregated dimension pill', () => {
    expect(pillFor(dimension)).toEqual({
      field: 'Category',
      agg: 'NONE',
      discrete: true,
      date: null,
      tableCalc: null,
      alias: null,
    });
  });

  it('creates a continuous SUM measure pill', () => {
    expect(pillFor(measure)).toEqual({
      field: 'Sales',
      agg: 'SUM',
      discrete: false,
      date: null,
      tableCalc: null,
      alias: null,
    });
  });

  it('uses a discrete (blue) YEAR date part for date fields like Tableau', () => {
    expect(pillFor(date)).toEqual({
      field: 'Order Date',
      agg: 'NONE',
      discrete: true,
      date: { part: 'year', mode: 'part' },
      tableCalc: null,
      alias: null,
    });
  });

  it('treats datetime fields as dates as well', () => {
    const datetime = pillFor({
      name: 'Created At',
      type: 'datetime',
      role: 'dimension',
      geo: null,
    });

    expect(datetime.discrete).toBe(true);
    expect(datetime.date).toEqual({ part: 'year', mode: 'part' });
  });
});

describe('pillLabel', () => {
  it('labels aggregated measures and plain dimensions', () => {
    expect(pillLabel(makePill())).toBe('SUM(Sales)');
    expect(
      pillLabel(makePill({ field: 'Category', agg: 'NONE', discrete: true })),
    ).toBe('Category');
  });

  it('labels date parts and date truncations', () => {
    expect(
      pillLabel(
        makePill({
          field: 'Order Date',
          agg: 'NONE',
          date: { part: 'year', mode: 'part' },
        }),
      ),
    ).toBe('YEAR(Order Date)');

    expect(
      pillLabel(
        makePill({
          field: 'Order Date',
          agg: 'NONE',
          date: { part: 'year', mode: 'trunc' },
        }),
      ),
    ).toBe('Order Date');

    expect(
      pillLabel(
        makePill({
          field: 'Order Date',
          agg: 'NONE',
          date: { part: 'month', mode: 'trunc' },
        }),
      ),
    ).toBe('MONTH(Order Date)');
  });

  it('labels the measure placeholders without their leading colon', () => {
    expect(
      pillLabel(makePill({ field: MEASURE_NAMES, agg: 'NONE' })),
    ).toBe('Measure Names');
    expect(
      pillLabel(makePill({ field: MEASURE_VALUES, agg: 'NONE' })),
    ).toBe('Measure Values');
  });
});
