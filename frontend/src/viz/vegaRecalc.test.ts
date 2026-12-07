// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet } from '../types';
import type { QueryResult } from '../types';
import { recalculatedReferenceLines } from './vegaRecalc';

const result = {
  columns: [
    { key: 'c0', name: 'Category', field: 'Category', shelf: 'rows', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
    { key: 'c1', name: 'SUM(Sales)', field: 'Sales', shelf: 'columns', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
  ],
  rows: [['Furniture', 10], ['Technology', 40], ['Office', 4]],
  measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
} as unknown as QueryResult;

describe('recalculated reference lines', () => {
  const sheet = () => {
    const s = emptySheet('ds');
    s.referenceLines = [{ id: 'r1', axis: 'columns', kind: 'line', scope: 'table', formula: 'AVERAGE', field: { field: 'Sales', agg: 'SUM', discrete: false } as never, recalculated: true }];
    return s;
  };
  it('averages only the selected marks', () => {
    const out = recalculatedReferenceLines(sheet(), result, ['Furniture', 'Technology']);
    expect(out.lines[0]?.values?.[0]?.value).toBe(25);
    expect(out.definitions[0]?.labelText).toContain('Selection average: 25');
  });
  it('draws nothing without a selection or without the option', () => {
    expect(recalculatedReferenceLines(sheet(), result, []).lines).toEqual([]);
    const s = sheet();
    s.referenceLines![0]!.recalculated = false;
    expect(recalculatedReferenceLines(s, result, ['Furniture']).lines).toEqual([]);
  });
});
