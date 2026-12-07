// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
/* Reference test.
 * Tableau: two dimensions on Rows (Region, then Category) and SUM(Sales) on Columns give one bar per
 * (Region, Category) pair, laid out in panes with nested row headers Region > Category. Bars of different
 * Regions are NOT stacked into the same bar. Today ChartLane draws one stacked bar per Category. */
import { describe, expect, it } from 'vitest';
import { buildVegaSpec } from './vegaSpec';
import { emptySheet } from '../types';
import type { QueryColumn, QueryResult } from '../types';

const dim = (key: string, field: string, shelf: QueryColumn['shelf']): QueryColumn => ({
  key, name: field, field, shelf, type: 'string', role: 'dimension', discrete: true, agg: 'NONE',
});
const pill = (field: string, agg: any = 'NONE', discrete = true) =>
  ({ field, agg, discrete, date: null, tableCalc: null, alias: null });

// every key used under a facet / row / column channel anywhere in the Vega-Lite spec
function paneFields(node: any, out: string[] = [], inPane = false): string[] {
  if (Array.isArray(node)) { node.forEach((n) => paneFields(n, out, inPane)); return out; }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      const pane = inPane || k === 'facet' || k === 'row' || k === 'column';
      if (pane && k === 'field' && typeof v === 'string') out.push(v);
      paneFields(v, out, pane);
    }
  }
  return out;
}

describe('nested dimensions on a shelf become panes', () => {
  const sheet = emptySheet('ds');
  sheet.marks.type = 'bar';
  sheet.rows = [pill('Region'), pill('Category')];
  sheet.columns = [pill('Sales', 'SUM', false)];
  const q: QueryResult = {
    columns: [dim('c0', 'Region', 'rows'), dim('c1', 'Category', 'rows'),
      { key: 'c2', name: 'SUM(Sales)', field: 'Sales', shelf: 'columns', type: 'real', role: 'measure', discrete: false, agg: 'SUM' }],
    rows: [['East', 'Furniture', 10], ['East', 'Office', 20], ['West', 'Furniture', 30], ['West', 'Office', 40]],
    measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
  };

  it('the outer dimension (Region) is a pane/facet, the inner (Category) is the axis', () => {
    const spec: any = buildVegaSpec(sheet, q, { width: 600, height: 400 });
    const panes = paneFields(spec);
    expect(panes).toContain('c0');       // Region splits the view into panes
    expect(panes).not.toContain('c2');   // never the measure
  });

  it('bars of different Regions are not stacked together', () => {
    const spec: any = buildVegaSpec(sheet, q, { width: 600, height: 400 });
    const text = JSON.stringify(spec);
    // no stacked aggregation of Sales across Region: either a facet separates them or stack is explicitly off
    const faceted = paneFields(spec).includes('c0');
    expect(faceted || text.includes('"stack":null') || text.includes('"stack":false')).toBe(true);
  });
});
