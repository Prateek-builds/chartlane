// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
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

describe('DashboardEditor panels', () => {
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
    vi.restoreAllMocks();
  });

  it('stores range size limits and can return to automatic sizing', () => {
    render(<DashboardEditor name="Dash" />);

    fireEvent.change(screen.getByLabelText('Size mode'), {
      target: { value: 'range' },
    });
    fireEvent.change(screen.getByLabelText('Min width'), {
      target: { value: '800' },
    });
    fireEvent.change(screen.getByLabelText('Max width'), {
      target: { value: '1400' },
    });

    expect(useStore.getState().workbook.dashboards.Dash.size).toMatchObject({
      mode: 'range',
      minW: 800,
      maxW: 1400,
    });

    fireEvent.change(screen.getByLabelText('Size mode'), {
      target: { value: 'automatic' },
    });
    expect(useStore.getState().workbook.dashboards.Dash.size.mode).toBe(
      'automatic',
    );
  });

  it('stores outer padding and border settings for the selected sheet zone', () => {
    render(<DashboardEditor name="Dash" />);

    fireEvent.click(screen.getByTestId('dash-zone-one'));

    const properties = screen.getByTestId('dash-zone-props');
    fireEvent.change(within(properties).getByLabelText('Outer padding'), {
      target: { value: '6' },
    });
    fireEvent.click(
      within(screen.getByTestId('dash-zone-props')).getByRole('checkbox', {
        name: 'Border',
      }),
    );

    const zone = useStore
      .getState()
      .workbook.dashboards.Dash.zones.find((candidate) => candidate.id === 'one');
    expect(zone).toBeDefined();
    expect(zone).toMatchObject({
      padding: { outer: 6 },
    });
    expect(zone).toHaveProperty('border', expect.any(Object));
  });

  it('hides a zone from the Layout tree visibility toggle', () => {
    render(<DashboardEditor name="Dash" />);

    fireEvent.click(screen.getByTestId('dash-tab-layout'));
    fireEvent.click(
      screen.getByRole('button', { name: 'Toggle visibility of one' }),
    );

    const zone = useStore
      .getState()
      .workbook.dashboards.Dash.zones.find((candidate) => candidate.id === 'one');
    expect(zone).toBeDefined();
    expect(zone).toHaveProperty('visible', false);
  });

  it('adds a Go to sheet action from the all-action-types dialog', () => {
    render(<DashboardEditor name="Dash" />);

    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    fireEvent.click(screen.getByTestId('dash-all-actions'));

    const dialog = screen.getByRole('dialog', { name: 'Actions' });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Add Go to sheet' }),
    );

    const actions = useStore.getState().workbook.dashboards.Dash.actions;
    expect(actions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'goto_sheet',
        }),
      ]),
    );
  });
});
