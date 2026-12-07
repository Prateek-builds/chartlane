// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen } from '@testing-library/react';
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

const SHEET_NAMES = ['A', 'B', 'C', 'D'];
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

function applyToDashboard(): DashboardSpec2 {
  return {
    root: 'root',
    size: { mode: 'fixed', w: 800, h: 600 },
    zones: [
      {
        id: 'root',
        type: 'container',
        direction: 'horizontal',
        children: ['a', 'b', 'c', 'd'],
        distribute: true,
        x: 0,
        y: 0,
        w: 800,
        h: 600,
        floating: false,
      },
      sheetZone('a', 'A'),
      sheetZone('b', 'B'),
      sheetZone('c', 'C'),
      sheetZone('d', 'D'),
    ],
    actions: [],
  };
}

function regionFilter(
  applyTo: 'all' | 'selected',
  applyToSheets?: string[],
): Filter {
  return {
    kind: 'categorical',
    type: 'categorical',
    field: { field: 'Region' },
    values: ['West'],
    exclude: false,
    show: true,
    applyTo,
    applyToSheets,
  } as unknown as Filter;
}

function makeWorkbook(sourceFilter: Filter) {
  const workbook = emptyWorkbook('Test');
  workbook.datasources = [
    { id: 'ds1', name: 'Data One' },
    { id: 'ds2', name: 'Data Two' },
  ];

  for (const sheetName of SHEET_NAMES) {
    workbook.sheets[sheetName] = {
      ...emptySheet(sheetName === 'D' ? 'ds2' : 'ds1'),
      title: sheetName,
    };
  }

  workbook.sheets.A.filters = [sourceFilter];
  workbook.order = [...SHEET_NAMES];
  workbook.dashboards.Dash = applyToDashboard() as unknown as DashboardSpec;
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

function expectWestRegionFilter(sheetName: string) {
  const filters = canvasState.extraFilters[sheetName] ?? [];
  expect(filters).toHaveLength(1);
  expect(filters[0]).toMatchObject({
    field: { field: 'Region' },
    values: ['West'],
    show: false,
    applyTo: 'this',
  });
}

describe('DashboardView apply-to worksheet filter propagation', () => {
  beforeEach(() => {
    setDesktopWindowSize();
    canvasState.extraFilters = {};
    useStore.setState({
      workbook: makeWorkbook(regionFilter('all')),
      activeTab: 'A',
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

  it('propagates an apply-to-all filter only to sheets on the same datasource', () => {
    render(<DashboardView name="Dash" />);

    expect(screen.getAllByTestId(/^mark-/)).toHaveLength(4);

    expectWestRegionFilter('B');
    expectWestRegionFilter('C');
    expect(canvasState.extraFilters.A).toEqual([]);
    expect(canvasState.extraFilters.D).toEqual([]);
  });

  it('propagates an apply-to-selected filter only to the selected sheet', () => {
    useStore.setState({
      workbook: makeWorkbook(regionFilter('selected', ['D'])),
    });

    render(<DashboardView name="Dash" />);

    expect(screen.getAllByTestId(/^mark-/)).toHaveLength(4);

    expectWestRegionFilter('D');
    expect(canvasState.extraFilters.A).toEqual([]);
    expect(canvasState.extraFilters.B).toEqual([]);
    expect(canvasState.extraFilters.C).toEqual([]);
  });
});
