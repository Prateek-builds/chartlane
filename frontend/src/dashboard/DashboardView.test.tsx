// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardView } from './DashboardView';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import type { DashboardSpec } from '../types';
import type { DashboardSpec2, Zone2 } from './spec2';

vi.mock('../components/Canvas', () => ({
  Canvas: ({ sheetName }: { sheetName?: string }) => (
    <div data-testid={`canvas-${sheetName}`} />
  ),
}));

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

function buttonZone(id: string, label: string): Zone2 {
  return {
    id,
    type: 'button',
    label,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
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

function expectZoneRect(
  id: string,
  expected: { left: number; top: number; width: number; height: number },
) {
  const zone = screen.getByTestId(`zone-${id}`);
  expect(zone.style.left).toBe(`${expected.left}px`);
  expect(zone.style.top).toBe(`${expected.top}px`);
  expect(zone.style.width).toBe(`${expected.width}px`);
  expect(zone.style.height).toBe(`${expected.height}px`);
}

describe('DashboardView', () => {
  beforeEach(() => {
    setDesktopWindowSize();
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
    useStore.setState({ setActiveTab: originalSetActiveTab });
    vi.clearAllMocks();
  });

  it('renders both sheets with their computed fixed-layout rectangles', () => {
    render(<DashboardView name="Dash" />);

    expect(screen.getByTestId('canvas-Sheet 1')).toBeTruthy();
    expect(screen.getByTestId('canvas-Sheet 2')).toBeTruthy();
    expect(screen.getByTestId('dash-size').textContent).toBe('800x600');

    expectZoneRect('one', { left: 0, top: 0, width: 800, height: 300 });
    expectZoneRect('two', { left: 0, top: 300, width: 800, height: 300 });
  });

  it('uses a saved phone device layout and the phone viewport size', () => {
    const dashboard = twoSheetDashboard();
    dashboard.deviceLayouts = [
      {
        device: 'phone',
        root: 'root',
        size: { mode: 'automatic' },
        zones: [verticalRoot(['one']), sheetZone('one', 'Sheet 1')],
      },
    ];
    useStore.setState({ workbook: makeWorkbook(dashboard) });

    render(<DashboardView name="Dash" />);
    expect(screen.getAllByTestId(/^canvas-/)).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Preview phone' }));

    expect(screen.getAllByTestId(/^canvas-/)).toHaveLength(1);
    expect(screen.getByTestId('canvas-Sheet 1')).toBeTruthy();
    expect(screen.queryByTestId('canvas-Sheet 2')).toBeNull();
    expect(screen.getByTestId('dash-size').textContent).toBe('390x844');
    expect(screen.getByTestId('dash-stage').getAttribute('data-device')).toBe(
      'phone',
    );
  });

  it('labels the phone preview as automatic when no phone layout is saved', () => {
    render(<DashboardView name="Dash" />);

    expect(screen.queryByText('Automatic phone layout')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Preview phone' }));

    expect(screen.getByText('Automatic phone layout')).toBeTruthy();
  });

  it('hides a sheet zone when its show/hide button is clicked', () => {
    const dashboard = fixedDashboard([
      verticalRoot(['one', 'toggle']),
      sheetZone('one', 'Sheet 1'),
      {
        ...buttonZone('toggle', 'Toggle Sheet 1'),
        toggles: 'one',
      },
    ]);
    useStore.setState({ workbook: makeWorkbook(dashboard) });

    render(<DashboardView name="Dash" />);
    expect(screen.getByTestId('zone-one')).toBeTruthy();

    const toggle = within(screen.getByTestId('zone-toggle')).getByRole(
      'button',
    );
    fireEvent.click(toggle);

    expect(screen.queryByTestId('zone-one')).toBeNull();
    expect(screen.queryByTestId('canvas-Sheet 1')).toBeNull();
  });

  it('activates the target sheet when a navigation button is clicked', () => {
    const dashboard = fixedDashboard([
      verticalRoot(['nav']),
      {
        ...buttonZone('nav', 'Go to Sheet 2'),
        target: { sheet: 'Sheet 2' },
      },
    ]);
    const setActiveTab = vi.fn();
    useStore.setState({
      workbook: makeWorkbook(dashboard),
      setActiveTab,
    });

    render(<DashboardView name="Dash" />);
    const navigation = within(screen.getByTestId('zone-nav')).getByRole(
      'button',
    );
    fireEvent.click(navigation);

    expect(setActiveTab).toHaveBeenCalledTimes(1);
    expect(setActiveTab).toHaveBeenCalledWith('Sheet 2');
  });

  it('shows a message when the requested dashboard does not exist', () => {
    render(<DashboardView name="Missing" />);

    expect(screen.getByText('Dashboard not found')).toBeTruthy();
    expect(screen.queryByTestId('dash-toolbar')).toBeNull();
  });
});
