// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardEditor } from './DashboardEditor';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import { useUi } from '../uiStore';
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


describe('DashboardEditor Show/Hide button, presentation mode and container hint', () => {
  beforeEach(() => {
    const wb = makeWorkbook();
    wb.dashboards.Dash.zones.push({ id: 'box', type: 'container', direction: 'horizontal', children: [], x: 0, y: 0, w: 0, h: 0, floating: false } as Zone);
    wb.dashboards.Dash.zones[0].children = ['one', 'box'];
    useStore.setState({ workbook: wb, activeTab: 'Sheet 1', parameterValues: {}, past: [], future: [], saved: true });
    useUi.setState({ presentation: false });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    useUi.setState({ presentation: false });
  });

  it('a container offers Add Show/Hide Button, which adds a floating toggle button targeting it', () => {
    render(<DashboardEditor name="Dash" />);
    fireEvent.click(screen.getByTestId('dash-zone-box'));
    const toolbar = within(screen.getByTestId('dash-zone-box')).getByTestId('zone-toolbar');
    fireEvent.click(within(toolbar).getByRole('button', { name: 'More options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add Show/Hide Button' }));
    const zones = useStore.getState().workbook.dashboards.Dash.zones;
    const button = zones.find((zone) => (zone.type as string) === 'button') as unknown as { toggles?: string; floating: boolean };
    expect(button.toggles).toBe('box');
    expect(button.floating).toBe(true);
  });

  it('a tiled sheet zone does not offer Add Show/Hide Button', () => {
    render(<DashboardEditor name="Dash" />);
    const toolbar = within(screen.getByTestId('dash-zone-one')).getByTestId('zone-toolbar');
    fireEvent.click(within(toolbar).getByRole('button', { name: 'More options' }));
    expect(screen.queryByRole('menuitem', { name: 'Add Show/Hide Button' })).toBeNull();
  });

  it('presentation mode removes the left pane (Sheets, Objects, Layout) and leaving restores it', () => {
    render(<DashboardEditor name="Dash" />);
    expect(screen.getByTestId('dash-left-pane')).toBeTruthy();
    act(() => useUi.getState().setPresentation(true));
    expect(screen.queryByTestId('dash-left-pane')).toBeNull();
    expect(screen.getByTestId('dash-surface')).toBeTruthy();
    act(() => useUi.getState().setPresentation(false));
    expect(screen.getByTestId('dash-left-pane')).toBeTruthy();
  });

  it('an empty container shows the drop hint', () => {
    render(<DashboardEditor name="Dash" />);
    expect(within(screen.getByTestId('dash-zone-box')).getByText('Drop sheets or objects here')).toBeTruthy();
  });
});
