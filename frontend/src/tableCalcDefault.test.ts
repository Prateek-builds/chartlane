// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { expect, it } from 'vitest';
import { defaultComputeUsing } from './tableCalcDefault';
import { emptySheet } from './types';
import type { Pill } from './types';

const dim = (field: string): Pill => ({ field, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null }) as Pill;
const measure: Pill = { field: 'Sales', agg: 'SUM', discrete: false, date: null, tableCalc: null, alias: null } as Pill;

it('dimensions only on Columns: Table (across)', () => {
  const sheet = emptySheet('ds');
  sheet.columns = [dim('Category')];
  sheet.rows = [measure];
  expect(defaultComputeUsing(sheet)).toBe('table_across');
});

it('dimensions on both Rows and Columns: Table (across)', () => {
  const sheet = emptySheet('ds');
  sheet.columns = [dim('Category')];
  sheet.rows = [dim('Region'), measure];
  expect(defaultComputeUsing(sheet)).toBe('table_across');
});

it('dimensions only on Rows: Table (down)', () => {
  const sheet = emptySheet('ds');
  sheet.rows = [dim('Category')];
  sheet.columns = [measure];
  expect(defaultComputeUsing(sheet)).toBe('table_down');
});
