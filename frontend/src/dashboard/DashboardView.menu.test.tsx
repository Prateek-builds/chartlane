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
import { DashboardView } from './DashboardView';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { DashboardSpec } from '../types';
import type { DashboardSpec2, Zone2 } from './spec2';

const canvasState = vi.hoisted(() => ({
  extraFilters: {} as Record<string, unknown[]>,
}));

vi.mock('../components/Canvas', () => ({
  Canvas: ({
    sheetName,
    extraFilters,
    onMenu,
  }: {
    sheetName?: string;
    extraFilters?: unknown[];
    onMenu?: (event: {
      field: string;
      values: string[];
      x: number;
      y: number;
    }) => void;
  }) => {
    if (sheetName) {
      canvasState.extraFilters[sheetName] = extraFilters ?? [];
    }

    return (
      <div>
        <button
          type="button"
          data-testid={`menu-${sheetName}`}
          onClick={() =>
            onMenu?.({
              field: 'Region',
              values: ['West'],
              x: 70,
              y: 80,
            })
          }
        >
          Menu {sheetName}
        </button>
        <button type="button" data-testid={`canvas-${sheetName}`}>
          {sheetName}
        </button>
      </div>
    );
  },
}));

const SHEET_NAMES = ['A', 'B', 'C'];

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

function sheetDashboard(
  actions: DashboardSpec2['actions'] = [],
): DashboardSpec2 {
  return fixedDashboard(
    [
      containerZone('root', 'horizontal', ['a', 'b', 'c']),
      sheetZone('a', 'A'),
      sheetZone('b', 'B'),
      sheetZone('c', 'C'),
    ],
    actions,
  );
}

function makeWorkbook(dashboard: DashboardSpec2 = sheetDashboard()) {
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

describe('DashboardView menu actions', () => {
  beforeEach(() => {
    setDesktopWindowSize();
    canvasState.extraFilters = {};
    useStore.setState({
      workbook: makeWorkbook(),
      activeTab: 'A',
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

  it('applies only the picked menu action to its target', () => {
    useStore.setState({
      workbook: makeWorkbook(
        sheetDashboard([
          {
            type: 'filter',
            name: 'F1',
            source: ['A'],
            targets: ['B'],
            on: 'menu',
            fields: ['Region'],
            clear: 'show_all',
          },
          {
            type: 'filter',
            name: 'F2',
            source: ['A'],
            targets: ['C'],
            on: 'menu',
            fields: ['Region'],
            clear: 'show_all',
          },
        ]),
      ),
    });

    render(<DashboardView name="Dash" />);

    expect(canvasState.extraFilters.B).toEqual([]);
    expect(canvasState.extraFilters.C).toEqual([]);

    fireEvent.click(screen.getByTestId('menu-A'));

    const menu = screen.getByRole('menu');
    expect(within(menu).getByText('F1')).not.toBeNull();
    expect(within(menu).getByText('F2')).not.toBeNull();

    fireEvent.click(within(menu).getByText('F1'));

    const filters = canvasState.extraFilters.B ?? [];
    expect(filters).toHaveLength(1);
    expect(filters[0]).toMatchObject({
      field: { field: 'Region' },
      values: ['West'],
    });
    expect(canvasState.extraFilters.C).toEqual([]);
  });
});
