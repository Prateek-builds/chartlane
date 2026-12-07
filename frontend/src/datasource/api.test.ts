// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import type {
  ConnectionForm,
  ConnectorKind,
  DatasourceDraft,
  ExtractRun,
} from './types';

const fetchMock = vi.fn();

const connection: ConnectionForm = {
  kind: 'postgres',
  host: 'warehouse.example.com',
  port: 5432,
  database: 'analytics',
  schema: 'public',
  user: 'analyst',
  password: 'not-logged',
  secretRef: '',
  identity: 'none',
  initialSql: '',
  options: { ssl: true },
};

const draft: DatasourceDraft = {
  name: 'Sales',
  connection,
  table: 'public.orders',
  customSql: '',
  parameters: [{ name: 'Region', type: 'string', value: 'West' }],
  mode: 'extract',
  extract: { mode: 'incremental', key: 'order_id' },
  filters: [{ field: 'region', op: 'in', values: ['West'] }],
};

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status >= 200 && status < 300 ? 'OK' : 'Error',
    json: vi.fn().mockResolvedValue(payload),
  } as unknown as Response;
}

function requestBody(callIndex = 0): unknown {
  const call = fetchMock.mock.calls[callIndex];
  if (!call) {
    throw new Error(`Expected fetch call ${callIndex}`);
  }

  const init = call[1] as RequestInit | undefined;
  if (!init || typeof init.body !== 'string') {
    throw new Error('Expected a JSON request body');
  }

  return JSON.parse(init.body) as unknown;
}

