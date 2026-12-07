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


describe('DashboardEditor text dialog and zone menu', () => {
  beforeEach(() => {
    useStore.setState({
      workbook: makeWorkbook(),
      activeTab: 'Sheet 1',
      parameterValues: {},
      fields: { ds: [{ name: 'Region', type: 'string', role: 'dimension' }] },
      past: [],
      future: [],
      saved: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('opens Edit Text when a text object is dropped and shows the edited text', () => {
    render(<DashboardEditor name="Dash" />);
    fireEvent.drop(screen.getByTestId('dash-zone-root'), {
      dataTransfer: transfer({ 'application/x-chartlane-object': 'text' }),
    });
    expect(screen.getByRole('dialog', { name: 'Edit Text' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Text content'), { target: { value: 'Quarterly <Dashboard Name>' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByRole('dialog', { name: 'Edit Text' })).toBeNull();
    const zones = useStore.getState().workbook.dashboards.Dash.zones;
    const text = zones.find((zone) => zone.type === 'text');
    expect(text?.text).toBe('Quarterly <Dashboard Name>');
    expect(screen.getByTestId(`dash-text-${text?.id}`).textContent).toContain('Quarterly Dash');
  });

  it('opens Edit Text on double-click of a text zone', () => {
    render(<DashboardEditor name="Dash" />);
    fireEvent.drop(screen.getByTestId('dash-zone-root'), {
      dataTransfer: transfer({ 'application/x-chartlane-object': 'text' }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const text = useStore.getState().workbook.dashboards.Dash.zones.find((zone) => zone.type === 'text');
    fireEvent.doubleClick(screen.getByTestId(`dash-text-${text?.id}`));
    expect(screen.getByRole('dialog', { name: 'Edit Text' })).toBeTruthy();
  });

  it('zone menu Filters > Region adds a filter card zone and a shown filter on the sheet', () => {
    render(<DashboardEditor name="Dash" />);
    fireEvent.click(screen.getByTestId('dash-zone-one'));
    fireEvent.click(screen.getAllByRole('button', { name: 'More options' })[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: /Filters/ }));
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Region' }));
    const state = useStore.getState().workbook;
    expect(state.sheets['Sheet 1'].filters.some((f) => f.field.field === 'Region' && f.show)).toBe(true);
    expect(state.dashboards.Dash.zones.some((zone) => zone.type === 'filter' && zone.field === 'Region' && zone.sheet === 'Sheet 1')).toBe(true);
  });
});
