// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import {
  createDatasource as createModelDatasource,
  previewModel,
} from './api2';
import { emptyModel } from './model/types';
import type { Model } from './model/types';
import type {
  ConnectorKind,
  CreatedDatasource,
  TableInfo,
} from './types';

interface ModelEditorStubProps {
  model: Model;
  tables: (TableInfo & { connection: string })[];
}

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

vi.mock('./api2', () => ({
  createDatasource: vi.fn(),
  previewModel: vi.fn(),
}));

vi.mock('./model/ModelEditor', () => ({
  default: (props: ModelEditorStubProps) => (
    <div
      data-testid="model-editor"
      data-table-count={props.model.tables.length}
      data-connections={props.tables
        .map((table) => table.connection)
        .join(',')}
    />
  ),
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

const orders: TableInfo = {
  schema: 'public',
  name: 'orders',
  columns: [
    { name: 'id', type: 'INTEGER' },
    { name: 'region', type: 'VARCHAR' },
  ],
};

const customers: TableInfo = {
  schema: 'public',
  name: 'customers',
  columns: [
    { name: 'id', type: 'INTEGER' },
    { name: 'name', type: 'VARCHAR' },
  ],
};

const preview = {
  columns: [{ name: 'id', type: 'INTEGER' }],
  rows: [[1]],
  truncated: false,
  ms: 3,
};

const created: CreatedDatasource = {
  id: 'ds_model_1234',
  name: 'Federated sales',
  kind: 'postgres',
  connection: {
    host: 'db-one.example.com',
    port: 5432,
    database: 'sales',
    schema: '',
    secret_ref: 'store:abc',
    identity: 'none',
    initial_sql: '',
    options: {},
  },
  table: '',
  mode: 'live',
  extract: { mode: 'full', key: '' },
  filters: [],
  parameters: [],
};

const kindsMock = vi.mocked(fetchKinds);
const tablesMock = vi.mocked(fetchTables);
const createMock = vi.mocked(createDatasource);
const createModelMock = vi.mocked(createModelDatasource);
const previewModelMock = vi.mocked(previewModel);

function renderPage(onDone = vi.fn()) {
  render(<DataSourcePage parameters={[]} onDone={onDone} />);
  return onDone;
}

async function signIn(host: string, database: string): Promise<void> {
  fireEvent.change(screen.getByTestId('ds-field-host'), {
    target: { value: host },
  });
  fireEvent.change(screen.getByTestId('ds-field-database'), {
    target: { value: database },
  });
  fireEvent.click(screen.getByTestId('ds-sign-in'));
}

async function connectFirst(): Promise<void> {
  fireEvent.click(await screen.findByTestId('ds-server-postgres'));
  await signIn('db-one.example.com', 'sales');
  await screen.findByTestId('table-list-row-public.orders');
}

beforeEach(() => {
  vi.resetAllMocks();
  kindsMock.mockResolvedValue([postgres]);
  vi.mocked(testConnection).mockResolvedValue({ ok: true });
  tablesMock.mockResolvedValue([orders]);
  vi.mocked(previewData).mockResolvedValue(preview);
  createMock.mockResolvedValue(created);
  createModelMock.mockResolvedValue({
    ...created,
    model: emptyModel(),
    connections: {},
  });
  previewModelMock.mockResolvedValue(preview);
  vi.mocked(runExtract).mockResolvedValue({
    status: 'success',
    rows: 1,
    rowsAdded: 1,
    mode: 'full',
    seconds: 0.1,
  });
  vi.mocked(uploadFile).mockResolvedValue({ id: 'upload-1', name: 'Upload' });
  vi.mocked(listPublished).mockResolvedValue({ items: [], total: 0 });
});

afterEach(() => {
  cleanup();
});

describe('DataSourcePage model integration', () => {
  it('toggles between the single-table canvas and ModelEditor', async () => {
    renderPage();
    await connectFirst();

    expect(screen.getByTestId('ds-canvas')).toBeInTheDocument();
    expect(screen.queryByTestId('model-editor')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Relationships' }));

    expect(screen.getByTestId('model-editor')).toBeInTheDocument();
    expect(screen.queryByTestId('ds-canvas')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Relationships' }),
    ).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Relationships' }));
    expect(screen.getByTestId('ds-canvas')).toBeInTheDocument();
  });

  it('groups a second connection and creates with model and keyed connections', async () => {
    tablesMock.mockImplementation((form) =>
      Promise.resolve(
        form.host === 'db-one.example.com' ? [orders] : [customers],
      ),
    );
    const onDone = renderPage();
    await connectFirst();
    fireEvent.click(screen.getByRole('button', { name: 'Relationships' }));

    fireEvent.click(screen.getByTestId('ds-add-connection'));
    expect(screen.getByTestId('ds-field-host')).toBeInTheDocument();
    await signIn('db-two.example.com', 'crm');
    await screen.findByTestId('table-list-row-public.customers');

    const firstGroup = screen.getByTestId('ds-connection-group-c1');
    const secondGroup = screen.getByTestId('ds-connection-group-c2');
    expect(firstGroup).toHaveTextContent('db-one.example.com');
    expect(secondGroup).toHaveTextContent('db-two.example.com');
    expect(
      within(firstGroup).getByTestId('table-list-row-public.orders'),
    ).toBeInTheDocument();
    expect(
      within(secondGroup).getByTestId('table-list-row-public.customers'),
    ).toBeInTheDocument();

    fireEvent.doubleClick(
      screen.getByTestId('table-list-row-public.customers'),
    );
    await waitFor(() =>
      expect(screen.getByTestId('model-editor')).toHaveAttribute(
        'data-table-count',
        '1',
      ),
    );

    fireEvent.change(screen.getByTestId('ds-name'), {
      target: { value: 'Federated sales' },
    });
    const go = screen.getByTestId('ds-go-worksheet') as HTMLButtonElement;
    await waitFor(() => expect(go.disabled).toBe(false));
    fireEvent.click(go);

    await waitFor(() => expect(createModelMock).toHaveBeenCalledTimes(1));
    const draft = createModelMock.mock.calls[0][0];
    expect(draft.name).toBe('Federated sales');
    expect(draft.connections.c1).toEqual(
      expect.objectContaining({ host: 'db-one.example.com', database: 'sales' }),
    );
    expect(draft.connections.c2).toEqual(
      expect.objectContaining({ host: 'db-two.example.com', database: 'crm' }),
    );
    expect(draft.model.tables).toHaveLength(1);
    expect(draft.model.tables[0]).toEqual(
      expect.objectContaining({
        connection: 'c2',
        table: 'public.customers',
      }),
    );
    expect(draft.model.logical).toHaveLength(1);
    expect(draft.model.logical[0]?.physical.root).toBe(
      draft.model.tables[0]?.id,
    );
    expect(createMock).not.toHaveBeenCalled();

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onDone.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        model: draft.model,
        connections: draft.connections,
      }),
    );
  });
});
