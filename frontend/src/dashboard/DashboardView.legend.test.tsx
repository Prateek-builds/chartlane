// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DashboardView } from './DashboardView';
import { useStore } from '../store';
import { useUi } from '../uiStore';
import { emptySheet, emptyWorkbook } from '../types';
import type { DashboardSpec } from '../types';

const seen = vi.hoisted(() => ({ highlight: {} as Record<string, unknown> }));

vi.mock('../components/Canvas', () => ({
  Canvas: ({ sheetName, highlight }: { sheetName?: string; highlight?: unknown }) => {
    if (sheetName) seen.highlight[sheetName] = highlight;
    return <div data-testid={`mark-${sheetName}`} />;
  },
}));

const zone = (id: string, sheet: string) => ({ id, type: 'sheet', sheet, x: 0, y: 0, w: 0, h: 0, floating: false });

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1300 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  seen.highlight = {};
  const workbook = emptyWorkbook('T');
  workbook.datasources = [{ id: 'ds', name: 'Data' }];
  for (const name of ['A', 'B']) workbook.sheets[name] = { ...emptySheet('ds'), title: name };
  workbook.order = ['A', 'B'];
  workbook.dashboards.Dash = {
    root: 'root',
    size: { mode: 'fixed', w: 800, h: 600 },
    zones: [
      { id: 'root', type: 'container', direction: 'horizontal', children: ['a', 'b'], distribute: true, x: 0, y: 0, w: 800, h: 600, floating: false },
      zone('a', 'A'),
      zone('b', 'B'),
    ],
    actions: [{ type: 'highlight', source: ['A'], targets: ['B'], on: 'select', fields: ['Region'], clear: 'show_all' }],
  } as unknown as DashboardSpec;
  useStore.setState({ workbook, activeTab: 'A', past: [], future: [], saved: true });
  useUi.setState({ legendPick: null });
});

afterEach(cleanup);

it('a legend entry in one sheet highlights the highlight-action targets', () => {
  render(<DashboardView name="Dash" />);
  expect(seen.highlight.B ?? null).toBeNull();
  act(() => useUi.getState().setLegendPick({ sheet: 'A', field: 'Region', values: ['East'] }));
  expect(seen.highlight.B).toEqual({ values: ['East'] });
  act(() => useUi.getState().setLegendPick(null));
  expect(seen.highlight.B ?? null).toBeNull();
});
