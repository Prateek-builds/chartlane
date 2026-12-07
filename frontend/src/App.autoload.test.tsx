// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, render, waitFor } from '@testing-library/react';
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
  saveWorkbook: vi.fn(),
  serverWorkbookId: vi.fn(),
}));

vi.mock('./Workspace', () => ({
  Workspace: () => <div data-testid="workspace" />,
}));
vi.mock('./components/Toolbar', () => ({
  Toolbar: () => <div data-testid="toolbar" />,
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
const serverWorkbookIdMock = vi.mocked(serverWorkbookId);

beforeEach(() => {
  vi.clearAllMocks();
  listDatasourcesMock.mockResolvedValue([]);
  getFieldsMock.mockResolvedValue([]);
  listWorkbooksMock.mockResolvedValue([]);
  saveWorkbookMock.mockResolvedValue(emptyWorkbook('Book'));
  serverWorkbookIdMock.mockReturnValue(7);

  const loaded = emptyWorkbook('Server workbook');
  loaded.sheets = {
    'Sheet A': emptySheet(''),
    'Sheet B': emptySheet(''),
  };
  loaded.order = ['Sheet A', 'Sheet B'];
  getWorkbookMock.mockResolvedValue(loaded);

  const workbook = emptyWorkbook('Book');
  workbook.sheets = { 'Sheet A': emptySheet('') };
  workbook.order = ['Sheet A'];
  useStore.setState({
    workbook,
    activeTab: 'Sheet A',
    fields: {},
    selectedFields: [],
    saved: false,
  });
});

afterEach(() => {
  cleanup();
  window.history.replaceState({}, '', '/');
});

it('autoloads the server workbook and activates the requested view', async () => {
  window.history.replaceState({}, '', '/?server=7&view=Sheet%20B');

  render(<App />);

  await waitFor(() => {
    expect(getWorkbookMock).toHaveBeenCalledWith('');
    expect(useStore.getState().workbook.name).toBe('Server workbook');
    expect(useStore.getState().activeTab).toBe('Sheet B');
  });
  expect(serverWorkbookIdMock).toHaveBeenCalled();
});
