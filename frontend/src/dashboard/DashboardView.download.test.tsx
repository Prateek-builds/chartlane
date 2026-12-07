// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardView } from './DashboardView';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { DashboardSpec, Filter } from '../types';
import type { DashboardSpec2, Zone2 } from './spec2';

const exportSpy = vi.hoisted(() => ({ assign: vi.fn(), serverId: { value: 7 as number | null }, sheetData: vi.fn() }));

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  serverWorkbookId: () => exportSpy.serverId.value,
}));

vi.mock('./downloadSheet', () => ({
  downloadSheetData: exportSpy.sheetData,
  downloadSheetCsv: vi.fn(),
}));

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


function downloadDashboard(format: 'pdf' | 'image' | 'data' | 'crosstab'): DashboardSpec2 {
  const d = selectDashboard();
  d.zones.push({ id: 'dl', type: 'download', format, label: 'Download', x: 0, y: 0, w: 0, h: 0, floating: false } as Zone2);
  (d.zones[0].children as string[]).push('dl');
  return d;
}

describe('DashboardView download button', () => {
  const realLocation = window.location;
  beforeEach(() => {
    exportSpy.assign.mockClear();
    exportSpy.sheetData.mockClear();
    exportSpy.serverId.value = 7;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...realLocation, assign: exportSpy.assign } });
    useStore.setState({ workbook: makeWorkbook(downloadDashboard('pdf')), activeTab: 'Dash', parameterValues: {}, past: [], future: [], saved: true });
  });
  afterEach(() => {
    cleanup();
    Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
  });

  it('PDF in a server view downloads the server export with the current selection as filters', () => {
    render(<DashboardView name="Dash" />);
    fireEvent.click(screen.getByTestId('mark-Sales by Region'));
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(exportSpy.assign).toHaveBeenCalledTimes(1);
    const url = String(exportSpy.assign.mock.calls[0][0]);
    expect(url).toContain('/api/server/workbooks/7/views/Dash/export');
    expect(url).toContain('format=pdf');
    expect(decodeURIComponent(url)).toContain('"field":"Region"');
    expect(decodeURIComponent(url)).toContain('"values":["Central"]');
  });

  it('Data with several sheets asks which sheet, then exports it with the active filters', () => {
    useStore.setState({ workbook: makeWorkbook(downloadDashboard('data')) });
    render(<DashboardView name="Dash" />);
    fireEvent.click(screen.getByTestId('mark-Sales by Region'));
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'B' }));
    expect(exportSpy.sheetData).toHaveBeenCalledTimes(1);
    const [sheet, format, filters] = exportSpy.sheetData.mock.calls[0];
    expect(sheet).toBe('B');
    expect(format).toBe('data');
    expect(JSON.stringify(filters)).toContain('Central');
  });

  it('Crosstab with a target sheet exports straight away', () => {
    const d = downloadDashboard('crosstab');
    (d.zones.find((zone) => zone.id === 'dl') as Zone2).target = { sheet: 'C' };
    useStore.setState({ workbook: makeWorkbook(d) });
    render(<DashboardView name="Dash" />);
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(exportSpy.sheetData).toHaveBeenCalledWith('C', 'crosstab', []);
  });
});
