// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { LegendPanel } from './MarksCard';
import { useUi } from '../uiStore';
import { emptySheet } from '../types';
import type { QueryResult } from '../types';

afterEach(cleanup);
beforeEach(() => useUi.setState({ legendPick: null }));

const sheet = emptySheet('ds');
sheet.marks.color = { field: 'Category', agg: 'NONE', discrete: true } as never;
const query: QueryResult = {
  columns: [
    { key: 'Category', name: 'Category', field: 'Category', shelf: 'color', type: 'string', role: 'dimension', discrete: true, agg: 'NONE' },
  ],
  rows: [['Technology'], ['Furniture'], ['Office Supplies']],
  measureNames: [],
  totals: { grand: [], sub: [] },
  sql: '',
  ms: 0,
  warnings: [],
};

it('clicking a legend entry highlights that member in the sheet; clicking it again clears; Ctrl adds', () => {
  render(<LegendPanel sheet={sheet} result={query} sheetName="Sheet 1" />);
  fireEvent.click(screen.getByTestId('legend-item-Furniture'));
  expect(useUi.getState().legendPick).toEqual({ sheet: 'Sheet 1', field: 'Category', values: ['Furniture'] });
  expect(screen.getByTestId('legend-item-Furniture').className).toContain('legend-item--on');
  expect(screen.getByTestId('legend-item-Technology').className).toContain('legend-item--dim');
  fireEvent.click(screen.getByTestId('legend-item-Technology'), { ctrlKey: true });
  expect(useUi.getState().legendPick?.values).toEqual(['Furniture', 'Technology']);
  fireEvent.click(screen.getByTestId('legend-item-Technology'), { metaKey: true });
  expect(useUi.getState().legendPick?.values).toEqual(['Furniture']);
  fireEvent.click(screen.getByTestId('legend-item-Furniture'));
  expect(useUi.getState().legendPick).toBeNull();
});

it('the editor legend (no sheet name) highlights members through the UI store', async () => {
  const { useUi } = await import('../uiStore');
  useUi.getState().setLegendSelection([]);
  render(<LegendPanel sheet={sheet} result={query} />);
  fireEvent.click(screen.getByTestId('legend-item-Furniture'));
  expect(useUi.getState().legendSelection).toEqual(['Furniture']);
  fireEvent.click(screen.getByTestId('legend-item-Furniture'));
  expect(useUi.getState().legendSelection).toEqual([]);
});
