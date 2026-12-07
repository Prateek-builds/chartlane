// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { LegendPanel } from './MarksCard';
import { emptySheet } from '../types';
import type { Pill, QueryResult } from '../types';

afterEach(cleanup);

it('a continuous exact date on Colour is a gradient with the first and last date, not one entry per date', () => {
  const sheet = emptySheet('ds');
  sheet.marks.color = { field: 'Order Date', agg: 'NONE', discrete: false, date: { mode: 'trunc', part: 'month' }, tableCalc: null, alias: null } as unknown as Pill;
  const result = {
    columns: [{ key: 'c0', name: 'MONTH(Order Date)', field: 'Order Date', shelf: 'color', type: 'date', role: 'dimension', discrete: false, agg: 'NONE' }],
    rows: [['2022-01-01T00:00:00'], ['2022-02-01T00:00:00'], ['2024-12-01T00:00:00']],
    measureNames: [], totals: { grand: [], sub: [] }, sql: '', ms: 0, warnings: [],
  } as unknown as QueryResult;
  const { container } = render(<LegendPanel sheet={sheet} result={result} />);
  expect(screen.getByTestId('legend-date-gradient-color')).toBeTruthy();
  expect(screen.getByTestId('legend-date-ticks-color').textContent).toBe('Jan 2022Dec 2024');
  expect(container.querySelectorAll('.legend-item')).toHaveLength(0);
});
