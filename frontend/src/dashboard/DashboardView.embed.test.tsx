// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardView } from './DashboardView';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { DashboardSpec } from '../types';
import type { DashboardSpec2, Zone2 } from './spec2';

vi.mock('../components/Canvas', () => ({
  Canvas: ({
    sheetName,
    onSelect,
  }: {
    sheetName?: string;
    onSelect?: (selection: { field: string; values: string[] }) => void;
  }) => (
    <button
      type="button"
      data-testid={`mark-${sheetName}`}
      onClick={() => onSelect?.({ field: 'Region', values: ['Central'] })}
    >
      {sheetName}
    </button>
  ),
}));

const originalSetActiveTab = useStore.getState().setActiveTab;
const originalInnerWidth = window.innerWidth;
const originalInnerHeight = window.innerHeight;

interface MarkSelectionDetail {
  sheet: string;
  field: string;
  values: string[];
}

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

function verticalRoot(children: string[]): Zone2 {
  return {
    id: 'root',
    type: 'container',
    direction: 'vertical',
    children,
    distribute: true,
    x: 0,
    y: 0,
    w: 800,
    h: 600,
    floating: false,
  };
}

function fixedDashboard(zones: Zone2[]): DashboardSpec2 {
  return {
    root: 'root',
    size: { mode: 'fixed', w: 800, h: 600 },
    zones,
    actions: [],
  };
}

function twoSheetDashboard(): DashboardSpec2 {
  return fixedDashboard([
    verticalRoot(['one', 'two']),
    sheetZone('one', 'Sheet 1'),
    sheetZone('two', 'Sheet 2'),
  ]);
}

function makeWorkbook(dashboard: DashboardSpec2 = twoSheetDashboard()) {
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
  workbook.dashboards.Dash = dashboard as unknown as DashboardSpec;
  return workbook;
}

function setWindowSize(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: width,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    value: height,
  });
}

describe('DashboardView embedding', () => {
  beforeEach(() => {
    setWindowSize(1300, 900);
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
    setWindowSize(originalInnerWidth, originalInnerHeight);
    useStore.setState({ setActiveTab: originalSetActiveTab });
    vi.clearAllMocks();
  });

  it('uses the forced phone device at a desktop-sized viewer width', () => {
    render(<DashboardView name="Dash" chrome={false} device="phone" />);

    expect(screen.getByTestId('dash-stage').getAttribute('data-device')).toBe(
      'phone',
    );
  });

  it('keeps the desktop device when the device prop is omitted', () => {
    render(<DashboardView name="Dash" chrome={false} />);

    expect(screen.getByTestId('dash-stage').getAttribute('data-device')).toBe(
      'desktop',
    );
  });

  it('dispatches chartlane:markselection when a mark selection is recorded', () => {
    const details: MarkSelectionDetail[] = [];
    const onMarkSelection = (event: Event) => {
      details.push((event as CustomEvent<MarkSelectionDetail>).detail);
    };
    window.addEventListener('chartlane:markselection', onMarkSelection);

    try {
      render(<DashboardView name="Dash" chrome={false} />);
      fireEvent.click(screen.getByTestId('mark-Sheet 1'));
    } finally {
      window.removeEventListener('chartlane:markselection', onMarkSelection);
    }

    expect(details).toEqual([
      {
        sheet: 'Sheet 1',
        field: 'Region',
        values: ['Central'],
      },
    ]);
  });
});
