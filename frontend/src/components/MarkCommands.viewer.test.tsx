// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../store';
import { emptySheet, emptyWorkbook } from '../types';
import { MarkCommands } from './MarkCommands';

const selection = { field: 'Region', values: ['East'], x: 10, y: 10 };

function load(activeTab: string) {
  const workbook = emptyWorkbook('t');
  workbook.sheets = { 'Sheet A': emptySheet('ds1'), 'Sheet B': emptySheet('ds1') };
  workbook.dashboards = { Dash: { size: { mode: 'automatic' }, zones: [], actions: [] } } as never;
  useStore.getState().setWorkbook(workbook);
  useStore.setState({ activeTab });
}

describe('MarkCommands in the server viewer', () => {
  beforeEach(() => load('Dash'));
  afterEach(cleanup);

  it('Keep Only and Exclude filter the sheet that was clicked, not the dashboard tab', () => {
    const done = vi.fn();
    render(<MarkCommands selection={selection} sheetName="Sheet B" viewer onDone={done} />);
    fireEvent.click(screen.getByText('Keep Only'));
    let sheets = useStore.getState().workbook.sheets;
    expect(sheets['Sheet B'].filters).toHaveLength(1);
    expect(sheets['Sheet B'].filters[0]).toMatchObject({ kind: 'categorical', values: ['East'], exclude: false });
    expect(sheets['Sheet A'].filters).toHaveLength(0);

    fireEvent.click(screen.getByText('Exclude'));
    sheets = useStore.getState().workbook.sheets;
    expect(sheets['Sheet B'].filters[1]).toMatchObject({ values: ['East'], exclude: true });
    expect(done).toHaveBeenCalledTimes(2);
  });

  it('marks of several dimensions use the exact-combination filter on that sheet', () => {
    const tuples = [{ Region: 'East', Category: 'Furniture' }];
    render(<MarkCommands selection={{ ...selection, tuples }} sheetName="Sheet A" viewer onDone={() => undefined} />);
    fireEvent.click(screen.getByText('Keep Only'));
    expect(useStore.getState().workbook.sheets['Sheet A'].filters[0]).toMatchObject({
      kind: 'tuples',
      tuples: [['East', 'Furniture']],
      exclude: false,
    });
  });

  it('shows Group Members and View Data but not Create Set to a viewer; the editor keeps Create Set', () => {
    const { unmount } = render(<MarkCommands selection={selection} sheetName="Sheet A" viewer onDone={() => undefined} />);
    for (const label of ['Keep Only', 'Exclude', 'Group Members', 'View Data', 'Clear']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.queryByText('Create Set')).toBeNull();
    unmount();
    load('Sheet A');
    render(<MarkCommands selection={selection} onDone={() => undefined} />);
    expect(screen.getByText('Create Set')).toBeTruthy();
  });

  it('View Data asks for the rows of the clicked sheet\'s data source', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ columns: [{ name: 'Region' }], rows: [['East']] }) });
    vi.stubGlobal('fetch', fetchMock);
    const workbook = useStore.getState().workbook;
    workbook.sheets['Sheet B'].datasource = 'ds_other';
    render(<MarkCommands selection={selection} sheetName="Sheet B" viewer onDone={() => undefined} />);
    fireEvent.click(screen.getByText('View Data'));
    expect(await screen.findByTestId('mark-data-table')).toBeTruthy();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).datasource).toBe('ds_other');
    vi.unstubAllGlobals();
  });
});
