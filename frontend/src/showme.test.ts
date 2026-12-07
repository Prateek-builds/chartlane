// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import {
  applyShowMe,
  availability,
  CHARTS,
  recommend,
} from './showme';
import type { ChartKind } from './showme';
import { emptySheet, MEASURE_NAMES, MEASURE_VALUES } from './types';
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

const orderDate: Field = {
  name: 'Order Date',
  type: 'date',
  role: 'dimension',
  geo: null,
};

const state: Field = {
  name: 'State',
  type: 'string',
  role: 'dimension',
  geo: 'state',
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

const quantity: Field = {
  name: 'Quantity',
  type: 'integer',
  role: 'measure',
  geo: null,
};

const ALL_KINDS: ChartKind[] = [
  'text',
  'heatmap',
  'highlight',
  'bar',
  'stacked-bar',
  'line',
  'area',
  'scatter',
  'pie',
  'gantt',
  'bubble',
  'dual-line',
  'histogram',
  'box',
  'map',
  'filled-map',
  'side-by-side-bar',
  'treemap',
  'circle',
  'side-by-side-circle',
  'discrete-line',
  'area-discrete',
  'dual-combo',
  'bullet',
];

describe('Chart Picker catalogue and availability', () => {
  it('lists every chart kind with panel copy', () => {
    expect(CHARTS.map((chart) => chart.kind)).toEqual(ALL_KINDS);

    for (const chart of CHARTS) {
      expect(chart.label.length).toBeGreaterThan(0);
      expect(chart.needs.length).toBeGreaterThan(0);
    }
  });

  it('returns a complete availability record and disables empty selections', () => {
    const available = availability([]);

    expect(Object.keys(available).sort()).toEqual([...ALL_KINDS].sort());
    expect(Object.values(available).every((value) => !value)).toBe(true);
  });

  it('supports measure-only bar, text, and histogram views', () => {
    const available = availability([sales]);

    expect(available.bar).toBe(true);
    expect(available.text).toBe(true);
    expect(available.histogram).toBe(true);
    expect(available.scatter).toBe(false);
    expect(available['stacked-bar']).toBe(false);
    expect(available.pie).toBe(false);
  });

  it('applies dimension and measure cardinality rules', () => {
    const oneMeasure = availability([category, sales]);
    expect(oneMeasure.heatmap).toBe(true);
    expect(oneMeasure.highlight).toBe(true);
    expect(oneMeasure['stacked-bar']).toBe(true);
    expect(oneMeasure.pie).toBe(true);
    expect(oneMeasure.bubble).toBe(true);
    expect(oneMeasure.box).toBe(true);
    expect(oneMeasure.line).toBe(false);

    const twoMeasures = availability([category, sales, profit]);
    expect(twoMeasures.scatter).toBe(true);
    expect(twoMeasures.pie).toBe(false);
    expect(twoMeasures.bubble).toBe(false);
    expect(twoMeasures.histogram).toBe(false);

    expect(availability([category, region]).text).toBe(false);
  });

  it('recognises date and geographic requirements', () => {
    const oneMeasure = availability([orderDate, sales]);
    expect(oneMeasure.line).toBe(true);
    expect(oneMeasure.area).toBe(true);
    expect(oneMeasure.gantt).toBe(true);
    expect(oneMeasure['dual-line']).toBe(false);

    const twoMeasures = availability([orderDate, sales, profit]);
    expect(twoMeasures['dual-line']).toBe(true);
    expect(twoMeasures.gantt).toBe(false);

    const threeMeasures = availability([orderDate, sales, profit, quantity]);
    expect(threeMeasures['dual-line']).toBe(false);

    expect(availability([state]).map).toBe(true);
    expect(availability([category]).map).toBe(false);
  });
});

describe('Chart Picker recommendations', () => {
  it('follows the recommendation priorities', () => {
    expect(recommend([orderDate, sales])).toBe('line');
    expect(recommend([category, sales])).toBe('bar');
    expect(recommend([category, region, sales])).toBe('text');
    expect(recommend([sales, profit])).toBe('scatter');
    expect(recommend([sales])).toBe('bar');
    expect(recommend([state])).toBe('map');
    expect(recommend([category])).toBe('text');
    expect(recommend([])).toBe('text');
  });
});

describe('applyShowMe', () => {
  it('builds a bar chart without mutating the source sheet', () => {
    const sheet = emptySheet('ds_retail');
    const snapshot = JSON.stringify(sheet);

    const result = applyShowMe(sheet, 'bar', [category, sales]);

    expect(result).not.toBe(sheet);
    expect(result.marks).not.toBe(sheet.marks);
    expect(result.rows.map((pill) => pill.field)).toEqual(['Category']);
    expect(result.columns[0]).toMatchObject({
      field: 'Sales',
      agg: 'SUM',
      discrete: false,
    });
    expect(result.marks.type).toBe('bar');
    expect(result.datasource).toBe('ds_retail');
    expect(JSON.stringify(sheet)).toBe(snapshot);
  });

  it('uses a continuous month truncation for line charts', () => {
    const result = applyShowMe(
      emptySheet('ds'),
      'line',
      [orderDate, sales, profit],
    );

    expect(result.columns[0]).toMatchObject({
      field: 'Order Date',
      agg: 'NONE',
      discrete: false,
      date: { part: 'month', mode: 'trunc' },
    });
    expect(result.rows.map((pill) => pill.field)).toEqual(['Sales', 'Profit']);
    expect(result.marks.type).toBe('line');
    expect(result.dualAxis).toBe(false);
  });

  it('uses Measure Names and Measure Values for multi-measure text tables', () => {
    const sheet = emptySheet('ds');
    const result = applyShowMe(sheet, 'text', [category, sales, profit]);

    expect(result.rows.map((pill) => pill.field)).toEqual(['Category']);
    expect(result.columns.map((pill) => pill.field)).toEqual([MEASURE_NAMES]);
    expect(result.marks.label.map((pill) => pill.field)).toEqual([
      MEASURE_VALUES,
    ]);
    expect(result.measureValues.map((pill) => pill.field)).toEqual([
      'Sales',
      'Profit',
    ]);
    expect(result.measureValues.every((pill) => pill.agg === 'SUM')).toBe(true);
    expect(result.marks.type).toBe('text');

    const single = applyShowMe(sheet, 'text', [category, sales]);
    expect(single.columns).toEqual([]);
    expect(single.marks.label[0]?.field).toBe('Sales');
    expect(single.measureValues).toEqual([]);
  });

  it('lays out heat maps and highlight tables', () => {
    const sheet = emptySheet('ds');
    const selected = [category, region, sales];
    const heatmap = applyShowMe(sheet, 'heatmap', selected);

    expect(heatmap.rows.map((pill) => pill.field)).toEqual(['Category']);
    expect(heatmap.columns.map((pill) => pill.field)).toEqual(['Region']);
    expect(heatmap.marks.color?.field).toBe('Sales');
    expect(heatmap.marks.label).toEqual([]);
    expect(heatmap.marks.type).toBe('square');

    const highlight = applyShowMe(sheet, 'highlight', selected);
    expect(highlight.marks.color?.field).toBe('Sales');
    expect(highlight.marks.label.map((pill) => pill.field)).toEqual(['Sales']);
    expect(highlight.marks.type).toBe('square');
  });

  it('builds scatter plots and pie charts', () => {
    const sheet = emptySheet('ds');
    const scatter = applyShowMe(sheet, 'scatter', [category, sales, profit]);

    expect(scatter.columns[0]?.field).toBe('Sales');
    expect(scatter.rows[0]?.field).toBe('Profit');
    expect(scatter.marks.detail.map((pill) => pill.field)).toEqual(['Category']);
    expect(scatter.marks.type).toBe('circle');

    const pie = applyShowMe(sheet, 'pie', [category, sales]);
    expect(pie.marks.color?.field).toBe('Category');
    expect(pie.marks.angle).toMatchObject({ field: 'Sales', agg: 'SUM' });
    expect(pie.marks.type).toBe('pie');
  });

  it('builds Gantt and dual-axis line charts', () => {
    const sheet = emptySheet('ds');
    const gantt = applyShowMe(sheet, 'gantt', [orderDate, category, sales]);

    expect(gantt.columns[0]?.field).toBe('Order Date');
    expect(gantt.rows.map((pill) => pill.field)).toEqual(['Category']);
    expect(gantt.marks.size?.field).toBe('Sales');
    expect(gantt.marks.type).toBe('gantt');

    const dual = applyShowMe(sheet, 'dual-line', [orderDate, sales, profit]);
    expect(dual.columns[0]?.date).toEqual({ part: 'month', mode: 'trunc' });
    expect(dual.rows.map((pill) => pill.field)).toEqual(['Sales', 'Profit']);
    expect(dual.marks.type).toBe('line');
    expect(dual.dualAxis).toBe(true);
  });

  it('builds a histogram with COUNT and a continuous bin pill', () => {
    const result = applyShowMe(emptySheet('ds'), 'histogram', [sales]);

    expect(result.rows[0]).toMatchObject({
      field: 'Sales',
      agg: 'COUNT',
      discrete: false,
    });
    expect(result.columns[0]).toMatchObject({
      field: 'Sales',
      agg: 'NONE',
      discrete: false,
    });
    expect(result.marks.type).toBe('bar');
  });

  it('builds stacked bars, bubbles, area charts, and box layouts', () => {
    const sheet = emptySheet('ds');

    const stacked = applyShowMe(sheet, 'stacked-bar', [
      category,
      region,
      sales,
    ]);
    expect(stacked.rows.map((pill) => pill.field)).toEqual(['Category']);
    expect(stacked.columns.map((pill) => pill.field)).toEqual(['Sales']);
    expect(stacked.marks.color?.field).toBe('Region');
    expect(stacked.marks.type).toBe('bar');

    const bubble = applyShowMe(sheet, 'bubble', [category, sales]);
    expect(bubble.marks.detail.map((pill) => pill.field)).toEqual(['Category']);
    expect(bubble.marks.color?.field).toBe('Category');
    expect(bubble.marks.size?.field).toBe('Sales');
    expect(bubble.marks.type).toBe('circle');

    const area = applyShowMe(sheet, 'area', [orderDate, sales]);
    expect(area.marks.type).toBe('area');
    expect(area.columns[0]?.date).toEqual({ part: 'month', mode: 'trunc' });

    const box = applyShowMe(sheet, 'box', [category, sales]);
    expect(box.columns.map((pill) => pill.field)).toEqual(['Category']);
    expect(box.rows.map((pill) => pill.field)).toEqual(['Sales']);
    expect(box.marks.type).toBe('circle');
    expect(box.marks.layout).toBe('boxplot');
  });

  it('puts the geographic field on map detail and a measure on color', () => {
    const result = applyShowMe(emptySheet('ds'), 'map', [
      category,
      state,
      sales,
    ]);

    expect(result.rows).toEqual([]);
    expect(result.columns).toEqual([]);
    expect(result.marks.detail.map((pill) => pill.field)).toEqual([
      'State',
      'Category',
    ]);
    expect(result.marks.color?.field).toBe('Sales');
    expect(result.marks.type).toBe('map');
  });
});


describe('the 24 Tableau tiles', () => {
  const date: Field = { name: 'Order Date', type: 'date', role: 'dimension', geo: null };
  const category: Field = { name: 'Category', type: 'string', role: 'dimension', geo: null };
  const region: Field = { name: 'Region', type: 'string', role: 'dimension', geo: null };

  it('has 24 tiles with Tableau names', () => {
    expect(CHARTS).toHaveLength(24);
    const labels = CHARTS.map((chart) => chart.label);
    for (const name of ['Text table', 'Heat map', 'Highlight table', 'Symbol map', 'Filled map', 'Pie chart', 'Horizontal bars', 'Stacked bars', 'Side-by-side bars', 'Treemap', 'Circle views', 'Side-by-side circles', 'Continuous lines', 'Discrete lines', 'Dual lines', 'Area charts (continuous)', 'Area charts (discrete)', 'Dual combination', 'Scatter plots', 'Histogram', 'Box-and-whisker plots', 'Gantt chart', 'Bullet graphs', 'Packed bubbles']) {
      expect(labels).toContain(name);
    }
  });

  it('builds the new recipes', () => {
    const sheet = emptySheet('ds');
    const sxs = applyShowMe(sheet, 'side-by-side-bar', [category, region, sales]);
    expect(sxs.columns.map((p) => p.field)).toEqual(['Category', 'Region']);
    expect(sxs.rows.map((p) => p.field)).toEqual(['Sales']);
    const tree = applyShowMe(sheet, 'treemap', [category, sales]);
    expect(tree.marks.type).toBe('square');
    expect(tree.marks.size?.field).toBe('Sales');
    const discrete = applyShowMe(sheet, 'discrete-line', [date, sales]);
    expect(discrete.columns[0].discrete).toBe(true);
    const combo = applyShowMe(sheet, 'dual-combo', [date, sales, quantity]);
    expect(combo.dualAxis).toBe(true);
    expect(Object.values(combo.marksCards ?? {}).map((m) => m.type)).toEqual(['bar', 'line']);
    const bullet = applyShowMe(sheet, 'bullet', [category, sales]);
    expect(bullet.referenceLines).toHaveLength(1);
    expect(availability([category, sales]).bullet).toBe(true);
    expect(availability([sales]).bullet).toBe(false);
  });
});

describe('histogram bins', () => {
  it('counts records per bin of a bin field when one is given', async () => {
    const { applyShowMe } = await import('./showme');
    const { emptySheet } = await import('./types');
    const next = applyShowMe(emptySheet('ds'), 'histogram', [{ name: 'Sales', type: 'real', role: 'measure' }], { binName: 'Sales (bin)' });
    expect(next.columns.map((p) => p.field)).toEqual(['Sales (bin)']);
    expect(next.rows[0]).toMatchObject({ field: 'Sales', agg: 'COUNT' });
    expect(next.sort[0]).toMatchObject({ field: 'Sales (bin)', direction: 'asc' });
  });
  it('picks a nice bin width for about ten bins', async () => {
    const { niceBinSize } = await import('./components/ShowMePanel');
    expect(niceBinSize(0, 1000)).toBe(100);
    expect(niceBinSize(0, 47)).toBe(5);
    expect(niceBinSize(5, 5)).toBe(1);
  });
});
