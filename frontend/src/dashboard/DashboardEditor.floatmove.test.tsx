// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardEditor } from './DashboardEditor';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { DashboardSpec, Zone } from '../types';

vi.mock('../dnd', () => ({ startDrag: vi.fn(), endDrag: vi.fn() }));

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


describe('DashboardEditor floating zones move with the pointer', () => {
  beforeEach(() => {
    const wb = makeWorkbook();
    wb.dashboards.Dash.zones.push({ id: 'float1', type: 'text', text: 'Note', x: 40, y: 40, w: 100, h: 50, floating: true } as Zone);
    useStore.setState({ workbook: wb, activeTab: 'Sheet 1', parameterValues: {}, past: [], future: [], saved: true });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const zoneOf = () => useStore.getState().workbook.dashboards.Dash.zones.find((zone) => zone.id === 'float1')!;

  it('dragging the grip moves the floating zone (x,y change, still floating) and clamps to the dashboard', () => {
    render(<DashboardEditor name="Dash" />);
    const grip = within(screen.getByTestId('dash-zone-float1')).getByTestId('zone-grip');
    fireEvent.pointerDown(grip, { clientX: 100, clientY: 100, button: 0 });
    fireEvent(window, new MouseEvent('pointermove', { clientX: 160, clientY: 130 }));
    fireEvent(window, new MouseEvent('pointerup', {}));
    const moved = zoneOf();
    expect(moved.floating).toBe(true);
    expect(moved.x).toBeGreaterThan(40);
    expect(moved.y).toBeGreaterThan(40);
    fireEvent.pointerDown(grip, { clientX: 100, clientY: 100, button: 0 });
    fireEvent(window, new MouseEvent('pointermove', { clientX: -5000, clientY: -5000 }));
    fireEvent(window, new MouseEvent('pointerup', {}));
    expect(zoneOf().x).toBe(0);
    expect(zoneOf().y).toBe(0);
  });

  it('floating zones are not HTML5-draggable (that only re-tiles them)', () => {
    render(<DashboardEditor name="Dash" />);
    expect(screen.getByTestId('dash-zone-float1').getAttribute('draggable')).not.toBe('true');
    expect(screen.getByTestId('dash-zone-one').getAttribute('draggable')).toBe('true');
  });
});
