// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  act,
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
  highlights: {} as Record<string, { values: unknown[] } | null>,
}));

vi.mock('../components/Canvas', () => ({
  Canvas: ({
    sheetName,
    extraFilters,
    highlight,
    onHover,
    onMenu,
  }: {
    sheetName?: string;
    extraFilters?: unknown[];
    highlight?: { values: unknown[] } | null;
    onHover?: (
      event: {
        field: string;
        values: string[];
        x: number;
        y: number;
      } | null,
    ) => void;
    onMenu?: (event: {
      field: string;
      values: string[];
      x: number;
      y: number;
    }) => void;
  }) => {
    if (sheetName) {
      canvasState.extraFilters[sheetName] = extraFilters ?? [];
      canvasState.highlights[sheetName] = highlight ?? null;
    }

    return (
      <div>
        <button
          type="button"
          data-testid={`hover-${sheetName}`}
          onMouseEnter={() =>
            onHover?.({
              field: 'Region',
              values: ['West'],
              x: 50,
              y: 60,
            })
          }
          onMouseLeave={() => onHover?.(null)}
        >
          Hover {sheetName}
        </button>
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

const SHEET_NAMES = ['A', 'B', 'T'];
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

function sheetDashboard(
  actions: DashboardSpec2['actions'] = [],
): DashboardSpec2 {
  return fixedDashboard(
    [
      containerZone('root', 'horizontal', ['a', 'b']),
      sheetZone('a', 'A'),
      sheetZone('b', 'B'),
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

function expectWestRegionFilter(filter: unknown, exclude: boolean) {
  expect(filter).toMatchObject({
    kind: 'categorical',
    field: { field: 'Region' },
    values: ['West'],
    exclude,
  });
}

describe('DashboardView hover actions, viz tooltips, and mark menus', () => {
  beforeEach(() => {
    setDesktopWindowSize();
    canvasState.extraFilters = {};
    canvasState.highlights = {};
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
    useStore.setState({ setActiveTab: originalSetActiveTab });
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('highlights hover-action targets and clears the highlight on mouse leave', () => {
    useStore.setState({
      workbook: makeWorkbook(
        sheetDashboard([
          {
            type: 'highlight',
            source: ['A'],
            targets: ['B'],
            on: 'hover',
          },
        ]),
      ),
    });

    render(<DashboardView name="Dash" />);

    expect(canvasState.highlights.B).toBeNull();

    fireEvent.mouseEnter(screen.getByTestId('hover-A'));

    expect(canvasState.highlights.B).toEqual({ values: ['West'] });
    expect(canvasState.highlights.A).toBeNull();

    fireEvent.mouseLeave(screen.getByTestId('hover-A'));

    expect(canvasState.highlights.B).toBeNull();
  });

  it('filters hover-action targets only while the source is hovered', () => {
    useStore.setState({
      workbook: makeWorkbook(
        sheetDashboard([
          {
            type: 'filter',
            source: ['A'],
            targets: ['B'],
            on: 'hover',
            fields: ['Region'],
            clear: 'show_all',
          },
        ]),
      ),
    });

    render(<DashboardView name="Dash" />);

    fireEvent.mouseEnter(screen.getByTestId('hover-A'));

    const filters = canvasState.extraFilters.B ?? [];
    expect(filters).toHaveLength(1);
    expect(filters[0]).toMatchObject({
      field: { field: 'Region' },
      values: ['West'],
    });
    expect(canvasState.extraFilters.A).toEqual([]);

    fireEvent.mouseLeave(screen.getByTestId('hover-A'));

    expect(canvasState.extraFilters.B).toEqual([]);
  });

  it('shows the configured tooltip sheet after 200ms and hides it on mouse leave', () => {
    vi.useFakeTimers();

    const workbook = makeWorkbook();
    const marks = workbook.sheets.A.marks as unknown as {
      tooltipSheet?: string | null;
    };
    marks.tooltipSheet = 'T';
    useStore.setState({ workbook });

    render(<DashboardView name="Dash" />);

    expect(screen.queryByTestId('viz-tooltip')).toBeNull();

    fireEvent.mouseEnter(screen.getByTestId('hover-A'));
    act(() => {
      vi.advanceTimersByTime(200);
    });

    const tooltip = screen.queryByTestId('viz-tooltip');
    expect(tooltip).not.toBeNull();
    expect(within(tooltip as HTMLElement).getByTestId('canvas-T')).not.toBeNull();
    expectWestRegionFilter(canvasState.extraFilters.T?.[0], false);

    fireEvent.mouseLeave(screen.getByTestId('hover-A'));

    expect(screen.queryByTestId('viz-tooltip')).toBeNull();
  });

  it('shows menu actions and applies Keep only and Exclude as categorical view filters', () => {
    useStore.setState({
      workbook: makeWorkbook(
        sheetDashboard([
          {
            type: 'filter',
            name: 'Go',
            source: ['A'],
            targets: ['B'],
            on: 'menu',
            fields: ['Region'],
            clear: 'show_all',
          },
        ]),
      ),
    });

    render(<DashboardView name="Dash" />);

    fireEvent.click(screen.getByTestId('menu-A'));

    const menu = screen.getByRole('menu');
    expect(within(menu).getByText('Keep only')).not.toBeNull();
    expect(within(menu).getByText('Exclude')).not.toBeNull();
    expect(within(menu).getByText('Go')).not.toBeNull();

    fireEvent.click(within(menu).getByText('Keep only'));

    const filtersAfterKeep = canvasState.extraFilters.A ?? [];
    expect(filtersAfterKeep).toHaveLength(1);
    expectWestRegionFilter(filtersAfterKeep[0], false);

    if (screen.queryByRole('menu') === null) {
      fireEvent.click(screen.getByTestId('menu-A'));
    }

    const excludeMenu = screen.getByRole('menu');
    fireEvent.click(within(excludeMenu).getByText('Exclude'));

    const filtersAfterExclude = canvasState.extraFilters.A ?? [];
    expect(filtersAfterExclude).toHaveLength(2);
    expectWestRegionFilter(filtersAfterExclude[0], false);
    expectWestRegionFilter(filtersAfterExclude[1], true);
    expect(canvasState.extraFilters.B).toEqual([]);
  });
});
