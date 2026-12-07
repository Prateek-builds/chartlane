// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  schedules: vi.fn(),
  createTask: vi.fn(),
  refreshDatasource: vi.fn(),
  tasks: vi.fn(),
  deleteTask: vi.fn(),
  patchDatasource: vi.fn(),
  datasourceContent: vi.fn(),
  saveDatasourceContent: vi.fn(),
}));
vi.mock('../serverApi', () => ({ serverApi: api }));
vi.mock('./Toast', () => ({ useToast: () => ({ show: vi.fn() }) }));
vi.mock('./Dialog', () => ({
  Dialog: ({ title, children, footer }: { title: string; children: ReactNode; footer: ReactNode }) => (
    <div role="dialog" aria-label={title}>
      <h2>{title}</h2>
      {children}
      {footer}
    </div>
  ),
}));

import { EditConnectionDialog, ExtractScheduleDialog, ExtractSchedulesDialog, RefreshExtractsDialog, TagsDialog } from './DatasourceDialogs';

beforeEach(() => {
  api.schedules.mockResolvedValue([{ id: 3, name: 'Daily (6 am)', enabled: true }, { id: 4, name: 'Off', enabled: false }]);
  api.createTask.mockResolvedValue({});
  api.refreshDatasource.mockResolvedValue({ id: 77, status: 'queued' });
  api.deleteTask.mockResolvedValue(undefined);
  api.patchDatasource.mockResolvedValue({});
  api.saveDatasourceContent.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('data source dialogs', () => {
  it('Schedule Extract Refresh: two radios, enabled schedules only, incremental needs a key', async () => {
    const onClose = vi.fn();
    render(<ExtractScheduleDialog datasourceId={9} onClose={onClose} />);
    expect(screen.getByRole('dialog', { name: 'Schedule Extract Refresh' })).toBeInTheDocument();
    expect(document.querySelectorAll('input[type=radio]')).toHaveLength(2);
    await waitFor(() => expect(screen.getByTestId('extract-save')).toBeEnabled());
    expect(screen.getByTestId('extract-schedule-select')).toHaveTextContent('Daily (6 am)');
    expect(screen.getByTestId('extract-schedule-select')).not.toHaveTextContent('Off');
    fireEvent.click(screen.getByTestId('extract-mode-incremental'));
    expect(screen.getByTestId('extract-save')).toBeDisabled();                 // the key is missing
    fireEvent.change(screen.getByTestId('extract-key'), { target: { value: 'id' } });
    fireEvent.click(screen.getByTestId('extract-save'));
    await waitFor(() => expect(api.createTask).toHaveBeenCalledWith({ kind: 'extract_refresh', targetType: 'datasource', targetId: 9, scheduleId: 3, params: { mode: 'incremental', key: 'id' } }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('Refresh Extracts runs a full refresh now', async () => {
    const onQueued = vi.fn();
    render(<RefreshExtractsDialog datasourceId={9} onClose={vi.fn()} onQueued={onQueued} />);
    fireEvent.click(screen.getByTestId('refresh-run'));
    await waitFor(() => expect(api.refreshDatasource).toHaveBeenCalledWith(9, { mode: 'full' }));
    expect(onQueued).toHaveBeenCalledWith({ id: 77, status: 'queued' }, 'full');       // the page follows this job (Pending row)
  });

  it('Refresh Extracts shows the server error', async () => {
    api.refreshDatasource.mockRejectedValue(new Error('an incremental refresh needs a key column'));
    render(<RefreshExtractsDialog datasourceId={9} onClose={vi.fn()} onQueued={vi.fn()} />);
    fireEvent.click(screen.getByTestId('refresh-run'));
    expect(await screen.findByTestId('refresh-error')).toHaveTextContent('needs a key column');
  });

  it('Extract Refresh Schedules lists this data source only and deletes after confirming', async () => {
    api.tasks
      .mockResolvedValueOnce([
        { id: 1, kind: 'extract_refresh', targetType: 'datasource', targetId: 9, scheduleName: 'Hourly', params: { mode: 'full' }, nextRunAt: null },
        { id: 2, kind: 'extract_refresh', targetType: 'datasource', targetId: 10, scheduleName: 'Other', params: {}, nextRunAt: null },
      ])
      .mockResolvedValue([]);
    render(<ExtractSchedulesDialog datasourceId={9} onClose={vi.fn()} />);
    const row = await screen.findByTestId('extract-schedule-row-1');
    expect(row).toHaveTextContent('Hourly');
    expect(screen.queryByTestId('extract-schedule-row-2')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('extract-schedule-delete-1'));
    expect(screen.getByText('Delete schedule?')).toBeInTheDocument();
    expect(api.deleteTask).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId('confirm-ok'));
    await waitFor(() => expect(api.deleteTask).toHaveBeenCalledWith(1));
    expect(await screen.findByTestId('extract-schedules-empty')).toBeInTheDocument();
  });

  it('Tags saves a cleaned, de-duplicated list', async () => {
    render(<TagsDialog datasourceId={9} tags={['old']} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByTestId('tags-current')).toHaveTextContent('old');
    fireEvent.click(screen.getByTestId('tag-remove-old'));
    fireEvent.change(screen.getByTestId('tags-input'), { target: { value: ' finance , Q4,, finance ' } });
    fireEvent.click(screen.getByTestId('tags-save'));
    await waitFor(() => expect(api.patchDatasource).toHaveBeenCalledWith(9, { tags: ['finance', 'Q4'] }));
  });

  it('Edit Connection validates the JSON and saves the connection into the content', async () => {
    api.datasourceContent.mockResolvedValue({ kind: 'duckdb', table: 'sales', connection: { database: '/a.duckdb' } });
    const onSaved = vi.fn();
    render(<EditConnectionDialog datasourceId={9} onClose={vi.fn()} onSaved={onSaved} />);
    await waitFor(() => expect(screen.getByTestId('connection-text')).toHaveValue(JSON.stringify({ database: '/a.duckdb' }, null, 2)));
    fireEvent.change(screen.getByTestId('connection-text'), { target: { value: '{oops' } });
    fireEvent.click(screen.getByTestId('connection-save'));
    expect(await screen.findByTestId('connection-error')).toHaveTextContent('valid JSON');
    expect(api.saveDatasourceContent).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('connection-text'), { target: { value: '[1]' } });
    fireEvent.click(screen.getByTestId('connection-save'));
    expect(await screen.findByTestId('connection-error')).toHaveTextContent('JSON object');
    fireEvent.change(screen.getByTestId('connection-text'), { target: { value: '{"database":"/b.duckdb"}' } });
    fireEvent.click(screen.getByTestId('connection-save'));
    await waitFor(() => expect(api.saveDatasourceContent).toHaveBeenCalledWith(9, { kind: 'duckdb', table: 'sales', connection: { database: '/b.duckdb' } }, 'Connection edited in the server UI'));
    expect(onSaved).toHaveBeenCalled();
  });
});
