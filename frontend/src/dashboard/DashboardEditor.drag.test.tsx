// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardEditor } from './DashboardEditor';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { DashboardSpec, Zone } from '../types';

vi.mock('../dnd', () => ({ startDrag: vi.fn(), endDrag: vi.fn() }));
import { endDrag } from '../dnd';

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


const SHEET = 'application/x-chartlane-sheet';

describe('DashboardEditor drag state is cleared on every end path', () => {
  beforeEach(() => {
    useStore.setState({ workbook: makeWorkbook(), activeTab: 'Sheet 1', parameterValues: {}, past: [], future: [], saved: true });
    vi.mocked(endDrag).mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const hover = () => {
    fireEvent.dragOver(screen.getByTestId('dash-zone-one'), { dataTransfer: transfer({ [SHEET]: 'Sheet 2' }), clientX: 5, clientY: 5 });
    expect(screen.queryByTestId('dash-drop-indicator')).not.toBeNull();
  };
  const sheetsInDash = () => useStore.getState().workbook.dashboards.Dash.zones.filter((zone) => zone.type === 'sheet').length;

  it('dragend on the sidebar tile (released outside) clears the indicator and the drag payload', () => {
    render(<DashboardEditor name="Dash" />);
    hover();
    fireEvent.dragEnd(screen.getByTestId('dash-sheet-Sheet 2'));
    expect(screen.queryByTestId('dash-drop-indicator')).toBeNull();
    expect(endDrag).toHaveBeenCalled();
  });

  it('a dragend anywhere in the window clears it', () => {
    render(<DashboardEditor name="Dash" />);
    hover();
    fireEvent(window, new Event('dragend'));
    expect(screen.queryByTestId('dash-drop-indicator')).toBeNull();
    expect(endDrag).toHaveBeenCalled();
  });

  it('Escape in the middle of a drag clears it', () => {
    render(<DashboardEditor name="Dash" />);
    hover();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('dash-drop-indicator')).toBeNull();
    expect(endDrag).toHaveBeenCalled();
  });

  it('a drop outside every zone clears it', () => {
    render(<DashboardEditor name="Dash" />);
    hover();
    fireEvent(document.body, new Event('drop', { bubbles: true }));
    expect(screen.queryByTestId('dash-drop-indicator')).toBeNull();
  });

  it('a drop with an unknown payload on a zone clears it and adds nothing', () => {
    render(<DashboardEditor name="Dash" />);
    hover();
    const before = sheetsInDash();
    fireEvent.drop(screen.getByTestId('dash-zone-one'), { dataTransfer: transfer({ 'text/plain': 'junk' }), clientX: 5, clientY: 5 });
    expect(screen.queryByTestId('dash-drop-indicator')).toBeNull();
    expect(sheetsInDash()).toBe(before);
    expect(endDrag).toHaveBeenCalled();
  });

  it('after failed drops a valid drop still works and uses its own position, not the stale hover edge', () => {
    render(<DashboardEditor name="Dash" />);
    const zone = screen.getByTestId('dash-zone-one');
    zone.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    // hover near the right edge, then abandon the drag
    fireEvent.dragOver(zone, { dataTransfer: transfer({ [SHEET]: 'Sheet 2' }), clientX: 390, clientY: 100 });
    fireEvent(window, new Event('dragend'));
    fireEvent.keyDown(window, { key: 'Escape' });
    // new drag: drop at the left edge without a fresh dragover -> left, not the stale right
    fireEvent.drop(zone, { dataTransfer: transfer({ [SHEET]: 'Sheet 2' }), clientX: 10, clientY: 100 });
    const zones = useStore.getState().workbook.dashboards.Dash.zones;
    const added = zones.find((item) => item.sheet === 'Sheet 2');
    expect(added).toBeDefined();
    const row = zones.find((item) => (item.children ?? []).includes(added?.id ?? ''));
    expect(row?.direction).toBe('horizontal');
    expect(row?.children?.[0]).toBe(added?.id);
  });
});
