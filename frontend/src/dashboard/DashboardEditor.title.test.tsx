// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DashboardEditor } from './DashboardEditor';
import { DashboardView } from './DashboardView';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { DashboardSpec } from '../types';

vi.mock('../dnd', () => ({ startDrag: vi.fn(), endDrag: vi.fn() }));
vi.mock('../components/Canvas', () => ({ Canvas: () => <div /> }));

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1300 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
  const workbook = emptyWorkbook('T');
  workbook.datasources = [{ id: 'ds', name: 'D' }];
  workbook.sheets.S = { ...emptySheet('ds'), title: 'S' };
  workbook.order = ['S'];
  workbook.dashboards.Sales = {
    size: { mode: 'fixed', w: 800, h: 600 },
    zones: [{ id: 'root', type: 'container', direction: 'vertical', children: [], x: 0, y: 0, w: 800, h: 600, floating: false }],
    actions: [],
  } as unknown as DashboardSpec;
  useStore.setState({ workbook, activeTab: 'S', past: [], future: [], saved: true });
});
afterEach(cleanup);

it('Size has device presets (Desktop, Laptop, Tablet, Phone)', () => {
  render(<DashboardEditor name="Sales" />);
  const preset = screen.getByTestId('dash-size-preset');
  expect(Array.from(preset.querySelectorAll('option')).map((o) => o.textContent)).toEqual([
    'Custom size', 'Desktop Browser (1000 x 800)', 'Laptop (1366 x 768)', 'Tablet (768 x 1024)', 'Phone (375 x 667)',
  ]);
  fireEvent.change(preset, { target: { value: 'tablet' } });
  expect(useStore.getState().workbook.dashboards.Sales.size).toMatchObject({ mode: 'fixed', w: 768, h: 1024 });
});

it('Show dashboard title adds the name above the dashboard, in the editor and the viewer', () => {
  const { unmount } = render(<DashboardView name="Sales" />);
  expect(screen.queryByTestId('dash-title')).toBeNull();
  unmount();
  render(<DashboardEditor name="Sales" />);
  fireEvent.click(screen.getByTestId('dash-show-title'));
  expect((useStore.getState().workbook.dashboards.Sales as { showTitle?: boolean }).showTitle).toBe(true);
  cleanup();
  render(<DashboardView name="Sales" />);
  expect(screen.getByTestId('dash-title').textContent).toBe('Sales');
});

it('the left pane has Dashboard and Layout tabs', () => {
  render(<DashboardEditor name="Sales" />);
  expect(screen.getByTestId('dash-sheet-S')).toBeTruthy();
  expect(screen.queryByRole('tree', { name: 'Layout' })).toBeNull();
  fireEvent.click(screen.getByTestId('dash-tab-layout'));
  expect(screen.getByRole('tree', { name: 'Layout' })).toBeTruthy();
  expect(screen.queryByTestId('dash-sheet-S')).toBeNull();
});
