// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { applyShowMe, asBoxPlot } from './showme';
import { emptySheet } from './types';
import type { Field } from './types';

const category: Field = {
  name: 'Category',
  type: 'string',
  role: 'dimension',
  geo: null,
};

const region: Field = {
  name: 'Region',
  type: 'string',
  role: 'dimension',
  geo: null,
};

const sales: Field = {
  name: 'Sales',
  type: 'real',
  role: 'measure',
  geo: null,
};

const profit: Field = {
  name: 'Profit',
  type: 'real',
  role: 'measure',
  geo: null,
};

describe('Chart Picker box plots', () => {
  it('draws a box-and-whisker per member (a box-plot layout)', () => {
    const sheet = emptySheet('ds');
    const snapshot = JSON.stringify(sheet);

    const result = applyShowMe(sheet, 'box', [category, sales]);

    expect(result.marks.type).toBe('circle');
    expect(result.columns).toHaveLength(1);
    expect(result.columns[0]).toMatchObject({
      field: 'Category',
      agg: 'NONE',
      discrete: true,
    });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      field: 'Sales',
      agg: 'NONE',
      discrete: false,
    });
    expect(result.marks.layout).toBe('boxplot');

    expect(result.referenceLines ?? []).toHaveLength(0);
    expect(JSON.stringify(sheet)).toBe(snapshot);
  });

  it('uses every dimension on Columns and only the first measure on Rows', () => {
    const result = applyShowMe(emptySheet('ds'), 'box', [
      category,
      region,
      sales,
      profit,
    ]);

    expect(result.columns.map((pill) => pill.field)).toEqual([
      'Category',
      'Region',
    ]);
    expect(result.columns.every((pill) => pill.discrete)).toBe(true);
    expect(result.rows.map((pill) => pill.field)).toEqual(['Sales']);
    expect(result.marks.detail).toEqual([]);
    expect(result.referenceLines ?? []).toHaveLength(0);
  });

  it('turns Aggregate Measures off so each record is a mark', () => {
    const result = applyShowMe(emptySheet('ds'), 'box', [category, sales]);
    expect(result.aggregateMeasures).toBe(false);
    expect(result.rows[0]).toMatchObject({ field: 'Sales', agg: 'NONE' });
    expect(result.marks.layout).toBe('boxplot');
    // the next chart type is aggregated again
    expect(applyShowMe(result, 'bar', [category, sales]).aggregateMeasures).toBeUndefined();
  });

  it('Analytics Box Plot makes an existing view a box plot per member', () => {
    const sheet = emptySheet('ds');
    sheet.columns = [{ field: 'Category', agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null }];
    sheet.rows = [{ field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null }];
    const next = asBoxPlot(sheet);
    expect(next.aggregateMeasures).toBe(false);
    expect(next.rows[0].agg).toBe('NONE');
    expect(next.columns[0].agg).toBe('NONE');
    expect(next.marks.layout).toBe('boxplot');
  });
});
