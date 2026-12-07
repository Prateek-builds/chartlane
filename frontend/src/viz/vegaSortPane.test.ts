// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { expect, it } from 'vitest';
import { engineOrdered } from './vegaSpec';
import { emptySheet } from '../types';
import type { Pill } from '../types';

const dim = (field: string): Pill => ({ field, agg: 'NONE', discrete: true, date: null, tableCalc: null, alias: null }) as Pill;

it('a manual order per parent and a nested field sort of an inner dimension are ordered by the engine, per pane', () => {
  const sheet = emptySheet('ds');
  sheet.rows = [dim('Region'), dim('Category')];
  const manual = { field: 'Category', by: 'manual', pill: null, direction: 'asc', order: [], parent: 'Region', orders: { East: ['A'] } } as never;
  const nested = { field: 'Category', by: 'field', pill: null, direction: 'desc', order: [] } as never;
  const nonNested = { field: 'Category', by: 'field', pill: null, direction: 'desc', order: [], nested: false } as never;
  const outer = { field: 'Region', by: 'field', pill: null, direction: 'desc', order: [] } as never;
  expect(engineOrdered(sheet, manual)).toBe(true);
  expect(engineOrdered(sheet, nested)).toBe(true);
  expect(engineOrdered(sheet, nonNested)).toBe(false);
  expect(engineOrdered(sheet, outer)).toBe(false);
  expect(engineOrdered(sheet, { ...(manual as object), orders: undefined } as never)).toBe(false);
});
