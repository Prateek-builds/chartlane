// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DashboardView } from './DashboardView';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { DashboardSpec } from '../types';

const seen = vi.hoisted(() => ({ filters: {} as Record<string, any[]>, highlight: {} as Record<string, any> }));

vi.mock('../components/Canvas', () => ({
  Canvas: ({ sheetName, extraFilters, highlight, onSelect }: any) => {
    seen.filters[sheetName] = extraFilters ?? [];
    seen.highlight[sheetName] = highlight;
    return (
      <button
        data-testid={`mark-${sheetName}`}
        onClick={() =>
          onSelect?.({ field: 'Region', values: ['East'], tuples: [{ Region: 'East', Category: 'Furniture' }] })
        }
      />
    );
  },
}));

const zone = (id: string, sheet: string) => ({ id, type: 'sheet', sheet, x: 0, y: 0, w: 0, h: 0, floating: false });

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1300 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  seen.filters = {};
  seen.highlight = {};
  const workbook = emptyWorkbook('T');
  workbook.datasources = [{ id: 'ds', name: 'Data' }];
  for (const name of ['A', 'B', 'C']) workbook.sheets[name] = { ...emptySheet('ds'), title: name };
  workbook.order = ['A', 'B', 'C'];
  workbook.dashboards.Dash = {
    root: 'root',
    size: { mode: 'fixed', w: 800, h: 600 },
    zones: [
      { id: 'root', type: 'container', direction: 'horizontal', children: ['a', 'b', 'c'], distribute: true, x: 0, y: 0, w: 800, h: 600, floating: false },
      zone('a', 'A'),
      zone('b', 'B'),
      zone('c', 'C'),
    ],
    actions: [
      { type: 'filter', source: ['A'], targets: ['B'], on: 'select', fields: [], clear: 'show_all' },
      { type: 'highlight', source: ['A'], targets: ['C'], on: 'select', fields: [], clear: 'show_all' },
    ],
  } as unknown as DashboardSpec;
  useStore.setState({ workbook, activeTab: 'A', past: [], future: [], saved: true });
});
afterEach(cleanup);

it('a mark on a two-dimension view filters the target on both dimensions and highlights by the pair', () => {
  render(<DashboardView name="Dash" />);
  fireEvent.click(screen.getByTestId('mark-A'));
  expect(seen.filters.B.map((f) => [f.field.field, f.values])).toEqual([
    ['Region', ['East']],
    ['Category', ['Furniture']],
  ]);
  expect(seen.highlight.C).toEqual({ values: ['East'], tuples: [{ Region: 'East', Category: 'Furniture' }] });
});
