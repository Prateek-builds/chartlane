// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import DataSourcePage from './DataSourcePage';
import {
  createDatasource,
  fetchKinds,
  fetchTables,
  listPublished,
  previewData,
  runExtract,
  testConnection,
  uploadFile,
} from './api';
import type { ConnectorKind, CreatedDatasource } from './types';

vi.mock('./api', () => ({
  fetchKinds: vi.fn(),
  testConnection: vi.fn(),
  fetchTables: vi.fn(),
  previewData: vi.fn(),
  createDatasource: vi.fn(),
  runExtract: vi.fn(),
  uploadFile: vi.fn(),
  listPublished: vi.fn(),
}));

const postgres: ConnectorKind = {
  kind: 'postgres',
  label: 'PostgreSQL',
  defaultPort: 5432,
  fields: ['host', 'port', 'database', 'schema'],
  databaseLabel: 'Database',
  identity: ['none', 'initial_sql'],
  customSql: true,
  needsCredentials: true,
};

const tables = [
  {
    schema: 'public',
    name: 'orders',
    columns: [
      { name: 'id', type: 'INTEGER' },
      { name: 'region', type: 'VARCHAR' },
    ],
  },
];

const preview = {
  columns: [
    { name: 'id', type: 'INTEGER' },
    { name: 'region', type: 'VARCHAR' },
  ],
  rows: [[1, 'East']],
  truncated: false,
  ms: 4,
};

const created: CreatedDatasource = {
  id: 'ds_sales_1234',
  name: 'Sales DS',
  kind: 'postgres',
  connection: {
    host: 'db.example.com',
    port: 5432,
    database: 'sales',
    schema: '',
    secret_ref: 'store:abc',
    identity: 'none',
    initial_sql: '',
    options: {},
  },
  table: 'public.orders',
  mode: 'live',
  extract: { mode: 'full', key: '' },
  filters: [],
  parameters: [],
};

const kindsMock = vi.mocked(fetchKinds);
const tablesMock = vi.mocked(fetchTables);
const previewMock = vi.mocked(previewData);
const createMock = vi.mocked(createDatasource);
const extractMock = vi.mocked(runExtract);
const uploadMock = vi.mocked(uploadFile);
const publishedMock = vi.mocked(listPublished);

const parameters = [
  { name: 'Top N', value: 10 },
  { name: 'Region', value: 'East' },
];

function renderPage(onDone = vi.fn()) {
  render(<DataSourcePage parameters={parameters} onDone={onDone} />);
  return onDone;
}

async function connectServer(): Promise<void> {
  fireEvent.click(await screen.findByTestId('ds-server-postgres'));
  fireEvent.change(screen.getByTestId('ds-field-host'), {
    target: { value: 'db.example.com' },
  });
  fireEvent.change(screen.getByTestId('ds-field-database'), {
    target: { value: 'sales' },
  });
  fireEvent.click(screen.getByTestId('ds-sign-in'));
  await screen.findByTestId('table-list-row-public.orders');
}

async function addOrders(): Promise<void> {
  fireEvent.doubleClick(screen.getByTestId('table-list-row-public.orders'));
  await screen.findByTestId('ds-relation-card');
  await screen.findByText('East');
}

beforeEach(() => {
  vi.resetAllMocks();
  kindsMock.mockResolvedValue([postgres]);
  vi.mocked(testConnection).mockResolvedValue({ ok: true });
  tablesMock.mockResolvedValue(tables);
  previewMock.mockResolvedValue(preview);
  createMock.mockResolvedValue(created);
  extractMock.mockResolvedValue({
    status: 'success',
    rows: 1,
    rowsAdded: 1,
    mode: 'incremental',
    seconds: 0.2,
  });
  uploadMock.mockResolvedValue({ id: 'upload-1', name: 'Uploaded orders' });
  publishedMock.mockResolvedValue({
    items: [{ id: '7', name: 'Certified Sales' }],
    total: 1,
  });
});

afterEach(() => {
  cleanup();
});

