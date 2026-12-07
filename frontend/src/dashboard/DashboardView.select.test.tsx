// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardView } from './DashboardView';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { DashboardSpec, Filter } from '../types';
import type { DashboardSpec2, Zone2 } from './spec2';

const canvasState = vi.hoisted(() => ({
  extraFilters: {} as Record<string, unknown[]>,
}));

vi.mock('../components/Canvas', () => ({
  Canvas: ({
    sheetName,
    extraFilters,
    onSelect,
  }: {
    sheetName?: string;
    extraFilters?: unknown[];
    onSelect?: (selection: { field: string; values: string[] }) => void;
  }) => {
    if (sheetName) {
      canvasState.extraFilters[sheetName] = extraFilters ?? [];
    }

    return (
      <button
        type="button"
        data-testid={`mark-${sheetName}`}
        onClick={() =>
          onSelect?.({ field: 'Region', values: ['Central'] })
        }
      >
        {sheetName}
      </button>
    );
  },
}));

const SHEET_NAMES = ['Sales by Region', 'B', 'C', 'D'];
const originalSetActiveTab = useStore.getState().setActiveTab;

function sheetZone(id: string, sheet: string): Zone2 {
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

function containerZone(
  id: string,
  direction: 'horizontal' | 'vertical',
  children: string[],
): Zone2 {
  return {
    id,
    type: 'container',
    direction,
    children,
    distribute: true,
    x: 0,
    y: 0,
    w: 800,
    h: 600,
    floating: false,
  };
}

function fixedDashboard(
  zones: Zone2[],
  actions: DashboardSpec2['actions'] = [],
): DashboardSpec2 {
  return {
    root: 'root',
    size: { mode: 'fixed', w: 800, h: 600 },
    zones,
    actions,
  };
}

function selectDashboard(): DashboardSpec2 {
  return fixedDashboard(
    [
      containerZone('root', 'vertical', ['row-one', 'row-two']),
      containerZone('row-one', 'horizontal', ['source', 'b']),
      containerZone('row-two', 'horizontal', ['c', 'd']),
      sheetZone('source', 'Sales by Region'),
      sheetZone('b', 'B'),
      sheetZone('c', 'C'),
      sheetZone('d', 'D'),
    ],
    [
      {
        type: 'filter',
        source: ['Sales by Region'],
        targets: ['B', 'C', 'D'],
        on: 'select',
        fields: ['Region'],
        clear: 'show_all',
      },
    ],
  );
}

function controlsDashboard(): DashboardSpec2 {
  return fixedDashboard([
    containerZone('root', 'vertical', ['region-filter', 'top-n']),
    {
      id: 'region-filter',
      type: 'filter',
      sheet: 'Sales by Region',
      field: 'Region',
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      floating: false,
    },
    {
      id: 'top-n',
      type: 'parameter',
      field: 'Top N',
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      floating: false,
    },
  ]);
}

function makeWorkbook(dashboard: DashboardSpec2 = selectDashboard()) {
  const workbook = emptyWorkbook('Test');
  workbook.datasources = [{ id: 'ds', name: 'Data' }];

  for (const sheetName of SHEET_NAMES) {
    workbook.sheets[sheetName] = {
      ...emptySheet('ds'),
      title: sheetName,
    };
  }

  workbook.order = [...SHEET_NAMES];
  workbook.dashboards.Dash = dashboard as unknown as DashboardSpec;
  return workbook;
}

function setDesktopWindowSize() {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: 1300,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    value: 900,
  });
}

function expectCentralRegionFilter(sheetName: string) {
  const filters = canvasState.extraFilters[sheetName] ?? [];
  expect(filters).toHaveLength(1);
  expect(filters[0]).toMatchObject({
    field: { field: 'Region' },
    values: ['Central'],
  });
}

describe('DashboardView select actions and controls', () => {
  beforeEach(() => {
    setDesktopWindowSize();
    canvasState.extraFilters = {};
    useStore.setState({
      workbook: makeWorkbook(),
      activeTab: 'Sales by Region',
      parameterValues: {},
      past: [],
      future: [],
      saved: true,
    });
  });

  afterEach(() => {
    cleanup();
    useStore.setState({ setActiveTab: originalSetActiveTab });
    vi.clearAllMocks();
  });

  it('filters only the action targets and ignores selections from non-sources', () => {
    render(<DashboardView name="Dash" />);

    expect(screen.getAllByTestId(/^mark-/)).toHaveLength(4);

    fireEvent.click(screen.getByTestId('mark-Sales by Region'));

    expectCentralRegionFilter('B');
    expectCentralRegionFilter('C');
    expectCentralRegionFilter('D');
    expect(canvasState.extraFilters['Sales by Region']).toEqual([]);

    const filtersAfterSourceSelection = { ...canvasState.extraFilters };

    fireEvent.click(screen.getByTestId('mark-B'));

    expect(canvasState.extraFilters).toEqual(filtersAfterSourceSelection);
  });

  it('renders a visible sheet filter card and an accessible parameter control', () => {
    const workbook = makeWorkbook(controlsDashboard());
    workbook.sheets['Sales by Region'].filters = [
      {
        kind: 'categorical',
        type: 'categorical',
        field: { field: 'Region' },
        values: ['Central'],
        exclude: false,
        show: true,
      } as unknown as Filter,
    ];
    workbook.parameters = [
      {
        name: 'Top N',
        type: 'number',
        value: 10,
        min: 1,
        max: 100,
        step: 1,
      } as unknown as (typeof workbook.parameters)[number],
    ];
    useStore.setState({ workbook, parameterValues: {} });

    render(<DashboardView name="Dash" />);

    const filterZone = screen.getByTestId('zone-region-filter');
    expect(filterZone.textContent).toContain('Region');
    expect(filterZone.querySelector('.dash-placeholder')).toBeNull();

    const parameterZone = screen.getByTestId('zone-top-n');
    expect(parameterZone.textContent).toContain('Top N');

    const parameterControl =
      within(parameterZone).queryByRole('spinbutton') ??
      within(parameterZone).queryByRole('combobox') ??
      within(parameterZone).queryByRole('textbox') ??
      within(parameterZone).queryByRole('slider');

    expect(parameterControl).not.toBeNull();
    expect(parameterControl?.tagName).toMatch(/^(INPUT|SELECT)$/);
  });
});
