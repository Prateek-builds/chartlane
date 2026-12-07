// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import { SheetTabs } from './SheetTabs';
import { Toolbar } from './Toolbar';

const actionNames = [
  'undo',
  'replaceSheet',
  'redo',
  'newSheet',
  'newDashboard',
  'swapRowsColumns',
  'setSort',
  'setDualAxis',
  'setActiveTab',
  'renameTab',
  'deleteTab',
];

let actions: Record<string, ReturnType<typeof vi.fn>>;

function makeWorkbook() {
  const workbook = emptyWorkbook('Untitled');
  const sheet = emptySheet('ds_retail');
  sheet.rows = [
    {
      field: 'Category',
      agg: 'NONE',
      discrete: true,
      date: null,
      tableCalc: null,
      alias: null,
    },
  ];
  sheet.columns = [
    {
      field: 'Sales',
      agg: 'SUM',
      discrete: false,
      date: null,
      tableCalc: null,
      alias: null,
    },
  ];
  workbook.sheets['Sheet 1'] = sheet;
  workbook.dashboards['Dashboard 1'] = {
    size: { mode: 'fixed', w: 800, h: 600 },
    zones: [],
    actions: [],
  };
  workbook.order = ['Sheet 1', 'Dashboard 1'];
  return workbook;
}

function callbacks() {
  return {
    onSave: vi.fn(),
    onOpen: vi.fn(),
    onShowMe: vi.fn(),
    onNewCalc: vi.fn(),
    onNewParameter: vi.fn(),
  };
}

beforeEach(() => {
  actions = {};
  for (const name of actionNames) actions[name] = vi.fn();
  useStore.setState({
    workbook: makeWorkbook(),
    activeTab: 'Sheet 1',
    saved: false,
    past: [],
    future: [{}],
    ...actions,
  } as any);
});

afterEach(cleanup);

describe('Toolbar and SheetTabs', () => {
  it('shows history and unsaved state, saves, and edits the workbook name', () => {
    const props = callbacks();
    render(<Toolbar {...props} />);

    expect(screen.getByRole('img', { name: 'ChartLane' })).toBeTruthy();
    expect(
      (screen.getByTestId('tb-undo') as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId('tb-redo') as HTMLButtonElement).disabled,
    ).toBe(false);
    expect(screen.getByTestId('tb-save-dot')).toBeTruthy();

    fireEvent.click(screen.getByTestId('tb-save'));
    expect(props.onSave).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText('Workbook name'), {
      target: { value: 'Sales analysis' },
    });
    expect(useStore.getState().workbook.name).toBe('Sales analysis');
    expect(screen.getByLabelText('Workbook name')).toHaveProperty(
      'value',
      'Sales analysis',
    );
  });

  it('wires workbook creation, open, history, and dialog actions', () => {
    const props = callbacks();
    render(<Toolbar {...props} />);

    fireEvent.click(screen.getByTestId('tb-redo'));
    fireEvent.click(screen.getByTestId('tb-open'));
    fireEvent.click(screen.getByTestId('tb-new-sheet'));
    fireEvent.click(screen.getByTestId('tb-new-dashboard'));
    fireEvent.click(screen.getByTestId('tb-new-calc'));
    fireEvent.click(screen.getByTestId('tb-new-parameter'));
    fireEvent.click(screen.getByTestId('tb-showme'));

    expect(actions.redo).toHaveBeenCalledTimes(1);
    expect(actions.newSheet).toHaveBeenCalledTimes(1);
    expect(actions.newDashboard).toHaveBeenCalledTimes(1);
    expect(props.onOpen).toHaveBeenCalledTimes(1);
    expect(props.onNewCalc).toHaveBeenCalledTimes(1);
    expect(props.onNewParameter).toHaveBeenCalledTimes(1);
    expect(props.onShowMe).toHaveBeenCalledTimes(1);
  });

  it('sorts the first row dimension and toggles sheet view options', () => {
    render(<Toolbar {...callbacks()} />);

    fireEvent.click(screen.getByTestId('tb-sort-asc'));
    expect(actions.replaceSheet).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sort: [expect.objectContaining({ field: 'Category', direction: 'asc' })],
      }),
    );
    fireEvent.click(screen.getByTestId('tb-sort-desc'));
    expect(actions.replaceSheet).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sort: [expect.objectContaining({ field: 'Category', direction: 'desc' })],
      }),
    );

    fireEvent.click(screen.getByTestId('tb-swap'));
    expect(actions.swapRowsColumns).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('tb-totals'));
    expect(useStore.getState().workbook.sheets['Sheet 1'].totals).toEqual({
      grandRow: true,
      grandColumn: true,
      subtotals: false,
    });

    fireEvent.click(screen.getByTestId('tb-dual'));
    expect(actions.setDualAxis).toHaveBeenCalledWith(true);
  });

  it('lists sheet and dashboard tabs, activates them, and creates tabs', () => {
    render(<SheetTabs />);

    expect(
      screen.getByTestId('tab-Sheet 1').getAttribute('aria-selected'),
    ).toBe('true');
    expect(
      screen.getByTestId('tab-Dashboard 1').getAttribute('aria-selected'),
    ).toBe('false');

    fireEvent.click(screen.getByTestId('tab-Dashboard 1'));
    expect(actions.setActiveTab).toHaveBeenCalledWith('Dashboard 1');
    fireEvent.click(screen.getByTestId('tab-new-sheet'));
    fireEvent.click(screen.getByTestId('tab-new-dashboard'));
    expect(actions.newSheet).toHaveBeenCalledTimes(1);
    expect(actions.newDashboard).toHaveBeenCalledTimes(1);
  });

  it('a dashboard tab menu has Hide Sheet and Export as Image', () => {
    render(<SheetTabs />);
    fireEvent.contextMenu(screen.getByTestId('tab-Dashboard 1'));
    expect(screen.getByTestId('tab-menu-export-image')).toBeTruthy();
    fireEvent.click(screen.getByTestId('tab-menu-hide'));
    expect(
      (useStore.getState().workbook.dashboards['Dashboard 1'] as { hidden?: boolean }).hidden,
    ).toBe(true);
    expect(screen.queryByTestId('tab-Dashboard 1')).toBeNull();
  });

  it('a second duplicate of a dashboard is named (3)', () => {
    render(<SheetTabs />);
    fireEvent.contextMenu(screen.getByTestId('tab-Dashboard 1'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    fireEvent.contextMenu(screen.getByTestId('tab-Dashboard 1'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    expect(screen.getByTestId('tab-Dashboard 1 (3)')).toBeTruthy();
  });

  it('renames inline and supports duplicate, rename, and delete menus', () => {
    render(<SheetTabs />);

    fireEvent.doubleClick(screen.getByTestId('tab-Sheet 1'));
    const input = screen.getByLabelText('Rename Sheet 1');
    fireEvent.change(input, { target: { value: 'Sales' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(actions.renameTab).toHaveBeenCalledWith('Sheet 1', 'Sales');

    fireEvent.contextMenu(screen.getByTestId('tab-Dashboard 1'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    expect(screen.getByTestId('tab-Dashboard 1 (2)')).toBeTruthy();
    expect(
      useStore.getState().workbook.dashboards['Dashboard 1 (2)'],
    ).toBeTruthy();

    fireEvent.contextMenu(screen.getByTestId('tab-Dashboard 1'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(actions.deleteTab).toHaveBeenCalledWith('Dashboard 1');

    fireEvent.contextMenu(screen.getByTestId('tab-Sheet 1'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    expect(screen.getByLabelText('Rename Sheet 1')).toBeTruthy();
  });
});