describe('DataSourcePage', () => {
  it('connects, previews a table, creates once, and returns the datasource', async () => {
    const onDone = renderPage();
    await connectServer();
    expect(tablesMock).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'db.example.com', database: 'sales' }),
    );
    expect((screen.getByTestId('ds-go-worksheet') as HTMLButtonElement).disabled).toBe(true);

    await addOrders();
    expect(previewMock).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'postgres', host: 'db.example.com' }),
      'public.orders',
      '',
      { 'Top N': 10, Region: 'East' },
      100,
    );

    fireEvent.change(screen.getByTestId('ds-name'), {
      target: { value: 'Sales DS' },
    });
    fireEvent.click(screen.getByTestId('ds-go-worksheet'));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(created));

    expect(createMock).toHaveBeenCalledTimes(1);
    const draft = createMock.mock.calls[0][0];
    expect(draft).toEqual({
      name: 'Sales DS',
      connection: expect.objectContaining({
        kind: 'postgres',
        host: 'db.example.com',
        database: 'sales',
      }),
      table: 'public.orders',
      customSql: '',
      parameters: [
        { name: 'Top N', type: 'number', value: 10 },
        { name: 'Region', type: 'string', value: 'East' },
      ],
      mode: 'live',
      extract: { mode: 'full', key: '' },
      filters: [],
    });

    const go = screen.getByTestId('ds-go-worksheet') as HTMLButtonElement;
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(2));
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('uploads a file and immediately returns its legacy datasource', async () => {
    const onDone = renderPage();
    await screen.findByTestId('ds-server-postgres');
    const file = new File(['id,region\n1,East\n'], 'orders.csv', {
      type: 'text/csv',
    });
    fireEvent.change(screen.getByTestId('ds-file-input'), {
      target: { files: [file] },
    });

    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith({
        id: 'upload-1',
        name: 'Uploaded orders',
      }),
    );
    expect(uploadMock).toHaveBeenCalledWith(file);
    expect(createMock).not.toHaveBeenCalled();
  });

  it('returns a published datasource reference', async () => {
    const onDone = renderPage();
    fireEvent.click(await screen.findByTestId('ds-published'));
    fireEvent.click(await screen.findByTestId('ds-published-row'));

    expect(onDone).toHaveBeenCalledWith({
      id: '7',
      name: 'Certified Sales',
      published: { id: '7' },
    });
    expect(createMock).not.toHaveBeenCalled();
  });

  it('uses custom SQL as the relation and substitutes workbook parameters', async () => {
    renderPage();
    await connectServer();
    fireEvent.click(screen.getByRole('button', { name: 'New Custom SQL' }));
    const sql = 'select * from orders where region = <Parameters.Region>';
    fireEvent.change(screen.getByLabelText('SQL'), { target: { value: sql } });
    fireEvent.click(screen.getByRole('button', { name: /^OK$/ }));

    await screen.findByText('Custom SQL Query');
    await waitFor(() =>
      expect(previewMock).toHaveBeenCalledWith(
        expect.objectContaining({ host: 'db.example.com' }),
        '',
        sql,
        { 'Top N': 10, Region: 'East' },
        100,
      ),
    );
    await screen.findByText('East');
  });

  it('requires an incremental key and creates before updating an extract', async () => {
    previewMock.mockResolvedValue({
      columns: [{ name: 'region', type: 'VARCHAR' }],
      rows: [['East']],
      truncated: false,
      ms: 2,
    });
    const onDone = renderPage();
    await connectServer();
    await addOrders();
    fireEvent.click(screen.getByTestId('ds-mode-extract'));
    fireEvent.click(screen.getByTestId('extract-mode-incremental'));

    expect(screen.getByTestId('extract-key-required')).toBeTruthy();
    const update = screen.getByTestId('extract-update-now') as HTMLButtonElement;
    expect(update.disabled).toBe(true);
    fireEvent.change(screen.getByTestId('extract-key-column'), {
      target: { value: 'region' },
    });
    expect(update.disabled).toBe(false);
    fireEvent.click(update);

    await waitFor(() => expect(extractMock).toHaveBeenCalled());
    expect(createMock.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        mode: 'extract',
        extract: { mode: 'incremental', key: 'region' },
      }),
    );
    expect(extractMock).toHaveBeenCalledWith(created, {
      mode: 'incremental',
      key: 'region',
    });

    const ok = screen.getByTestId('extract-ok') as HTMLButtonElement;
    await waitFor(() => expect(ok.disabled).toBe(false));
    fireEvent.click(ok);
    fireEvent.click(screen.getByTestId('ds-go-worksheet'));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(created));
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it('shows a dismissible error banner without exposing the password', async () => {
    const password = 'do-not-show';
    tablesMock.mockRejectedValueOnce(new Error(`Login failed: ${password}`));
    renderPage();
    fireEvent.click(await screen.findByTestId('ds-server-postgres'));
    fireEvent.change(screen.getByTestId('ds-field-host'), {
      target: { value: 'db.example.com' },
    });
    fireEvent.change(screen.getByTestId('ds-field-database'), {
      target: { value: 'sales' },
    });
    fireEvent.change(screen.getByTestId('ds-password'), {
      target: { value: password },
    });
    fireEvent.click(screen.getByTestId('ds-sign-in'));

    const banner = await screen.findByTestId('ds-error-banner');
    expect(banner.textContent).toContain('[password removed]');
    expect(document.body.textContent).not.toContain(password);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss error' }));
    await waitFor(() =>
      expect(screen.queryByTestId('ds-error-banner')).toBeNull(),
    );
  });
});
