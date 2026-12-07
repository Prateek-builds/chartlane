// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen } from '@testing-library/react';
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
const originalInnerWidth = window.innerWidth;
const originalInnerHeight = window.innerHeight;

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

describe('DashboardView viewer device selection', () => {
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

  it('uses desktop at a tablet-sized viewer width when no tablet layout is saved', () => {
    setWindowSize(900, 900);

    render(<DashboardView name="Dash" chrome={false} />);

    expect(screen.getByTestId('dash-stage').getAttribute('data-device')).toBe(
      'desktop',
    );
  });

  it('uses tablet at the same viewer width when a tablet layout is saved', () => {
    setWindowSize(900, 900);
    const dashboard = twoSheetDashboard();
    dashboard.deviceLayouts = [
      {
        device: 'tablet',
        root: 'root',
        size: { mode: 'automatic' },
        zones: [verticalRoot(['one']), sheetZone('one', 'Sheet 1')],
      },
    ];
    useStore.setState({ workbook: makeWorkbook(dashboard) });

    render(<DashboardView name="Dash" chrome={false} />);

    expect(screen.getByTestId('dash-stage').getAttribute('data-device')).toBe(
      'tablet',
    );
  });

  it('keeps width-based tablet selection when chrome is shown', () => {
    setWindowSize(900, 900);

    render(<DashboardView name="Dash" chrome />);

    expect(screen.getByTestId('dash-stage').getAttribute('data-device')).toBe(
      'tablet',
    );
  });

  it('keeps phone selection in a narrow chromeless viewer', () => {
    setWindowSize(500, 900);

    render(<DashboardView name="Dash" chrome={false} />);

    expect(screen.getByTestId('dash-stage').getAttribute('data-device')).toBe(
      'phone',
    );
  });

  it('uses desktop at a wide viewer width', () => {
    setWindowSize(1300, 900);

    render(<DashboardView name="Dash" chrome={false} />);

    expect(screen.getByTestId('dash-stage').getAttribute('data-device')).toBe(
      'desktop',
    );
  });

  it('centres the desktop viewer scaler and gives it the scaled stage width', () => {
    setWindowSize(900, 900);
    const dashboard = twoSheetDashboard();
    dashboard.size = { mode: 'fixed', w: 1200, h: 600 };
    useStore.setState({ workbook: makeWorkbook(dashboard) });

    const { container } = render(
      <DashboardView name="Dash" chrome={false} />,
    );
    const stage = screen.getByTestId('dash-stage');
    const scaler = container.querySelector<HTMLElement>('.dash-scaler');
    if (!scaler) throw new Error('Expected the dashboard scaler to be rendered');

    expect(stage.getAttribute('data-device')).toBe('desktop');
    // DOM style serialization normalises the zero in "0 auto" to "0px".
    expect(scaler.style.margin).toMatch(/^0(?:px)? auto$/);
    expect(scaler.style.width.endsWith('px')).toBe(true);

    const scaleMatch = /^scale\(([^)]+)\)$/.exec(stage.style.transform);
    if (!scaleMatch) {
      throw new Error(`Expected a scale transform, got ${stage.style.transform}`);
    }
    const stageWidth = Number.parseFloat(stage.style.width);
    const scale = Number(scaleMatch[1]);

    expect(Number.isFinite(stageWidth)).toBe(true);
    expect(Number.isFinite(scale)).toBe(true);
    expect(Number.parseFloat(scaler.style.width)).toBeCloseTo(
      stageWidth * scale,
      6,
    );
  });
});
