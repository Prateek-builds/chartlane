// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { placeFields } from './doubleClick';
import { emptySheet } from './types';
import type { Field } from './types';

const f = (name: string, role: 'dimension' | 'measure', type = 'string'): Field =>
  ({ name, role, type }) as unknown as Field;
const sales = f('Sales', 'measure', 'real');
const category = f('Category', 'dimension');
const region = f('Region', 'dimension');
const date = f('Order Date', 'dimension', 'date');
const label = (s: { rows: { field: string }[]; columns: { field: string }[] }) => ({
  rows: s.rows.map((p) => p.field),
  columns: s.columns.map((p) => p.field),
});

describe('double-click placement', () => {
  it('empty sheet: measure to Rows as SUM, dimension to Rows, date to Columns as discrete YEAR', () => {
    const m = placeFields(emptySheet('ds'), [sales]);
    expect(label(m).rows).toEqual(['Sales']);
    expect(m.rows[0].agg).toBe('SUM');
    expect(label(placeFields(emptySheet('ds'), [category])).rows).toEqual(['Category']);
    const d = placeFields(emptySheet('ds'), [date]);
    expect(label(d).columns).toEqual(['Order Date']);
    expect(d.columns[0].discrete).toBe(true);
    expect(d.columns[0].date).toEqual({ part: 'year', mode: 'part' });
  });

  it('a dimension after a measure on Rows goes to Columns, then a date joins it', () => {
    let s = placeFields(emptySheet('ds'), [sales]);
    s = placeFields(s, [category]);
    expect(label(s)).toEqual({ rows: ['Sales'], columns: ['Category'] });
    s = placeFields(s, [date]);
    expect(label(s).columns).toEqual(['Category', 'Order Date']);
  });

  it('a measure goes to Columns when Rows already has a pill; a second dimension joins the first', () => {
    let s = placeFields(emptySheet('ds'), [category]);
    s = placeFields(s, [sales]);
    expect(label(s)).toEqual({ rows: ['Category'], columns: ['Sales'] });
    s = placeFields(s, [region]);
    expect(label(s).rows).toEqual(['Category', 'Region']);
  });

  it('several selected fields all add in one change', () => {
    const s = placeFields(emptySheet('ds'), [category, sales]);
    expect(label(s)).toEqual({ rows: ['Category'], columns: ['Sales'] });
  });

  it('does not mutate the input sheet', () => {
    const base = emptySheet('ds');
    placeFields(base, [sales]);
    expect(base.rows).toHaveLength(0);
  });
});

describe('aggregate calculated fields', () => {
  it('become an AGG pill (engine column keeps the plain name), never SUM(name)', async () => {
    const { pillFor, pillLabel } = await import('./types');
    const ratio = pillFor({ name: 'Profit Ratio', type: 'real', role: 'measure', aggregate: true });
    expect(ratio.agg).toBe('AGG');
    expect(ratio.discrete).toBe(false);
    expect(pillLabel(ratio)).toBe('Profit Ratio');
    expect(pillFor({ name: 'Sales', type: 'real', role: 'measure' }).agg).toBe('SUM');
  });
});

describe('second measure by double-click', () => {
  it('joins Rows next to the first measure and leaves Columns alone', async () => {
    const { emptySheet, pillFor } = await import('./types');
    const sheet = emptySheet('ds');
    sheet.rows = [pillFor({ name: 'Sales', type: 'real', role: 'measure' })];
    sheet.columns = [pillFor({ name: 'Category', type: 'string', role: 'dimension' })];
    const next = placeFields(sheet, [{ name: 'Profit', type: 'real', role: 'measure' }]);
    expect(next.rows.map((p) => p.field)).toEqual(['Sales', 'Profit']);
    expect(next.columns).toEqual(sheet.columns);
  });
  it('keeps the first-measure rules (dimension on Rows -> measure on Columns)', async () => {
    const { emptySheet, pillFor } = await import('./types');
    const sheet = emptySheet('ds');
    sheet.rows = [pillFor({ name: 'Category', type: 'string', role: 'dimension' })];
    const next = placeFields(sheet, [{ name: 'Sales', type: 'real', role: 'measure' }]);
    expect(next.columns.map((p) => p.field)).toEqual(['Sales']);
  });
});
