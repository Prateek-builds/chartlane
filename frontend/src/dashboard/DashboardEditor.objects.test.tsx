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

const objectCases = [
  { type: 'image', promptValue: 'https://example.com/x.png' },
  { type: 'web', promptValue: 'https://example.com' },
  { type: 'button', promptValue: 'Sheet 2' },
  { type: 'download', promptValue: null },
  { type: 'extension', promptValue: null },
] as const;

describe('DashboardEditor dashboard objects', () => {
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

  for (const { type, promptValue } of objectCases) {
    it(`drops a ${type} object on the root zone and lists it in Layout`, () => {
      const promptSpy = vi.spyOn(window, 'prompt');

      render(<DashboardEditor name="Dash" />);

      expect(screen.getByTestId(`dash-object-${type}`)).toBeTruthy();
      fireEvent.click(screen.getByTestId('dash-tab-layout'));
      const layoutTree = screen.getByRole('tree', { name: 'Layout' });
      const beforeItems = screen.getAllByRole('treeitem');
      const beforeZoneIds = new Set(
        useStore
          .getState()
          .workbook.dashboards.Dash.zones.map((zone) => zone.id),
      );

      fireEvent.drop(screen.getByTestId('dash-zone-root'), {
        dataTransfer: transfer({
          'application/x-chartlane-object': type,
        }),
      });

      // Image, Web Page, Navigation and Download ask for their settings in a dialog (never window.prompt).
      if (promptValue !== null || type === 'download') {
        expect(screen.getByRole('dialog')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'OK' }));
        expect(screen.queryByRole('dialog')).toBeNull();
      }
      expect(promptSpy).not.toHaveBeenCalled();
      const afterItems = screen.getAllByRole('treeitem');
      expect(afterItems.length).toBeGreaterThan(beforeItems.length);

      const added = useStore
        .getState()
        .workbook.dashboards.Dash.zones.find(
          (zone) =>
            !beforeZoneIds.has(zone.id) && zone.id.startsWith(type),
        );
      expect(added).toBeDefined();
      if (!added) {
        throw new Error(`Dropped ${type} object zone was not added`);
      }

      const treeItem = afterItems.find(
        (item) => item.getAttribute('data-zone-id') === added.id,
      );
      expect(treeItem).toBeDefined();
      if (!treeItem) {
        throw new Error(`Layout treeitem for ${added.id} was not rendered`);
      }
      expect(layoutTree.contains(treeItem)).toBe(true);
      fireEvent.click(screen.getByTestId('dash-tab-dashboard'));
      expect(screen.getByTestId(`dash-object-${type}`)).toBeTruthy();
    });
  }

  it('Cancel on a fresh drop removes the zone; double-click reopens the dialog', () => {
    render(<DashboardEditor name="Dash" />);
    const count = () => useStore.getState().workbook.dashboards.Dash.zones.length;
    const before = count();
    fireEvent.drop(screen.getByTestId('dash-zone-root'), {
      dataTransfer: transfer({ 'application/x-chartlane-object': 'web' }),
    });
    expect(count()).toBe(before + 1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(count()).toBe(before);

    fireEvent.drop(screen.getByTestId('dash-zone-root'), {
      dataTransfer: transfer({ 'application/x-chartlane-object': 'web' }),
    });
    fireEvent.change(screen.getByLabelText('Web page URL'), { target: { value: 'https://example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    const web = useStore.getState().workbook.dashboards.Dash.zones.find((zone) => (zone.type as string) === 'web');
    expect((web as unknown as { url?: string })?.url).toBe('https://example.com');
    fireEvent.doubleClick(screen.getByTestId(`dash-zone-${web?.id}`).querySelector('.dash-zone__content > div') as HTMLElement);
    expect(screen.getByRole('dialog', { name: 'Edit Web Page' })).toBeTruthy();
  });
});
