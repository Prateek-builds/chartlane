// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from './App';
import {
  getFields,
  getWorkbook,
  listDatasources,
  listWorkbooks,
  saveWorkbook,
  serverWorkbookId,
} from './api';
import { useStore } from './store';
import { emptySheet, emptyWorkbook } from './types';

vi.mock('./api', () => ({
  getFields: vi.fn(),
  getWorkbook: vi.fn(),
  listDatasources: vi.fn(),
  listWorkbooks: vi.fn(),
  runQuery: vi.fn(),
  saveWorkbook: vi.fn(),
  serverWorkbookId: vi.fn(),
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
vi.mock('./datasource/CredentialsHost', () => ({
  CredentialsHost: () => null,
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
const serverWorkbookIdMock = vi.mocked(serverWorkbookId);

function makeServerWorkbook(datasource: string) {
  const workbook = emptyWorkbook('Server workbook');
  workbook.datasources = [
    {
      id: 'ds_sales_extract',
      name: 'Sales Extract',
      published: { id: '1' },
    },
  ];
  workbook.sheets = { 'Sheet 1': emptySheet(datasource) };
  workbook.order = ['Sheet 1'];
  return workbook;
}

beforeEach(() => {
  vi.clearAllMocks();
  listDatasourcesMock.mockResolvedValue([
    { id: 'ds_sample_sales', name: 'Sample Sales' },
  ]);
  getFieldsMock.mockResolvedValue([]);
  listWorkbooksMock.mockResolvedValue([]);
  getWorkbookMock.mockResolvedValue(emptyWorkbook('Book'));
  saveWorkbookMock.mockResolvedValue(emptyWorkbook('Book'));
  serverWorkbookIdMock.mockReturnValue(null);

  const workbook = emptyWorkbook('Book');
  workbook.datasources = [];
  workbook.sheets = { 'Sheet 1': emptySheet('ds_missing') };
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

it('keeps a server workbook datasource instead of substituting Sample Sales', async () => {
  serverWorkbookIdMock.mockReturnValue(1);
  const loaded = makeServerWorkbook('ds_sales_extract');
  getWorkbookMock.mockResolvedValue(loaded);

  render(<App />);

  await waitFor(() => {
    expect(getWorkbookMock).toHaveBeenCalledWith('');
    expect(useStore.getState().workbook.name).toBe('Server workbook');
  });

  const state = useStore.getState();
  expect(state.workbook.sheets[state.activeTab].datasource).toBe(
    'ds_sales_extract',
  );
  expect(state.workbook.sheets[state.activeTab].datasource).not.toBe(
    'ds_sample_sales',
  );
  expect(state.workbook.datasources).toEqual(loaded.datasources);
  expect(getFieldsMock).not.toHaveBeenCalled();
  expect(screen.queryByText(/Data source not found:/)).toBeNull();
});

it('reports an unknown server workbook datasource without replacing it', async () => {
  serverWorkbookIdMock.mockReturnValue(1);
  const loaded = makeServerWorkbook('ds_missing');
  getWorkbookMock.mockResolvedValue(loaded);

  render(<App />);

  expect(
    await screen.findByText('Data source not found: ds_missing'),
  ).toBeTruthy();

  const state = useStore.getState();
  expect(state.workbook.sheets[state.activeTab].datasource).toBe('ds_missing');
  expect(state.workbook.datasources).toEqual(loaded.datasources);
  expect(getFieldsMock).not.toHaveBeenCalled();
});

it('still falls back to the first legacy datasource for a non-server open', async () => {
  render(<App />);

  await waitFor(() => {
    expect(getFieldsMock).toHaveBeenCalledWith('ds_sample_sales');
    expect(useStore.getState().workbook.sheets['Sheet 1'].datasource).toBe(
      'ds_sample_sales',
    );
  });

  expect(useStore.getState().workbook.datasources).toEqual([
    { id: 'ds_sample_sales', name: 'Sample Sales' },
  ]);
  expect(getWorkbookMock).not.toHaveBeenCalled();
  expect(screen.queryByText('Data source not found: ds_missing')).toBeNull();
});