describe('datasource api', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads connector kinds with client credentials', async () => {
    const kind: ConnectorKind = {
      kind: 'postgres',
      label: 'PostgreSQL',
      defaultPort: 5432,
      fields: ['host', 'port', 'database', 'schema'],
      databaseLabel: 'Database',
      identity: ['none', 'initial_sql'],
      customSql: true,
      needsCredentials: true,
    };
    fetchMock.mockResolvedValue(jsonResponse([kind]));

    await expect(fetchKinds()).resolves.toEqual([kind]);
    expect(fetchMock).toHaveBeenCalledWith('/api/connect/kinds', {
      method: 'GET',
      credentials: 'include',
      headers: { 'X-ChartLane-Client': 'web' },
    });
  });

  it('tests a connection without turning a failed test into an HTTP error', async () => {
    const result = { ok: false, error: 'Connection refused' };
    fetchMock.mockResolvedValue(jsonResponse(result));

    await expect(testConnection(connection)).resolves.toEqual(result);

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/connect/test');
    expect(options).toMatchObject({
      method: 'POST',
      credentials: 'include',
      headers: {
        'X-ChartLane-Client': 'web',
        'Content-Type': 'application/json',
      },
    });
    expect(requestBody()).toEqual({ connection });
  });

  it('posts the connection and unwraps the table list', async () => {
    const tables = [
      {
        schema: 'public',
        name: 'orders',
        columns: [
          { name: 'order_id', type: 'BIGINT' },
          { name: 'ordered_at', type: 'TIMESTAMP' },
        ],
      },
    ];
    fetchMock.mockResolvedValue(jsonResponse({ tables }));

    await expect(fetchTables(connection)).resolves.toEqual(tables);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/connect/tables');
    expect(requestBody()).toEqual({ connection });
  });

  it('sends table, custom SQL, parameters and limit when previewing', async () => {
    const preview = {
      columns: [{ name: 'order_id', type: 'BIGINT' }],
      rows: [[1], [2]],
      truncated: true,
      ms: 12,
    };
    fetchMock.mockResolvedValue(jsonResponse(preview));
    const parameters = { Region: 'West', Minimum: 5 };

    await expect(
      previewData(connection, '', 'select * from orders', parameters, 250),
    ).resolves.toEqual(preview);

    expect(fetchMock.mock.calls[0][0]).toBe('/api/connect/preview');
    expect(requestBody()).toEqual({
      connection,
      table: '',
      customSql: 'select * from orders',
      parameters,
      limit: 250,
    });
  });

  it('uses preview defaults for parameters and limit', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ columns: [], rows: [], truncated: false, ms: 1 }),
    );

    await previewData(connection, 'public.orders', '');

    expect(requestBody()).toEqual({
      connection,
      table: 'public.orders',
      customSql: '',
      parameters: {},
      limit: 100,
    });
  });

  it('creates a datasource and returns the created object', async () => {
    const datasource = {
      id: 'ds_sales_a1b2',
      name: 'Sales',
      kind: 'postgres',
    };
    fetchMock.mockResolvedValue(jsonResponse({ datasource }, 201));

    await expect(createDatasource(draft)).resolves.toEqual(datasource);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/connect/datasources');
    expect(requestBody()).toEqual(draft);
  });

  it('runs an extract with settings and unwraps the run', async () => {
    const run: ExtractRun = {
      status: 'success',
      rows: 120,
      rowsAdded: 20,
      mode: 'incremental',
      seconds: 1.5,
      error: '',
    };
    fetchMock.mockResolvedValue(jsonResponse({ run }));
    const datasource = { id: 'ds_sales_a1b2', name: 'Sales' };

    await expect(
      runExtract(datasource, { mode: 'incremental', key: 'order_id' }),
    ).resolves.toEqual(run);

    expect(fetchMock.mock.calls[0][0]).toBe('/api/connect/extract');
    expect(requestBody()).toEqual({
      datasource,
      mode: 'incremental',
      key: 'order_id',
    });
  });

  it('also accepts extract mode and key as separate arguments', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        run: {
          status: 'success',
          rows: 10,
          rowsAdded: 10,
          mode: 'full',
          seconds: 0.2,
        },
      }),
    );

    await runExtract({ id: 'ds_1', name: 'Orders' }, 'full');

    expect(requestBody()).toEqual({
      datasource: { id: 'ds_1', name: 'Orders' },
      mode: 'full',
      key: '',
    });
  });

  it('uploads multipart files without overriding the boundary header', async () => {
    const file = new File(['order_id\n1\n'], 'orders.csv', {
      type: 'text/csv',
    });
    fetchMock.mockResolvedValue(
      jsonResponse({ id: 'uploaded-1', name: 'orders.csv' }),
    );

    await expect(uploadFile(file)).resolves.toEqual({
      id: 'uploaded-1',
      name: 'orders.csv',
    });

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/datasources/upload');
    expect(options).toMatchObject({
      method: 'POST',
      credentials: 'include',
      headers: { 'X-ChartLane-Client': 'web' },
    });

    const init = options as RequestInit;
    const body = init.body;
    expect(body).toBeInstanceOf(FormData);
    if (body instanceof FormData) {
      expect(body.get('file')).toBe(file);
    }
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBeUndefined();
  });

  it('encodes published searches and applies the fixed limit', async () => {
    const response = {
      items: [
        {
          id: 'published-1',
          name: 'Certified sales',
          project: 'Finance',
          certified: true,
        },
      ],
      total: 1,
    };
    fetchMock.mockResolvedValue(jsonResponse(response));

    await expect(listPublished('sales & finance')).resolves.toEqual(response);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/server/datasources?q=sales%20%26%20finance&limit=50',
      {
        method: 'GET',
        credentials: 'include',
        headers: { 'X-ChartLane-Client': 'web' },
      },
    );
  });

  it('surfaces server detail for failed requests', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ detail: 'The database rejected the connection' }, 400),
    );

    await expect(testConnection(connection)).rejects.toThrow(
      'The database rejected the connection',
    );
  });

  it('serializes structured validation details', async () => {
    const detail = [{ loc: ['body', 'limit'], msg: 'Out of range' }];
    fetchMock.mockResolvedValue(jsonResponse({ detail }, 400));

    await expect(
      previewData(connection, 'public.orders', '', {}, 1001),
    ).rejects.toThrow(JSON.stringify(detail));
  });
});
