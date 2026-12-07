// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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

describe('DashboardEditor', () => {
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

  it('uses dashboard drag MIME types and updates the dashboard size', () => {
    render(<DashboardEditor name="Dash" />);

    const sheetDrag = transfer();
    fireEvent.dragStart(screen.getByTestId('dash-sheet-Sheet 1'), {
      dataTransfer: sheetDrag,
    });
    expect(sheetDrag.setData).toHaveBeenCalledWith(
      'application/x-chartlane-sheet',
      'Sheet 1',
    );

    const objectDrag = transfer();
    fireEvent.dragStart(screen.getByTestId('dash-object-text'), {
      dataTransfer: objectDrag,
    });
    expect(objectDrag.setData).toHaveBeenCalledWith(
      'application/x-chartlane-object',
      'text',
    );

    fireEvent.change(screen.getByLabelText('Width'), {
      target: { value: '900' },
    });
    expect(useStore.getState().workbook.dashboards.Dash.size.w).toBe(900);

    fireEvent.change(screen.getByLabelText('Size mode'), {
      target: { value: 'automatic' },
    });
    expect(useStore.getState().workbook.dashboards.Dash.size.mode).toBe(
      'automatic',
    );
  });

  it('adds a dropped sheet through the layout and removes its selected zone', () => {
    render(<DashboardEditor name="Dash" />);

    fireEvent.drop(screen.getByTestId('dash-zone-one'), {
      dataTransfer: transfer({
        'application/x-chartlane-sheet': 'Sheet 2',
      }),
    });

    const zones = useStore.getState().workbook.dashboards.Dash.zones;
    const added = zones.find(
      (zone) => zone.type === 'sheet' && zone.sheet === 'Sheet 2',
    );
    expect(added).toBeDefined();
    expect(screen.getByTestId('canvas-Sheet 2')).toBeTruthy();
    if (!added) throw new Error('Dropped sheet zone was not added');

    fireEvent.click(
      screen.getByRole('button', { name: `Remove zone ${added.id}` }),
    );
    expect(
      useStore
        .getState()
        .workbook.dashboards.Dash.zones.some((zone) => zone.id === added.id),
    ).toBe(false);
  });

  it('passes filters produced by dashboard actions to target sheets', () => {
    const workbook = makeWorkbook();
    workbook.dashboards.Dash.zones[0].children = ['one', 'two'];
    workbook.dashboards.Dash.zones.push(sheetZone('two', 'Sheet 2'));
    workbook.dashboards.Dash.actions.push({
      type: 'filter',
      source: ['Sheet 1'],
      targets: ['Sheet 2'],
      on: 'select',
      fields: ['Region'],
      clear: 'show_all',
    });
    useStore.setState({ workbook });

    render(<DashboardEditor name="Dash" />);
    fireEvent.click(screen.getByTestId('canvas-Sheet 1'));

    const filters = screen
      .getByTestId('canvas-Sheet 2')
      .getAttribute('data-filters');
    expect(filters).toContain('Region');
    expect(filters).toContain('West');
  });

  it('adds and removes an on-select action from the actions panel', () => {
    render(<DashboardEditor name="Dash" />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    // Field is a pick list (no free typing); Sheet 1 has no dimensions here so only 'All fields' exists.
    expect(screen.getByLabelText('Field').tagName).toBe('SELECT');
    fireEvent.change(screen.getByLabelText('Run action on'), {
      target: { value: 'hover' },
    });
    fireEvent.change(screen.getByLabelText('Clearing the selection will'), {
      target: { value: 'keep' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add action' }));

    const actions = useStore.getState().workbook.dashboards.Dash.actions;
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      type: 'filter',
      source: ['Sheet 1'],
      targets: ['Sheet 2'],
      fields: [],
      on: 'hover',
      clear: 'keep',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove action 1' }));
    expect(useStore.getState().workbook.dashboards.Dash.actions).toHaveLength(0);
  });

  it('adds a sheet dropped on the empty root of a new dashboard', () => {
    const wb = useStore.getState().workbook;
    wb.dashboards.Dash.zones = [
      { id: 'root', type: 'container', direction: 'vertical', children: [], x: 0, y: 0, w: 800, h: 600, floating: false },
    ] as never;
    useStore.setState({ workbook: { ...wb } });
    render(<DashboardEditor name="Dash" />);
    fireEvent.drop(screen.getByTestId('dash-zone-root'), {
      clientX: 400,
      clientY: 300,
      dataTransfer: transfer({ 'application/x-chartlane-sheet': 'Sheet 1' }),
    });
    const zones = useStore.getState().workbook.dashboards.Dash.zones;
    expect(zones.some((zone) => zone.type === 'sheet' && zone.sheet === 'Sheet 1')).toBe(true);
  });
});
