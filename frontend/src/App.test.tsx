// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';
import {
  getFields,
  getWorkbook,
  listDatasources,
  listWorkbooks,
  saveWorkbook,
} from './api';
import { useStore } from './store';
import { emptySheet, emptyWorkbook } from './types';
import type { Field } from './types';

vi.mock('./api', () => ({
  getFields: vi.fn(),
  getWorkbook: vi.fn(),
  listDatasources: vi.fn(),
  listWorkbooks: vi.fn(),
  saveWorkbook: vi.fn(),
}));

vi.mock('./Workspace', () => ({
  Workspace: () => <div data-testid="workspace" />,
}));
vi.mock('./components/Toolbar', () => ({
  Toolbar: ({ onOpen }: { onOpen: () => void }) => (
    <div data-testid="toolbar">
      <button type="button" data-testid="open-button" onClick={onOpen}>
        Open
      </button>
    </div>
  ),
}));
vi.mock('./components/SheetTabs', () => ({
  SheetTabs: () => <div data-testid="sheet-tabs" />,
}));
vi.mock('./dashboard/DashboardEditor', () => ({
  DashboardEditor: ({ name }: { name: string }) => (
    <div data-testid="dashboard-editor">{name}</div>
  ),
}));
vi.mock('./calc/CalcEditor', () => ({
  CalcEditor: ({ open }: { open: boolean }) =>
    open ? <div data-testid="calc-editor" /> : null,
}));
vi.mock('./calc/ParameterDialog', () => ({
  ParameterDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="parameter-dialog" /> : null,
}));
vi.mock('./filters/FilterDialog', () => ({
  FilterDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="filter-dialog" /> : null,
}));
vi.mock('./components/ShowMePanel', () => ({
  ShowMePanel: ({ open }: { open: boolean }) =>
    open ? <div data-testid="show-me-panel" /> : null,
}));

const listDatasourcesMock = vi.mocked(listDatasources);
const getFieldsMock = vi.mocked(getFields);
const listWorkbooksMock = vi.mocked(listWorkbooks);
const getWorkbookMock = vi.mocked(getWorkbook);
const saveWorkbookMock = vi.mocked(saveWorkbook);

beforeEach(() => {
  vi.clearAllMocks();
  listDatasourcesMock.mockResolvedValue([]);
  getFieldsMock.mockResolvedValue([]);
  listWorkbooksMock.mockResolvedValue([]);
  saveWorkbookMock.mockResolvedValue(emptyWorkbook('Book'));

  const workbook = emptyWorkbook('Book');
  workbook.sheets = { 'Sheet 1': emptySheet('') };
  workbook.order = ['Sheet 1'];
  useStore.setState({
    workbook,
    activeTab: 'Sheet 1',
    fields: {},
    selectedFields: [],
    saved: false,
  });
});

afterEach(() => cleanup());

it('renders the sheet workspace and switches to a dashboard for the active tab', async () => {
  render(<App />);
  expect(screen.getByTestId('toolbar')).toBeTruthy();
  expect(screen.getByTestId('workspace')).toBeTruthy();
  expect(screen.getByTestId('sheet-tabs')).toBeTruthy();

  act(() => {
    const workbook = useStore.getState().workbook;
    useStore.setState({
      workbook: {
        ...workbook,
        dashboards: {
          Dashboard: {
            size: { mode: 'fixed', w: 800, h: 600 },
            zones: [],
            actions: [],
          },
        },
        order: [...workbook.order, 'Dashboard'],
      },
      activeTab: 'Dashboard',
    });
  });

  expect((await screen.findByTestId('dashboard-editor')).textContent).toBe('Dashboard');
  expect(screen.queryByTestId('workspace')).toBeNull();
});

it('loads the first datasource and fills an empty sheet datasource', async () => {
  const fields: Field[] = [
    { name: 'Sales', type: 'real', role: 'measure' },
  ];
  listDatasourcesMock.mockResolvedValue([{ id: 'ds1', name: 'Sales data' }]);
  getFieldsMock.mockResolvedValue(fields);

  render(<App />);

  await waitFor(() => {
    expect(getFieldsMock).toHaveBeenCalledWith('ds1');
    expect(useStore.getState().fields.ds1).toEqual(fields);
    expect(
      useStore.getState().workbook.sheets['Sheet 1'].datasource,
    ).toBe('ds1');
  });
});

it('lists and opens a saved workbook', async () => {
  const loaded = emptyWorkbook('Loaded workbook');
  listWorkbooksMock.mockResolvedValue(['Loaded workbook']);
  getWorkbookMock.mockResolvedValue(loaded);

  render(<App />);
  fireEvent.click(screen.getByTestId('open-button'));

  expect(await screen.findByTestId('open-dialog')).toBeTruthy();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Loaded workbook' }),
  );

  await waitFor(() => {
    expect(getWorkbookMock).toHaveBeenCalledWith('Loaded workbook');
    expect(useStore.getState().workbook.name).toBe('Loaded workbook');
    expect(screen.queryByTestId('open-dialog')).toBeNull();
  });
});

it('saves with Ctrl+S and marks the workbook saved', async () => {
  const workbook = useStore.getState().workbook;
  render(<App />);

  fireEvent.keyDown(window, { key: 's', ctrlKey: true });

  await waitFor(() => {
    expect(saveWorkbookMock).toHaveBeenCalledWith(workbook.name, workbook);
    expect(useStore.getState().saved).toBe(true);
  });
});
