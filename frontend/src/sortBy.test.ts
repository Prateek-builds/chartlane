// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { describe, expect, it } from 'vitest';
import { emptySheet } from './types';
import type { Pill } from './types';
import { activeSort, toggleSort } from './sortBy';
import { buildVegaSpec } from './viz/vegaSpec';

const dim = (field: string): Pill => ({ field, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null });
const sum = (field: string): Pill => ({ field, agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null });

describe('toolbar sort', () => {
  const sheet = () => {
    const s = emptySheet('ds');
    s.columns = [dim('Category')];
    s.rows = [sum('Sales')];
    return s;
  };
  it('sorts the dimension by the measure and toggles off', () => {
    const desc = toggleSort(sheet(), 'desc');
    expect(desc.sort[0]).toMatchObject({ field: 'Category', by: 'field', direction: 'desc' });
    expect(desc.sort[0]?.pill?.field).toBe('Sales');
    expect(activeSort(desc)?.direction).toBe('desc');
    expect(toggleSort(desc, 'asc').sort[0]?.direction).toBe('asc');
    expect(toggleSort(desc, 'desc').sort).toEqual([]);
  });
  it('reaches the vega x domain as a measure sort', () => {
    const q: any = {
      columns: [
        { key: 'c0', name: 'Category', field: 'Category', shelf: 'columns', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
        { key: 'c1', name: 'SUM(Sales)', field: 'Sales', shelf: 'rows', type: 'real', role: 'measure', discrete: false, agg: 'SUM' },
      ],
      rows: [['Furniture', 16], ['Technology', 41], ['Office Supplies', 3]],
      measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
    };
    const text = JSON.stringify(buildVegaSpec(toggleSort(sheet(), 'desc'), q));
    // The measure sort is resolved to an explicit domain: Technology (41), Furniture (16), Office Supplies (3).
    expect(text).toContain('"domain":["Technology","Furniture","Office Supplies"]');
  });
});
