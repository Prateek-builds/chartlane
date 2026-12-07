// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet } from '../types';
import type { Field } from '../types';
import { newQuickFilter, sheetDimensions, withQuickFilter } from './quickFilter';

const fields: Field[] = [
  { name: 'Region', type: 'string', role: 'dimension' },
  { name: 'Order Date', type: 'date', role: 'dimension' },
  { name: 'Sales', type: 'real', role: 'measure' },
];

describe('quick filters', () => {
  it('lists the data source dimensions, falling back to the sheet pills', () => {
    const sheet = emptySheet('ds');
    expect(sheetDimensions(sheet, fields)).toEqual(['Region', 'Order Date']);
    sheet.rows = [{ field: 'Segment', agg: 'NONE', discrete: true }];
    expect(sheetDimensions(sheet, undefined)).toEqual(['Segment']);
  });

  it('creates an all-values categorical card and a range card for dates', () => {
    expect(newQuickFilter('Region', fields[0])).toMatchObject({ kind: 'categorical', values: [], exclude: true, show: true });
    expect(newQuickFilter('Order Date', fields[1])).toMatchObject({ kind: 'range', show: true });
  });

  it('adds the filter once and only turns an existing one on', () => {
    const sheet = emptySheet('ds');
    const added = withQuickFilter(sheet, 'Region', fields[0]);
    expect(added).toHaveLength(1);
    const again = withQuickFilter({ ...sheet, filters: added.map((f) => ({ ...f, show: false })) }, 'Region', fields[0]);
    expect(again).toHaveLength(1);
    expect(again[0].show).toBe(true);
  });
});
