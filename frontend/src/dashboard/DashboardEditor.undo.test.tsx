// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardEditor } from './DashboardEditor';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { DashboardSpec, Zone } from '../types';

vi.mock('../dnd', () => ({ startDrag: vi.fn(), endDrag: vi.fn() }));

vi.mock('../filters/FilterCard', () => ({
  FilterCard: ({ filter, sheetName }: { filter: { field: { field: string } }; sheetName?: string }) => (
    <div data-testid="filter-card-probe" data-sheet={sheetName}>{filter.field.field}</div>
  ),
}));

vi.mock('../components/Canvas', () => ({
  Canvas: ({
    sheetName,
    extraFilters,
    onSelect,
  }: {
    sheetName?: string;
    extraFilters?: unknown;
    onSelect?: (selection: Record<string, unknown>) => void;
  }) => (
    <button
      type="button"
      data-testid={`canvas-${sheetName}`}
      data-filters={JSON.stringify(extraFilters ?? [])}
      onClick={() => onSelect?.({ field: 'Region', values: ['West'] })}
    >
      {sheetName}
    </button>
  ),
}));

function sheetZone(id: string, sheet: string): Zone {
  return {
    id,
    type: 'sheet',
    sheet,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    floating: false,
  };
}

function makeWorkbook() {
  const workbook = emptyWorkbook('Test');
  workbook.datasources = [{ id: 'ds', name: 'Data' }];
  workbook.sheets['Sheet 1'] = {
    ...emptySheet('ds'),
    title: 'Sheet 1',
  };
  workbook.sheets['Sheet 2'] = {
    ...emptySheet('ds'),
    title: 'Sheet 2',
  };
  workbook.order = ['Sheet 1', 'Sheet 2'];

  const dashboard: DashboardSpec = {
    size: { mode: 'fixed', w: 800, h: 600 },
    zones: [
      {
        id: 'root',
        type: 'container',
        direction: 'vertical',
        children: ['one'],
        x: 0,
        y: 0,
        w: 800,
        h: 600,
        floating: false,
      },
      sheetZone('one', 'Sheet 1'),
    ],
    actions: [],
  };
  workbook.dashboards.Dash = dashboard;
  return workbook;
}

function transfer(initial: Record<string, string> = {}) {
  const values = { ...initial };
  return {
    values,
    getData: vi.fn((type: string) => values[type] ?? ''),
    setData: vi.fn((type: string, value: string) => {
      values[type] = value;
    }),
    effectAllowed: 'copy',
    dropEffect: 'copy',
    types: Object.keys(values),
  };
}


describe('DashboardEditor undo, filter cards and centre drops', () => {
  beforeEach(() => {
    useStore.setState({
      workbook: makeWorkbook(),
      activeTab: 'Sheet 1',
      parameterValues: {},
      past: [],
      future: [],
      saved: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('undo restores a removed zone with its place in the layout', () => {
    render(<DashboardEditor name="Dash" />);
    fireEvent.drop(screen.getByTestId('dash-zone-one'), {
      dataTransfer: transfer({ 'application/x-chartlane-sheet': 'Sheet 2' }),
    });
    const before = JSON.stringify(useStore.getState().workbook.dashboards.Dash);
    const added = useStore.getState().workbook.dashboards.Dash.zones.find((zone) => zone.sheet === 'Sheet 2');
    fireEvent.click(screen.getByRole('button', { name: `Remove zone ${added?.id}` }));
    expect(useStore.getState().workbook.dashboards.Dash.zones.some((zone) => zone.id === added?.id)).toBe(false);
    expect(useStore.getState().past.length).toBeGreaterThan(0);
    useStore.getState().undo();
    expect(JSON.stringify(useStore.getState().workbook.dashboards.Dash)).toBe(before);
    useStore.getState().redo();
    expect(useStore.getState().workbook.dashboards.Dash.zones.some((zone) => zone.id === added?.id)).toBe(false);
  });

  it('a filter zone renders its card for the zone sheet (members load in edit mode)', () => {
    const wb = useStore.getState().workbook;
    wb.sheets['Sheet 1'].filters = [
      { field: { field: 'Region', agg: 'NONE', discrete: true }, kind: 'categorical', context: false, values: [], exclude: true, show: true },
    ] as never;
    wb.dashboards.Dash.zones.push({ id: 'f1', type: 'filter', sheet: 'Sheet 1', field: 'Region', x: 0, y: 0, w: 0, h: 0, floating: false } as Zone);
    wb.dashboards.Dash.zones[0].children = ['one', 'f1'];
    useStore.setState({ workbook: { ...wb } });
    render(<DashboardEditor name="Dash" />);
    expect(screen.getByTestId('filter-card-probe').getAttribute('data-sheet')).toBe('Sheet 1');
  });

  it('dropping an object on the middle of a sheet zone inserts on the nearest edge', () => {
    render(<DashboardEditor name="Dash" />);
    const zone = screen.getByTestId('dash-zone-one');
    zone.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    // centre-left of the zone: nearest edge is the left one (x=0.4 vs y=0.5)
    fireEvent.drop(zone, {
      clientX: 160,
      clientY: 100,
      dataTransfer: transfer({ 'application/x-chartlane-object': 'blank' }),
    });
    const zones = useStore.getState().workbook.dashboards.Dash.zones;
    const blank = zones.find((item) => item.type === 'blank');
    expect(blank).toBeDefined();
    const container = zones.find((item) => (item.children ?? []).includes(blank?.id ?? ''));
    expect(container?.direction).toBe('horizontal');
    expect(container?.children?.[0]).toBe(blank?.id);
  });
});
